/**
 * Cendaro — Founder Platform Super-Admin Router (`platformAdmin.*`)
 *
 * Strictly gated by server-side `SUPER_ADMIN_EMAILS` (comma-separated allowlist).
 * Fails closed (`FORBIDDEN`) when `SUPER_ADMIN_EMAILS` is unset, blank, or does
 * not match the authenticated caller's verified email.
 *
 * Runs on `selfProcedure` (pooled `postgres`, bypassing `app_user` tenant RLS)
 * because `public.commercial_lead` and `public.email_outbox` have `REVOKE ALL`
 * for `app_user` by design (migration 039), and cross-tenant workspace plan
 * activation calls `public.activate_workspace_plan(...)`.
 */
import { TRPCError } from "@trpc/server";
import { count, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod/v4";

import {
  CommercialLead,
  EmailOutbox,
  Product,
  UserProfile,
  Workspace,
  WorkspaceMember,
  WorkspaceQuota,
} from "@cendaro/db/schema";
import { LEAD_STATUSES, sanitizePublicText } from "@cendaro/validators";

import type { AuthenticatedUser } from "../trpc";
import { isTransactionalEmailConfigured } from "../services/email/mailer";
import {
  createTRPCRouter,
  evictWorkspaceModuleCache,
  selfProcedure,
} from "../trpc";

export function parseSuperAdminEmails(raw?: string | null): Set<string> {
  if (!raw || typeof raw !== "string") return new Set();
  const entries = raw
    .split(/[,;\s]+/)
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item.length >= 5 && item.includes("@"));
  return new Set(entries);
}

export function isFounderSuperAdmin(
  email: string | null | undefined,
  rawAllowlist: string | null | undefined = process.env.SUPER_ADMIN_EMAILS,
): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  const allowlist = parseSuperAdminEmails(rawAllowlist);
  if (allowlist.size === 0) return false;
  return allowlist.has(normalized);
}

function assertFounderSuperAdmin(user: AuthenticatedUser): void {
  if (!isFounderSuperAdmin(user.email)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "Acceso restringido al operador de plataforma (SUPER_ADMIN_EMAILS).",
    });
  }
}

