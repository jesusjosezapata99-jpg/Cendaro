/**
 * Cendaro — Idempotent First-Workspace Onboarding & Commercial Lead Service
 *
 * Guarantees:
 *  1. Self-serve signups NEVER trust client-sent roles or plans: every
 *     self-provisioned tenant starts strictly on `plan: "starter"` with
 *     `STARTER_MODULES`, `STARTER_QUOTA`, and its creator as `owner` of their
 *     own isolated `Organization` + `Workspace` + default `Warehouse`.
 *  2. Protected by `pg_advisory_xact_lock(hashtext(...))` inside a single
 *     PostgreSQL transaction so concurrent calls from `/api/auth/register`,
 *     `/api/auth/callback`, and `/onboarding` are 100% idempotent and can
 *     never create duplicate workspaces.
 *  3. `recordCommercialLead` persists B2B inquiries (`Pro`, `Empresa`,
 *     `Diagnosis`, or in-app upgrades) into `public.commercial_lead` first,
 *     and dispatches notifications through `email_outbox` without ever failing
 *     when corporate email env vars are not yet configured.
 */
import crypto from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";

import type { getDb } from "@cendaro/db/client";
import type { UiPreferences } from "@cendaro/db/schema";
import type { LeadIntent } from "@cendaro/validators";
import {
  CommercialLead,
  Organization,
  UserProfile,
  Warehouse,
  Workspace,
  WorkspaceMember,
  WorkspaceModule,
  WorkspaceProfile,
  WorkspaceQuota,
} from "@cendaro/db/schema";
import { STARTER_MODULES, STARTER_QUOTA } from "@cendaro/validators";

import type { AuthenticatedUser } from "../trpc";
import type { EmailDeliveryMode, EmailProviderConfig } from "./email/mailer";
import { logger } from "../logger";
import { logAudit } from "../modules/audit";
import {
  buildLeadOwnerNotificationEmail,
  buildLeadProspectAckEmail,
  dispatchTransactionalEmail,
} from "./email/mailer";

type PoolDb = ReturnType<typeof getDb>;
type AuditTx = Parameters<typeof logAudit>[0];

export interface ProvisionStarterWorkspaceParams {
  userId: string;
  email: string;
  fullName?: string;
  companyName: string;
  rif?: string | null;
  phone?: string | null;
  warehouseName?: string | null;
}

export interface ProvisionStarterWorkspaceResult {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  organizationId: string | null;
  alreadyExisted: boolean;
}

/**
 * Linear-time O(n) ASCII slug normalizer with zero regex backtracking.
 * Bounds input length prior to Unicode decomposition, emits `[a-z0-9]`,
 * and collapses consecutive separators into single interior hyphens.
 */
function slugifyAsciiLinear(raw: string, maxLength: number): string {
  const normalized = raw.trim().slice(0, 256).toLowerCase().normalize("NFD");
  let out = "";
  let pendingHyphen = false;

  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    // Skip Unicode combining diacritical marks (U+0300..U+036F)
    if (code >= 0x0300 && code <= 0x036f) {
      continue;
    }
    const isAlphaNum =
      (code >= 0x30 && code <= 0x39) || (code >= 0x61 && code <= 0x7a);
    if (isAlphaNum) {
      if (pendingHyphen && out.length > 0) {
        if (out.length + 1 >= maxLength) break;
        out += "-";
      }
      pendingHyphen = false;
      out += String.fromCharCode(code);
      if (out.length >= maxLength) break;
    } else if (out.length > 0) {
      pendingHyphen = true;
    }
  }

  return out;
}

export function buildWorkspaceSlugBase(name: string): string {
  const clean = slugifyAsciiLinear(name, 96);
  return clean || "empresa";
}

