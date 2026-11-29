/**
 * Cendaro — Cryptographically Signed Workspace Invite Links (Zero-DDL)
 *
 * Allows workspace owners/admins on Pro and Enterprise plans to generate a
 * 7-day signed invite link (`cwi1.<payloadB64Url>.<sigB64Url>`) shareable via
 * WhatsApp or email so brand-new employees can register and join the workspace
 * directly with their assigned role.
 *
 * Security invariants:
 *  - Signing key is derived via HKDF-SHA256 from the server master secret with
 *    domain separation (`cendaro-ws-invite-hmac-v1`), never using the raw secret.
 *  - Constant-time `timingSafeEqual` signature verification prevents oracle leaks.
 *  - Seat quota (`workspace_quota.max_users`) and workspace active status are
 *    re-verified atomically inside a PostgreSQL transaction upon redemption.
 *  - Existing `owner` memberships can never be downgraded by redeeming an invite.
 */
import crypto from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod/v4";

import type { getDb } from "@cendaro/db/client";
import { UserProfile, Workspace, WorkspaceMember } from "@cendaro/db/schema";

import { logAudit } from "../modules/audit";
import { assertSeatAvailable } from "../modules/workspace-seats";

type PoolDb = ReturnType<typeof getDb>;
type AuditTx = Parameters<typeof logAudit>[0];

export const INVITE_ALLOWED_ROLES = [
  "admin",
  "supervisor",
  "employee",
  "vendor",
  "marketing",
] as const;

export type InviteAllowedRole = (typeof INVITE_ALLOWED_ROLES)[number];

const TOKEN_PREFIX = "cwi1";
export const DEFAULT_INVITE_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

const inviteClaimsSchema = z.object({
  v: z.literal(1),
  wsId: z.string().uuid(),
  wsName: z.string().min(1).max(160),
  email: z.string().email().max(254),
  role: z.enum(INVITE_ALLOWED_ROLES),
  inviterId: z.string().uuid(),
  iat: z.number().int().positive(),
  exp: z.number().int().positive(),
  jti: z.string().min(8).max(64),
});

export type WorkspaceInviteClaims = z.infer<typeof inviteClaimsSchema>;

function deriveInviteHmacKey(masterSecret: string): Buffer {
  if (!masterSecret || masterSecret.trim().length < 16) {
    throw new Error(
      "Master secret for invite token signing is missing or too short",
    );
  }
  const derived = crypto.hkdfSync(
    "sha256",
    Buffer.from(masterSecret, "utf8"),
    Buffer.from("cendaro-ws-invite-salt-v1", "utf8"),
    Buffer.from("cendaro-ws-invite-hmac-v1", "utf8"),
    32,
  );
  return Buffer.from(derived);
}

export interface CreateInviteTokenInput {
  workspaceId: string;
  workspaceName: string;
  email: string;
  role: InviteAllowedRole;
  inviterId: string;
  ttlSeconds?: number;
  nowSeconds?: number;
}

export interface CreatedInviteToken {
  token: string;
  claims: WorkspaceInviteClaims;
  expiresAt: Date;
}

export function createSignedWorkspaceInviteToken(
  input: CreateInviteTokenInput,
  masterSecret: string,
): CreatedInviteToken {
  const nowSec = input.nowSeconds ?? Math.floor(Date.now() / 1_000);
  const ttl = input.ttlSeconds ?? DEFAULT_INVITE_TTL_SECONDS;
  const claims: WorkspaceInviteClaims = inviteClaimsSchema.parse({
    v: 1,
    wsId: input.workspaceId,
    wsName: input.workspaceName.trim().slice(0, 160),
    email: input.email.trim().toLowerCase(),
    role: input.role,
    inviterId: input.inviterId,
    iat: nowSec,
    exp: nowSec + ttl,
    jti: crypto.randomBytes(12).toString("hex"),
  });

  const payloadB64 = Buffer.from(JSON.stringify(claims), "utf8").toString(
    "base64url",
  );
  const signingInput = `${TOKEN_PREFIX}.${payloadB64}`;
  const key = deriveInviteHmacKey(masterSecret);
  const sigB64 = crypto
    .createHmac("sha256", key)
    .update(signingInput, "utf8")
    .digest("base64url");

  return {
    token: `${signingInput}.${sigB64}`,
    claims,
    expiresAt: new Date(claims.exp * 1_000),
  };
}

export type VerifyInviteTokenResult =
  | { ok: true; claims: WorkspaceInviteClaims }
  | { ok: false; reason: "malformed" | "bad_signature" | "expired" };

export function verifySignedWorkspaceInviteToken(
  rawToken: string | null | undefined,
  masterSecret: string,
  nowSeconds: number = Math.floor(Date.now() / 1_000),
): VerifyInviteTokenResult {
  if (!rawToken || typeof rawToken !== "string" || rawToken.length > 2_048) {
    return { ok: false, reason: "malformed" };
  }
  const parts = rawToken.trim().split(".");
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
    return { ok: false, reason: "malformed" };
  }
  const [, payloadB64, providedSigB64] = parts;
  if (!payloadB64 || !providedSigB64) {
    return { ok: false, reason: "malformed" };
  }

  let key: Buffer;
  try {
    key = deriveInviteHmacKey(masterSecret);
  } catch {
    return { ok: false, reason: "bad_signature" };
  }

  const signingInput = `${TOKEN_PREFIX}.${payloadB64}`;
  const expectedSig = crypto
    .createHmac("sha256", key)
    .update(signingInput, "utf8")
    .digest();

  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(providedSigB64, "base64url");
  } catch {
    return { ok: false, reason: "malformed" };
  }

  if (
    providedSig.length !== expectedSig.length ||
    !crypto.timingSafeEqual(providedSig, expectedSig)
  ) {
    return { ok: false, reason: "bad_signature" };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf8"),
    );
  } catch {
    return { ok: false, reason: "malformed" };
  }

  const validated = inviteClaimsSchema.safeParse(parsedJson);
  if (!validated.success) {
    return { ok: false, reason: "malformed" };
  }

  if (validated.data.exp <= nowSeconds) {
    return { ok: false, reason: "expired" };
  }

  return { ok: true, claims: validated.data };
}

