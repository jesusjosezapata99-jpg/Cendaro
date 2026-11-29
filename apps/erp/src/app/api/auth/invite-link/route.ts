/**
 * GET & POST /api/auth/invite-link
 *
 * - GET `?token=...`: Public preview metadata so `/register?invite=<token>` can
 *   display the inviting company name, locked target email, and assigned role.
 * - POST: Authenticated `owner` / `admin` endpoint that verifies workspace
 *   membership, MFA compliance (`aal2`), and `workspace_quota.max_users`, signs
 *   a 7-day HMAC invite link, dispatches an invite email via `email_outbox` /
 *   Resend, writes a WORM `audit_log` entry, and returns `{ inviteUrl, whatsappShareUrl }`.
 */
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod/v4";

import type { UserRole } from "@cendaro/validators";
import {
  buildAuditIntegrityMetadata,
  buildSupabaseAuthEmail,
  createSignedWorkspaceInviteToken,
  dispatchTransactionalEmail,
  INVITE_ALLOWED_ROLES,
  isValidUuid,
  logger,
  mapClaimsToUser,
  mfaComplianceFor,
  verifySignedWorkspaceInviteToken,
} from "@cendaro/api";
import { createSupabaseServerClient } from "@cendaro/auth/server";
import { getDb } from "@cendaro/db/client";

import { env } from "~/env";
import { getClientIp } from "~/lib/client-ip";
import { rateLimit } from "~/lib/rate-limit";
import { readBodyWithByteLimit } from "~/lib/request-body-limit";
import { resolveSiteUrl } from "~/lib/site";
import { isTrustedOrigin } from "~/lib/trusted-origin";

const WORKSPACE_COOKIE = "cendaro-workspace-id";
const MAX_BODY_BYTES = 8 * 1024;
const CREATOR_ROLES: readonly UserRole[] = ["owner", "admin"];

const AUTH_SECURITY_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
} as const;

function json(body: unknown, status: number, extra: HeadersInit = {}) {
  return NextResponse.json(body, {
    status,
    headers: { ...AUTH_SECURITY_HEADERS, ...extra },
  });
}

const createInviteBodySchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Correo electrónico inválido")
    .max(254),
  role: z.enum(INVITE_ALLOWED_ROLES),
});

const ROLE_LABELS_ES: Record<string, string> = {
  admin: "Administrador",
  supervisor: "Supervisor",
  employee: "Empleado",
  vendor: "Vendedor",
  marketing: "Marketing",
};

export async function GET(request: Request) {
  const ip = getClientIp(request.headers);
  const { success: allowed } = await rateLimit(`invite-preview:${ip}`, {
    window: 60_000,
    max: 30,
  });
  if (!allowed) {
    return json({ valid: false, error: "Demasiadas consultas" }, 429);
  }

  const url = new URL(request.url);
  const token = url.searchParams.get("token");
  const secret = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) {
    return json({ valid: false, error: "Servicio no disponible" }, 503);
  }

  const verified = verifySignedWorkspaceInviteToken(token, secret);
  if (!verified.ok) {
    return json(
      {
        valid: false,
        reason: verified.reason,
        error:
          verified.reason === "expired"
            ? "Este enlace de invitación expiró. Solicita uno nuevo al administrador."
            : "Enlace de invitación inválido.",
      },
      400,
    );
  }

  return json(
    {
      valid: true,
      workspaceName: verified.claims.wsName,
      email: verified.claims.email,
      role: verified.claims.role,
      roleLabel: ROLE_LABELS_ES[verified.claims.role] ?? verified.claims.role,
      expiresAt: new Date(verified.claims.exp * 1_000).toISOString(),
    },
    200,
  );
}