function buildFallbackUsername(email: string, userId: string): string {
  const local = (email.split("@")[0] ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .slice(0, 64);
  const suffix = userId.replace(/-/g, "").slice(0, 6);
  return local ? `${local}_${suffix}` : `user_${suffix}`;
}

export async function provisionInitialStarterWorkspace(
  db: PoolDb,
  params: ProvisionStarterWorkspaceParams,
): Promise<ProvisionStarterWorkspaceResult> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const cleanCompanyName = params.companyName.trim().slice(0, 160);
  const trimmedWarehouse = params.warehouseName?.trim();
  const cleanWarehouseName = (
    trimmedWarehouse && trimmedWarehouse.length > 0
      ? trimmedWarehouse
      : "Almacén Principal"
  ).slice(0, 120);

  return await db.transaction(async (trx) => {
    const tx = trx as unknown as AuditTx;

    // Serialize all onboarding attempts for the same user across serverless instances
    await trx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`cendaro:onboarding:${params.userId}`}))`,
    );

    // 1. Idempotency check: if user already has an active workspace, return it
    const [existingMembership] = await trx
      .select({
        workspaceId: Workspace.id,
        workspaceName: Workspace.name,
        workspaceSlug: Workspace.slug,
        organizationId: Workspace.organizationId,
      })
      .from(WorkspaceMember)
      .innerJoin(Workspace, eq(Workspace.id, WorkspaceMember.workspaceId))
      .where(
        and(
          eq(WorkspaceMember.userId, params.userId),
          eq(WorkspaceMember.status, "active"),
          eq(Workspace.status, "active"),
        ),
      )
      .orderBy(asc(Workspace.createdAt))
      .limit(1);

    if (existingMembership) {
      // Clear any leftover pendingOnboarding metadata cleanly
      const [prof] = await trx
        .select({ uiPreferences: UserProfile.uiPreferences })
        .from(UserProfile)
        .where(eq(UserProfile.id, params.userId))
        .limit(1);

      if (prof?.uiPreferences.pendingOnboarding) {
        const nextPrefs: UiPreferences = { ...prof.uiPreferences };
        delete nextPrefs.pendingOnboarding;
        await trx
          .update(UserProfile)
          .set({ uiPreferences: nextPrefs })
          .where(eq(UserProfile.id, params.userId));
      }

      return {
        workspaceId: existingMembership.workspaceId,
        workspaceName: existingMembership.workspaceName,
        workspaceSlug: existingMembership.workspaceSlug,
        organizationId: existingMembership.organizationId,
        alreadyExisted: true,
      };
    }

    // 2. Ensure UserProfile exists (covers both prod trigger & CI disposable DBs)
    const [existingProfile] = await trx
      .select()
      .from(UserProfile)
      .where(eq(UserProfile.id, params.userId))
      .limit(1);

    const candidateName = [
      params.fullName?.trim(),
      existingProfile?.fullName.trim(),
      normalizedEmail.split("@")[0],
    ].find((val): val is string => Boolean(val && val.length > 0));
    const resolvedFullName = (candidateName ?? "Propietario").slice(0, 256);

    if (!existingProfile) {
      await trx.insert(UserProfile).values({
        id: params.userId,
        email: normalizedEmail,
        fullName: resolvedFullName,
        username: buildFallbackUsername(normalizedEmail, params.userId),
        role: "owner",
        status: "active",
        phone: params.phone?.trim() ?? null,
      });
    }

    // 3. Create isolated Organization
    const [organization] = await trx
      .insert(Organization)
      .values({
        name: cleanCompanyName,
        legalName: cleanCompanyName,
        rif: params.rif?.trim() ?? null,
        currency: "USD",
        timezone: "America/Caracas",
      })
      .returning({ id: Organization.id });

    if (!organization) {
      throw new Error("Failed to create organization during onboarding");
    }

    // 4. Generate collision-free workspace slug
    const baseSlug = buildWorkspaceSlugBase(cleanCompanyName);
    const [slugTaken] = await trx
      .select({ id: Workspace.id })
      .from(Workspace)
      .where(eq(Workspace.slug, baseSlug))
      .limit(1);

    const finalSlug = slugTaken
      ? `${baseSlug.slice(0, 90)}-${crypto.randomUUID().slice(0, 6)}`
      : baseSlug;

    // 5. Create Starter Workspace
    const [workspace] = await trx
      .insert(Workspace)
      .values({
        organizationId: organization.id,
        name: cleanCompanyName,
        slug: finalSlug,
        plan: "starter",
        status: "active",
        createdBy: params.userId,
      })
      .returning();

    if (!workspace) {
      throw new Error("Failed to create starter workspace");
    }

    // 6. Seed Quota BEFORE inserting WorkspaceMember (trg_enforce_workspace_quota reads workspace_quota)
    await trx.insert(WorkspaceQuota).values({
      workspaceId: workspace.id,
      ...STARTER_QUOTA,
    });

    // 7. Insert Owner Membership
    await trx.insert(WorkspaceMember).values({
      workspaceId: workspace.id,
      userId: params.userId,
      role: "owner",
      status: "active",
    });

    // 8. Seed Starter Modules
    await trx.insert(WorkspaceModule).values(
      STARTER_MODULES.map((module) => ({
        workspaceId: workspace.id,
        module,
        enabledBy: params.userId,
      })),
    );

    // 9. Seed WorkspaceProfile & Primary Warehouse
    await trx.insert(WorkspaceProfile).values({
      workspaceId: workspace.id,
      displayName: cleanCompanyName,
      legalName: cleanCompanyName,
      taxId: params.rif?.trim() ?? null,
      phone: params.phone?.trim() ?? existingProfile?.phone ?? null,
      supportEmail: normalizedEmail,
      country: "VE",
      baseCurrency: "USD",
    });

    await trx.insert(Warehouse).values({
      workspaceId: workspace.id,
      name: cleanWarehouseName,
      type: "warehouse",
      isActive: true,
    });

    // 10. Link UserProfile to Organization & Default Workspace and clear pendingOnboarding
    const cleanedPrefs: UiPreferences = {
      ...(existingProfile?.uiPreferences ?? {}),
    };
    delete cleanedPrefs.pendingOnboarding;

    await trx
      .update(UserProfile)
      .set({
        fullName: resolvedFullName,
        organizationId: organization.id,
        defaultWorkspaceId: workspace.id,
        role: "owner",
        phone: params.phone?.trim() ?? existingProfile?.phone ?? null,
        uiPreferences: cleanedPrefs,
      })
      .where(eq(UserProfile.id, params.userId));

    // 11. Append inaugural WORM audit entry
    const auditActor: AuthenticatedUser = {
      id: params.userId,
      email: normalizedEmail,
      aal: "aal1",
      sessionId: null,
    };

    await logAudit(tx, auditActor, {
      workspaceId: workspace.id,
      action: "workspace.self_provisioned",
      entity: "workspace",
      entityId: workspace.id,
      newValue: {
        name: workspace.name,
        slug: workspace.slug,
        plan: "starter",
        organizationId: organization.id,
        warehouse: cleanWarehouseName,
      },
    });

    return {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      workspaceSlug: workspace.slug,
      organizationId: organization.id,
      alreadyExisted: false,
    };
  });
}

export async function savePendingOnboardingMetadata(
  db: PoolDb,
  params: {
    userId: string;
    fullName: string;
    companyName: string;
    rif?: string | null;
    phone?: string | null;
  },
): Promise<void> {
  const [existingProfile] = await db
    .select({ uiPreferences: UserProfile.uiPreferences })
    .from(UserProfile)
    .where(eq(UserProfile.id, params.userId))
    .limit(1);

  const updatedPrefs: UiPreferences = {
    ...(existingProfile?.uiPreferences ?? {}),
    pendingOnboarding: {
      companyName: params.companyName,
      rif: params.rif ?? null,
      phone: params.phone ?? null,
      requestedAt: new Date().toISOString(),
    },
  };

  await db
    .update(UserProfile)
    .set({
      fullName: params.fullName,
      phone: params.phone ?? null,
      uiPreferences: updatedPrefs,
    })
    .where(eq(UserProfile.id, params.userId));
}

export async function resolveOrProvisionCallbackWorkspace(
  db: PoolDb,
  params: { userId: string; email?: string | null },
): Promise<string | null> {
  const [existingMember] = await db
    .select({ workspaceId: Workspace.id })
    .from(WorkspaceMember)
    .innerJoin(Workspace, eq(Workspace.id, WorkspaceMember.workspaceId))
    .where(
      and(
        eq(WorkspaceMember.userId, params.userId),
        eq(WorkspaceMember.status, "active"),
        eq(Workspace.status, "active"),
      ),
    )
    .orderBy(asc(Workspace.createdAt))
    .limit(1);

  if (existingMember) {
    return existingMember.workspaceId;
  }

  const [profile] = await db
    .select({
      fullName: UserProfile.fullName,
      phone: UserProfile.phone,
      uiPreferences: UserProfile.uiPreferences,
    })
    .from(UserProfile)
    .where(eq(UserProfile.id, params.userId))
    .limit(1);

  const pending = profile?.uiPreferences.pendingOnboarding;
  if (pending?.companyName && params.email) {
    const provisioned = await provisionInitialStarterWorkspace(db, {
      userId: params.userId,
      email: params.email,
      fullName: profile?.fullName,
      companyName: pending.companyName,
      rif: pending.rif,
      phone: pending.phone ?? profile?.phone,
    });
    return provisioned.workspaceId;
  }

  return null;
}

export function hashClientIpForLead(ip: string): string {
  const dayBucket = new Date().toISOString().slice(0, 10);
  return crypto
    .createHash("sha256")
    .update(`cendaro-lead:${dayBucket}:${ip}`)
    .digest("hex")
    .slice(0, 32);
}

export interface RecordCommercialLeadParams {
  intent: LeadIntent;
  fullName: string;
  email: string;
  phone?: string | null;
  companyName: string;
  rif?: string | null;
  teamSize?: string | null;
  approxSkus?: string | null;
  currentTools?: string | null;
  message?: string | null;
  sourcePath?: string | null;
  sourceContext?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  workspaceId?: string | null;
  userId?: string | null;
  clientIp?: string | null;
  emailConfig?: EmailProviderConfig;
}

export interface RecordCommercialLeadResult {
  leadId: string;
  emailDeliveryStatus: EmailDeliveryMode;
}

export async function recordCommercialLead(
  db: PoolDb,
  params: RecordCommercialLeadParams,
): Promise<RecordCommercialLeadResult> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const ipHash = params.clientIp ? hashClientIpForLead(params.clientIp) : null;

  const [inserted] = await db
    .insert(CommercialLead)
    .values({
      status: "new",
      intent: params.intent,
      fullName: params.fullName.trim().slice(0, 160),
      email: normalizedEmail.slice(0, 256),
      phone: params.phone?.trim().slice(0, 40) ?? null,
      companyName: params.companyName.trim().slice(0, 256),
      rif: params.rif?.trim().slice(0, 32) ?? null,
      teamSize: params.teamSize?.slice(0, 32) ?? null,
      approxSkus: params.approxSkus?.slice(0, 32) ?? null,
      currentTools: params.currentTools?.slice(0, 128) ?? null,
      message: params.message?.trim().slice(0, 2000) ?? null,
      sourcePath: params.sourcePath?.trim().slice(0, 256) ?? null,
      sourceContext: params.sourceContext?.trim().slice(0, 128) ?? null,
      utmSource: params.utmSource?.trim().slice(0, 128) ?? null,
      utmMedium: params.utmMedium?.trim().slice(0, 128) ?? null,
      utmCampaign: params.utmCampaign?.trim().slice(0, 128) ?? null,
      workspaceId: params.workspaceId ?? null,
      userId: params.userId ?? null,
      ipHash,
      emailDeliveryStatus: "queued_no_provider",
    })
    .returning({ id: CommercialLead.id });

  if (!inserted) {
    throw new Error("No se pudo registrar la solicitud comercial");
  }

  let deliveryStatus: EmailDeliveryMode = "queued_no_provider";

  try {
    const rawInbox =
      params.emailConfig?.salesInboxEmail ??
      process.env.SALES_INBOX_EMAIL ??
      process.env.NEXT_PUBLIC_CONTACT_EMAIL ??
      "";
    const salesInbox = rawInbox.trim();
    const ownerRecipient =
      salesInbox.length > 0 ? salesInbox : "pendiente-configurar@cendaro.local";

    const ownerMail = buildLeadOwnerNotificationEmail({
      id: inserted.id,
      intent: params.intent,
      fullName: params.fullName,
      companyName: params.companyName,
      email: normalizedEmail,
      phone: params.phone,
      rif: params.rif,
      teamSize: params.teamSize,
      approxSkus: params.approxSkus,
      currentTools: params.currentTools,
      sourceContext: params.sourceContext,
      workspaceId: params.workspaceId,
      message: params.message,
    });

    const ownerResult = await dispatchTransactionalEmail(
      db,
      {
        category: "lead_owner_alert",
        to: ownerRecipient,
        replyTo: normalizedEmail,
        subject: ownerMail.subject,
        html: ownerMail.html,
        text: ownerMail.text,
        idempotencyKey: `lead-owner-alert/${inserted.id}`,
        payloadMeta: {
          leadId: inserted.id,
          intent: params.intent,
          companyName: params.companyName,
          inboxConfigured: Boolean(salesInbox),
        },
      },
      salesInbox
        ? params.emailConfig
        : { ...params.emailConfig, resendApiKey: "" },
    );

    const ackMail = buildLeadProspectAckEmail({
      fullName: params.fullName,
      companyName: params.companyName,
      intent: params.intent,
    });

    const ackResult = await dispatchTransactionalEmail(
      db,
      {
        category: "lead_prospect_ack",
        to: normalizedEmail,
        subject: ackMail.subject,
        html: ackMail.html,
        text: ackMail.text,
        idempotencyKey: `lead-prospect-ack/${inserted.id}`,
        payloadMeta: {
          leadId: inserted.id,
          intent: params.intent,
        },
      },
      params.emailConfig,
    );

    deliveryStatus =
      ownerResult.status === "sent" || ackResult.status === "sent"
        ? "sent"
        : ownerResult.status === "failed" && ackResult.status === "failed"
          ? "failed"
          : "queued_no_provider";

    if (deliveryStatus !== "queued_no_provider") {
      await db
        .update(CommercialLead)
        .set({ emailDeliveryStatus: deliveryStatus })
        .where(eq(CommercialLead.id, inserted.id));
    }
  } catch (error) {
    logger.warn("[onboarding/lead] non-fatal email notification error", {
      leadId: inserted.id,
      reason: error instanceof Error ? error.message : String(error),
    });
  }

  return {
    leadId: inserted.id,
    emailDeliveryStatus: deliveryStatus,
  };
}