function buildInviteUsername(email: string, userId: string): string {
  const local = (email.split("@")[0] ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .slice(0, 64);
  const suffix = userId.replace(/-/g, "").slice(0, 6);
  return local ? `${local}_${suffix}` : `user_${suffix}`;
}

export interface RedeemWorkspaceInviteParams {
  userId: string;
  email: string;
  fullName: string;
  phone?: string | null;
  claims: WorkspaceInviteClaims;
}

export interface RedeemWorkspaceInviteResult {
  workspaceId: string;
  workspaceName: string;
  role: string;
}

export async function acceptSignedWorkspaceInviteInDb(
  db: PoolDb,
  params: RedeemWorkspaceInviteParams,
): Promise<RedeemWorkspaceInviteResult> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const cleanName = params.fullName.trim().slice(0, 160);

  return await db.transaction(async (trx) => {
    const tx = trx as unknown as AuditTx;

    await trx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtext(${`cendaro:invite:${params.claims.wsId}`}))`,
    );

    const [workspace] = await trx
      .select({
        id: Workspace.id,
        name: Workspace.name,
        status: Workspace.status,
        organizationId: Workspace.organizationId,
      })
      .from(Workspace)
      .where(eq(Workspace.id, params.claims.wsId))
      .limit(1);

    if (workspace?.status !== "active") {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "El espacio de trabajo de esta invitación no está disponible",
      });
    }

    const [existingMember] = await trx
      .select({
        id: WorkspaceMember.id,
        role: WorkspaceMember.role,
        status: WorkspaceMember.status,
      })
      .from(WorkspaceMember)
      .where(
        and(
          eq(WorkspaceMember.workspaceId, workspace.id),
          eq(WorkspaceMember.userId, params.userId),
        ),
      )
      .limit(1);

    // Ensure profile exists and carries workspace defaults if unset
    const [existingProfile] = await trx
      .select()
      .from(UserProfile)
      .where(eq(UserProfile.id, params.userId))
      .limit(1);

    if (!existingProfile) {
      await trx.insert(UserProfile).values({
        id: params.userId,
        email: normalizedEmail,
        fullName: cleanName,
        username: buildInviteUsername(normalizedEmail, params.userId),
        role: params.claims.role,
        status: "active",
        phone: params.phone?.trim().slice(0, 32) ?? null,
        organizationId: workspace.organizationId,
        defaultWorkspaceId: workspace.id,
      });
    } else {
      await trx
        .update(UserProfile)
        .set({
          fullName: cleanName || existingProfile.fullName,
          ...(params.phone ? { phone: params.phone.trim().slice(0, 32) } : {}),
          ...(!existingProfile.organizationId && workspace.organizationId
            ? { organizationId: workspace.organizationId }
            : {}),
          ...(!existingProfile.defaultWorkspaceId
            ? { defaultWorkspaceId: workspace.id }
            : {}),
        })
        .where(eq(UserProfile.id, params.userId));
    }

    if (existingMember?.status === "active") {
      return {
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        role: existingMember.role,
      };
    }

    if (existingMember?.status === "suspended") {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "Tu membresía en esta empresa se encuentra suspendida",
      });
    }

    // Re-check seat availability atomically before activating a new seat
    await assertSeatAvailable(tx, workspace.id, ["active"]);

    let memberId: string | undefined = existingMember?.id;
    if (!existingMember) {
      const [inserted] = await trx
        .insert(WorkspaceMember)
        .values({
          workspaceId: workspace.id,
          userId: params.userId,
          role: params.claims.role,
          status: "active",
          invitedBy: params.claims.inviterId,
          joinedAt: new Date(),
        })
        .returning({ id: WorkspaceMember.id });
      memberId = inserted?.id;
    } else {
      await trx
        .update(WorkspaceMember)
        .set({
          role: existingMember.role === "owner" ? "owner" : params.claims.role,
          status: "active",
          invitedBy: params.claims.inviterId,
          joinedAt: new Date(),
        })
        .where(
          and(
            eq(WorkspaceMember.id, existingMember.id),
            eq(WorkspaceMember.workspaceId, workspace.id),
          ),
        );
    }

    await logAudit(
      tx,
      { id: params.userId, email: normalizedEmail },
      {
        workspaceId: workspace.id,
        action: "workspace.invite_link_accepted",
        entity: "workspace_member",
        entityId: memberId,
        newValue: {
          email: normalizedEmail,
          name: cleanName,
          role: params.claims.role,
          inviterId: params.claims.inviterId,
          jti: params.claims.jti,
        },
      },
    );

    return {
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      role: params.claims.role,
    };
  });
}