export async function POST(request: Request) {
  const ip = getClientIp(request.headers);
  const { success: allowed, reset } = await rateLimit(`invite-link:${ip}`, {
    window: 60_000,
    max: 10,
  });
  if (!allowed) {
    return json(
      { error: "Demasiados intentos. Intenta nuevamente en un minuto." },
      429,
      {
        "Retry-After": String(
          Math.max(1, Math.ceil((reset - Date.now()) / 1_000)),
        ),
      },
    );
  }

  if (!isTrustedOrigin(request.headers, request.url)) {
    return json({ error: "Solicitud no autorizada" }, 403);
  }

  let req: Request = request;
  const rawContentLength = req.headers.get("content-length");
  if (rawContentLength && parseInt(rawContentLength, 10) > MAX_BODY_BYTES) {
    return json({ error: "Solicitud demasiado grande" }, 413);
  }
  if (!rawContentLength) {
    const limited = await readBodyWithByteLimit(req, MAX_BODY_BYTES);
    if (!limited.ok) {
      return json({ error: "Solicitud demasiado grande" }, 413);
    }
    req = limited.request;
  }

  const parsed = createInviteBodySchema.safeParse(
    await req.json().catch(() => ({})),
  );
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? "Datos inválidos";
    return json({ error: msg }, 400);
  }

  const { email, role } = parsed.data;

  const cookieStore = await cookies();
  const supabase = createSupabaseServerClient(
    cookieStore,
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );
  const {
    data: { user: caller },
  } = await supabase.auth.getUser();
  if (!caller) {
    return json({ error: "No autenticado" }, 401);
  }

  const workspaceId =
    request.headers.get("x-workspace-id") ??
    cookieStore.get(WORKSPACE_COOKIE)?.value;
  if (!isValidUuid(workspaceId)) {
    return json({ error: "Workspace no especificado" }, 400);
  }

  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) {
    return json({ error: "Servicio no disponible temporalmente" }, 503);
  }

  const { createClient } = await import("@supabase/supabase-js");
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const [
    { data: membership },
    { data: callerProfile },
    { data: workspaceRow },
  ] = await Promise.all([
    admin
      .from("workspace_member")
      .select("role")
      .eq("user_id", caller.id)
      .eq("workspace_id", workspaceId)
      .eq("status", "active")
      .maybeSingle<{ role: UserRole }>(),
    admin
      .from("user_profile")
      .select("full_name, status")
      .eq("id", caller.id)
      .maybeSingle<{ full_name: string; status: string }>(),
    admin
      .from("workspace")
      .select("id, name, status")
      .eq("id", workspaceId)
      .maybeSingle<{ id: string; name: string; status: string }>(),
  ]);

  const callerRole = membership?.role;
  if (
    !callerRole ||
    !CREATOR_ROLES.includes(callerRole) ||
    callerProfile?.status !== "active" ||
    workspaceRow?.status !== "active"
  ) {
    return json({ error: "No tienes permisos para invitar miembros" }, 403);
  }

  if (role === "admin" && callerRole !== "owner") {
    return json(
      { error: "Solo el propietario puede invitar administradores" },
      403,
    );
  }

  const claimsResponse =
    typeof supabase.auth.getClaims === "function"
      ? await supabase.auth.getClaims()
      : { data: null };
  const callerAal = mapClaimsToUser(claimsResponse.data?.claims)?.aal ?? null;
  if (mfaComplianceFor(callerRole, callerAal).blocked) {
    return json(
      {
        error:
          "Tu rol requiere autenticación de dos factores (TOTP). Actívala en Configuración → Seguridad.",
        mfaRequired: true,
      },
      403,
    );
  }

  const [
    { data: quota, error: quotaError },
    { count: activeMembers, error: countError },
  ] = await Promise.all([
    admin
      .from("workspace_quota")
      .select("max_users")
      .eq("workspace_id", workspaceId)
      .maybeSingle<{ max_users: number }>(),
    admin
      .from("workspace_member")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .eq("status", "active"),
  ]);

  if (quotaError || countError || activeMembers === null) {
    logger.error("[invite-link] quota lookup failed", { workspaceId });
    return json({ error: "Servicio no disponible temporalmente" }, 503);
  }

  const maxUsers = quota?.max_users ?? -1;
  if (maxUsers >= 0 && activeMembers >= maxUsers) {
    return json(
      {
        error: `Tu plan actual permite hasta ${maxUsers} usuario(s) activo(s). Amplía a Plan Pro o Empresa en Configuración para invitar a tu equipo.`,
      },
      409,
    );
  }

  const signed = createSignedWorkspaceInviteToken(
    {
      workspaceId,
      workspaceName: workspaceRow.name,
      email,
      role,
      inviterId: caller.id,
    },
    serviceKey,
  );

  const siteOrigin = resolveSiteUrl(env.NEXT_PUBLIC_SITE_URL).origin;
  const inviteUrl = `${siteOrigin}/register?invite=${encodeURIComponent(signed.token)}`;
  const roleLabel = ROLE_LABELS_ES[role] ?? role;
  const whatsappText = `Hola, te invité a unirte al espacio de ${workspaceRow.name} en Cendaro ERP con el rol de ${roleLabel}. Crea tu contraseña aquí (válido por 7 días): ${inviteUrl}`;
  const whatsappShareUrl = `https://wa.me/?text=${encodeURIComponent(whatsappText)}`;

  // Non-fatal outbound invite email (queued in email_outbox or sent via Resend)
  try {
    const mail = buildSupabaseAuthEmail({
      actionType: "invite",
      confirmUrl: inviteUrl,
      recipientEmail: email,
    });
    await dispatchTransactionalEmail(
      getDb(),
      {
        category: "auth_invite",
        to: email,
        subject: `Invitación a ${workspaceRow.name} — Cendaro ERP`,
        html: mail.html,
        text: mail.text,
        idempotencyKey: `ws-invite-link/${signed.claims.jti}`,
        payloadMeta: {
          workspaceId,
          workspaceName: workspaceRow.name,
          role,
          inviterId: caller.id,
        },
      },
      {
        resendApiKey: env.RESEND_API_KEY,
        emailFrom: env.EMAIL_FROM,
      },
    );
  } catch (err) {
    logger.warn("[invite-link] non-fatal email dispatch error", {
      workspaceId,
      reason: err instanceof Error ? err.message : String(err),
    });
  }

  // Audit record via admin service role
  const newValue = {
    email,
    role,
    jti: signed.claims.jti,
    expiresAt: signed.expiresAt.toISOString(),
  };
  await admin.from("audit_log").insert({
    workspace_id: workspaceId,
    actor_id: caller.id,
    actor_role: callerRole,
    actor_name: callerProfile.full_name,
    action: "workspace.invite_link_created",
    entity: "workspace_member",
    new_value: newValue,
    metadata: buildAuditIntegrityMetadata({
      workspaceId,
      actorId: caller.id,
      action: "workspace.invite_link_created",
      entity: "workspace_member",
      newValue,
    }),
  });

  return json(
    {
      inviteUrl,
      whatsappShareUrl,
      email,
      role,
      roleLabel,
      workspaceName: workspaceRow.name,
      expiresAt: signed.expiresAt.toISOString(),
    },
    200,
  );
}
