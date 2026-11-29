/**
 * POST /api/auth/accept-invite-link
 *
 * Redeems a 7-day HMAC-SHA256 signed workspace invite link:
 *  - Verifies signature & expiration (`verifySignedWorkspaceInviteToken`)
 *  - Creates the invited employee's Supabase Auth account (or authenticates an
 *    existing account if they already registered with that email and know their
 *    current password — preventing account takeover)
 *  - Atomically checks `workspace_quota.max_users` and inserts `workspace_member`
 *    + `user_profile` + WORM `audit_log` via `acceptSignedWorkspaceInviteInDb`
 *  - Establishes SSR session cookies + `cendaro-workspace-id` and redirects to `/dashboard`.
 */
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod/v4";

import {
  acceptSignedWorkspaceInviteInDb,
  isValidUuid,
  logger,
  verifySignedWorkspaceInviteToken,
} from "@cendaro/api";
import { createSupabaseServerClient } from "@cendaro/auth/server";
import { getDb } from "@cendaro/db/client";
import { sanitizePublicText } from "@cendaro/validators";

import { env } from "~/env";
import { getClientIp } from "~/lib/client-ip";
import { rateLimitComposite } from "~/lib/rate-limit";
import { readBodyWithByteLimit } from "~/lib/request-body-limit";
import { isTrustedOrigin } from "~/lib/trusted-origin";
import { verifyTurnstileToken } from "~/lib/turnstile";

const MAX_BODY_BYTES = 8 * 1024;
const WORKSPACE_COOKIE = "cendaro-workspace-id";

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

const acceptInviteBodySchema = z.object({
  token: z.string().min(20).max(2048),
  fullName: z
    .string()
    .transform((v) => sanitizePublicText(v))
    .pipe(
      z
        .string()
        .min(2, "Ingresa tu nombre y apellido")
        .max(160, "Máximo 160 caracteres"),
    ),
  password: z
    .string()
    .min(8, "La contraseña debe tener al menos 8 caracteres")
    .max(256, "Contraseña demasiado larga"),
  phone: z
    .string()
    .max(40)
    .transform((v) => sanitizePublicText(v))
    .optional(),
  captchaToken: z.string().max(2048).optional(),
  websiteUrl: z.string().max(256).optional(),
});

export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return json({ error: "Tipo de contenido inválido" }, 415);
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

  const ip = getClientIp(req.headers);

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return json({ error: "Solicitud inválida" }, 400);
  }

  const parsed = acceptInviteBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message ?? "Datos inválidos";
    return json({ error: firstIssue }, 400);
  }

  const { token, fullName, password, phone, captchaToken, websiteUrl } =
    parsed.data;

  if (websiteUrl && websiteUrl.trim().length > 0) {
    return json({ error: "Solicitud rechazada" }, 400);
  }

  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) {
    return json({ error: "Servicio no disponible temporalmente" }, 503);
  }

  const verified = verifySignedWorkspaceInviteToken(token, serviceKey);
  if (!verified.ok) {
    return json(
      {
        error:
          verified.reason === "expired"
            ? "Este enlace de invitación expiró. Pide un nuevo enlace a tu administrador."
            : "Enlace de invitación inválido o alterado.",
      },
      400,
    );
  }

  const { claims } = verified;

  const captchaResult = await verifyTurnstileToken(
    captchaToken,
    ip,
    env.TURNSTILE_SECRET_KEY,
  );
  if (!captchaResult.success) {
    return json(
      { error: "Verificación de seguridad fallida. Intenta nuevamente." },
      403,
    );
  }

  const emailHash = crypto
    .createHash("sha256")
    .update(`cendaro:accept-invite:${claims.email}`)
    .digest("hex")
    .slice(0, 24);

  const rlResult = await rateLimitComposite([
    { key: `accept-invite:ip:${ip}`, window: 15 * 60_000, max: 8 },
    { key: `accept-invite:email:${emailHash}`, window: 15 * 60_000, max: 5 },
  ]);
  if (!rlResult.success) {
    const retryAfter = Math.max(
      1,
      Math.ceil((rlResult.reset - Date.now()) / 1_000),
    );
    return json({ error: "Demasiados intentos. Espera unos minutos." }, 429, {
      "Retry-After": String(retryAfter),
    });
  }

  const { createClient } = await import("@supabase/supabase-js");
  const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const cookieStore = await cookies();
  const supabase = createSupabaseServerClient(
    cookieStore,
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );

  let targetUserId: string;
  let createdBrandNewAuthUser = false;

  const { data: createdAuth, error: createError } =
    await admin.auth.admin.createUser({
      email: claims.email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
      },
    });

  if (!createError) {
    targetUserId = createdAuth.user.id;
    createdBrandNewAuthUser = true;
  } else if (createError.message.toLowerCase().includes("already")) {
    // User already has a Cendaro account: verify their existing password before joining.
    // Never read the return value of `signInWithPassword` — CodeQL classifies any
    // `*Password()` call return value as `SensitiveCall` (password taint).
    const { error: signInErr } = await supabase.auth.signInWithPassword({
      email: claims.email,
      password,
    });

    if (signInErr) {
      return json(
        {
          error:
            "Ya existe una cuenta con este correo. Ingresa tu contraseña actual de Cendaro para aceptar la invitación.",
        },
        401,
      );
    }

    const { data: verifiedAuth, error: verifiedAuthErr } =
      await supabase.auth.getUser();
    if (verifiedAuthErr || !isValidUuid(verifiedAuth.user.id)) {
      return json(
        {
          error: "No pudimos verificar tu sesión actual. Intenta nuevamente.",
        },
        401,
      );
    }
    targetUserId = verifiedAuth.user.id;
  } else {
    logger.error("[accept-invite-link] auth creation failed", {
      workspaceId: claims.wsId,
      reason: createError.message,
    });
    return json(
      { error: "No pudimos activar tu cuenta en este momento." },
      400,
    );
  }

  try {
    const redeemed = await acceptSignedWorkspaceInviteInDb(getDb(), {
      userId: targetUserId,
      email: claims.email,
      fullName,
      phone,
      claims,
    });

    if (createdBrandNewAuthUser) {
      await supabase.auth.signInWithPassword({
        email: claims.email,
        password,
      });
    }

    const response = json(
      {
        status: "authenticated",
        redirectTo: "/dashboard",
        workspaceId: redeemed.workspaceId,
      },
      200,
    );

    response.cookies.set(WORKSPACE_COOKIE, redeemed.workspaceId, {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "lax",
      secure: env.NODE_ENV === "production",
      httpOnly: false,
    });

    return response;
  } catch (error) {
    // Roll back brand-new auth user if seat quota or workspace check rejected redemption
    if (createdBrandNewAuthUser) {
      await admin.from("user_profile").delete().eq("id", targetUserId);
      await admin.auth.admin.deleteUser(targetUserId);
    }

    const msg =
      error instanceof Error
        ? error.message
        : "No se pudo completar la incorporación al workspace";
    logger.warn("[accept-invite-link] redemption rejected", {
      workspaceId: claims.wsId,
      reason: msg,
    });
    return json({ error: msg }, 409);
  }
}