export const platformAdminRouter = createTRPCRouter({
  /**
   * Lightweight check used by `/settings` and `/platform-admin` to determine
   * whether the current user is in `SUPER_ADMIN_EMAILS` without throwing 403
   * in normal tenant settings views.
   */
  accessStatus: selfProcedure.query(({ ctx }) => {
    const allowlist = parseSuperAdminEmails(process.env.SUPER_ADMIN_EMAILS);
    const callerEmail = ctx.user.email?.trim().toLowerCase() ?? "";
    return {
      configured: allowlist.size > 0,
      isSuperAdmin: callerEmail.length > 0 && allowlist.has(callerEmail),
    };
  }),

  /**
   * Full commercial funnel, tenant directory & transactional email outbox snapshot.
   * Uses strictly sequential `await` queries (zero concurrent queries on a client).
   */
  overview: selfProcedure
    .input(
      z
        .object({
          leadStatus: z.enum(LEAD_STATUSES).optional(),
          limit: z.number().int().min(10).max(200).default(100),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      assertFounderSuperAdmin(ctx.user);

      const leadLimit = input?.limit ?? 100;

      const leadStatusRows = await ctx.db
        .select({
          status: CommercialLead.status,
          total: count(CommercialLead.id),
        })
        .from(CommercialLead)
        .groupBy(CommercialLead.status);

      const workspacePlanRows = await ctx.db
        .select({
          plan: Workspace.plan,
          total: count(Workspace.id),
        })
        .from(Workspace)
        .groupBy(Workspace.plan);

      const outboxStatusRows = await ctx.db
        .select({
          status: EmailOutbox.status,
          total: count(EmailOutbox.id),
        })
        .from(EmailOutbox)
        .groupBy(EmailOutbox.status);

      const leads = await ctx.db
        .select()
        .from(CommercialLead)
        .where(
          input?.leadStatus
            ? eq(CommercialLead.status, input.leadStatus)
            : undefined,
        )
        .orderBy(desc(CommercialLead.createdAt))
        .limit(leadLimit);

      const workspacesRaw = await ctx.db
        .select({
          id: Workspace.id,
          name: Workspace.name,
          slug: Workspace.slug,
          plan: Workspace.plan,
          status: Workspace.status,
          createdAt: Workspace.createdAt,
          maxUsers: WorkspaceQuota.maxUsers,
          maxWarehouses: WorkspaceQuota.maxWarehouses,
          maxProducts: WorkspaceQuota.maxProducts,
          maxCustomers: WorkspaceQuota.maxCustomers,
        })
        .from(Workspace)
        .leftJoin(WorkspaceQuota, eq(WorkspaceQuota.workspaceId, Workspace.id))
        .orderBy(desc(Workspace.createdAt))
        .limit(150);

      const wsIds = workspacesRaw.map((w) => w.id);

      const memberRows =
        wsIds.length > 0
          ? await ctx.db
              .select({
                workspaceId: WorkspaceMember.workspaceId,
                role: WorkspaceMember.role,
                status: WorkspaceMember.status,
                email: UserProfile.email,
                fullName: UserProfile.fullName,
              })
              .from(WorkspaceMember)
              .leftJoin(UserProfile, eq(UserProfile.id, WorkspaceMember.userId))
              .where(inArray(WorkspaceMember.workspaceId, wsIds))
          : [];

      const productCountRows =
        wsIds.length > 0
          ? await ctx.db
              .select({
                workspaceId: Product.workspaceId,
                total: count(Product.id),
              })
              .from(Product)
              .where(inArray(Product.workspaceId, wsIds))
              .groupBy(Product.workspaceId)
          : [];

      const productCountByWs = new Map(
        productCountRows.map((r) => [r.workspaceId, Number(r.total)]),
      );

      const workspaces = workspacesRaw.map((ws) => {
        const wsMembers = memberRows.filter(
          (m) => m.workspaceId === ws.id && m.status === "active",
        );
        const owner = wsMembers.find((m) => m.role === "owner") ?? wsMembers[0];
        return {
          ...ws,
          activeMembers: wsMembers.length,
          ownerEmail: owner?.email ?? null,
          ownerName: owner?.fullName ?? null,
          productCount: productCountByWs.get(ws.id) ?? 0,
        };
      });

      const outbox = await ctx.db
        .select({
          id: EmailOutbox.id,
          category: EmailOutbox.category,
          recipientEmail: EmailOutbox.recipientEmail,
          subject: EmailOutbox.subject,
          status: EmailOutbox.status,
          providerMessageId: EmailOutbox.providerMessageId,
          lastError: EmailOutbox.lastError,
          createdAt: EmailOutbox.createdAt,
          sentAt: EmailOutbox.sentAt,
        })
        .from(EmailOutbox)
        .orderBy(desc(EmailOutbox.createdAt))
        .limit(60);

      const leadCounts = {
        new: 0,
        contacted: 0,
        qualified: 0,
        converted: 0,
        archived: 0,
      };
      for (const row of leadStatusRows) {
        leadCounts[row.status] = Number(row.total);
      }

      const planCounts = {
        starter: 0,
        pro: 0,
        enterprise: 0,
      };
      for (const row of workspacePlanRows) {
        planCounts[row.plan] = Number(row.total);
      }

      const outboxCounts = {
        queued_no_provider: 0,
        sent: 0,
        failed: 0,
      };
      for (const row of outboxStatusRows) {
        outboxCounts[row.status] = Number(row.total);
      }

      return {
        emailProviderLive: isTransactionalEmailConfigured(),
        salesInboxConfigured: Boolean(
          (
            process.env.SALES_INBOX_EMAIL ??
            process.env.NEXT_PUBLIC_CONTACT_EMAIL ??
            ""
          ).trim(),
        ),
        leadCounts,
        planCounts,
        outboxCounts,
        leads,
        workspaces,
        outbox,
      };
    }),

  /**
   * Updates lead status (`new | contacted | qualified | converted | archived`)
   * and founder CRM notes (`owner_notes`).
   */
  updateLead: selfProcedure
    .input(
      z.object({
        leadId: z.string().uuid(),
        status: z.enum(LEAD_STATUSES),
        ownerNotes: z
          .string()
          .max(2000)
          .transform((val) => sanitizePublicText(val))
          .optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      assertFounderSuperAdmin(ctx.user);

      const [updated] = await ctx.db
        .update(CommercialLead)
        .set({
          status: input.status,
          ...(input.ownerNotes !== undefined
            ? { ownerNotes: input.ownerNotes || null }
            : {}),
        })
        .where(eq(CommercialLead.id, input.leadId))
        .returning({
          id: CommercialLead.id,
          status: CommercialLead.status,
          ownerNotes: CommercialLead.ownerNotes,
          updatedAt: CommercialLead.updatedAt,
        });

      if (!updated) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Prospecto comercial no encontrado",
        });
      }

      return updated;
    }),

  /**
   * Activates or switches any tenant workspace plan (`starter | pro | enterprise`)
   * atomically via `public.activate_workspace_plan(...)` (migration 039),
   * evicts the in-memory workspace module cache immediately, and optionally
   * marks a linked commercial lead as `converted`.
   */
  activateWorkspacePlan: selfProcedure
    .input(
      z.object({
        workspaceId: z.string().uuid(),
        plan: z.enum(["starter", "pro", "enterprise"]),
        maxUsers: z.number().int().min(-1).max(10_000).nullable().optional(),
        maxWarehouses: z
          .number()
          .int()
          .min(-1)
          .max(1_000)
          .nullable()
          .optional(),
        linkedLeadId: z.string().uuid().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      assertFounderSuperAdmin(ctx.user);

      const maxUsersParam = input.maxUsers ?? null;
      const maxWarehousesParam = input.maxWarehouses ?? null;

      const { rows } = await ctx.db.execute<{
        result: {
          workspaceId: string;
          previousPlan: string;
          plan: string;
          maxUsers: number;
          maxWarehouses: number;
        };
      }>(
        sql`SELECT public.activate_workspace_plan(${input.workspaceId}::uuid, ${input.plan}::public.workspace_plan, ${maxUsersParam}::integer, ${maxWarehousesParam}::integer) AS result`,
      );

      const activation = rows[0]?.result;
      if (!activation) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "No se pudo actualizar el plan del workspace",
        });
      }

      if (input.linkedLeadId) {
        await ctx.db
          .update(CommercialLead)
          .set({ status: "converted" })
          .where(eq(CommercialLead.id, input.linkedLeadId));
      }

      evictWorkspaceModuleCache(input.workspaceId);

      ctx.log.info("[platform-admin] workspace plan activated", {
        workspaceId: input.workspaceId,
        previousPlan: activation.previousPlan,
        nextPlan: activation.plan,
        actorEmail: ctx.user.email,
      });

      return activation;
    }),
});
