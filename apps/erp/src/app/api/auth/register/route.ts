/**
 * POST /api/auth/register
 *
 * Self-serve Starter registration endpoint with multi-layer defense:
 *  - Trusted Origin check + 8 KB streaming body cap
 *  - Honeypot (`websiteUrl`) silent drop against automated bots
 *  - Optional Cloudflare Turnstile verification (`TURNSTILE_SECRET_KEY`)
 *  - Composite sliding-window rate limit (IP + SHA-256 email hash)
 *  - Never puts `role` or `plan` into `user_metadata` (every self-serve tenant
 *    is strictly provisioned on `plan: "starter"` by server code)
 *  - Seamless dual-mode support:
 *      • Auto-confirm / instant session: runs `provisionInitialStarterWorkspace`
 *        atomically and sets `cendaro-workspace-id` cookie right away.
 *      • Email confirmation required: stores pending company metadata in
 *        `user_profile.ui_preferences.pendingOnboarding` so `/api/auth/callback`
 *        provisions the workspace automatically as soon as the link is clicked.
 */
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import {
  logger,
  provisionInitialStarterWorkspace,
  savePendingOnboardingMetadata,
} from "@cendaro/api";
import { createSupabaseServerClient } from "@cendaro/auth/server";
import { getDb } from "@cendaro/db/client";
import { registerAccountSchema } from "@cendaro/validators";

import { env } from "~/env";
import { getClientIp } from "~/lib/client-ip";
import { rateLimitComposite } from "~/lib/rate-limit";
import { readBodyWithByteLimit } from "~/lib/request-body-limit";
import { resolveSiteUrl } from "~/lib/site";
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

function hashEmailKey(email: string): string {
  return crypto
    .createHash("sha256")
    .update(`cendaro:reg:${email}`)
    .digest("hex")
    .slice(0, 24);
}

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
    return json({ error: "Datos de registro inválidos" }, 400);
  }

  const parsed = registerAccountSchema.safeParse(rawBody);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message ?? "Datos inválidos";
    return json({ error: firstIssue }, 400);
  }

  const {
    fullName,
    companyName,
    email,
    password,
    rif,
    phone,
    captchaToken,
    websiteUrl,
  } = parsed.data;

  // Honeypot trap: bots filling hidden `websiteUrl` receive an innocuous confirmation
  if (websiteUrl && websiteUrl.trim().length > 0) {
    return json({ status: "verification_required" }, 200);
  }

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

  const rlResult = await rateLimitComposite([
    { key: `register:ip:${ip}`, window: 15 * 60_000, max: 5 },
    {
      key: `register:email:${hashEmailKey(email)}`,
      window: 15 * 60_000,
      max: 3,
    },
  ]);

  if (!rlResult.success) {
    const retryAfter = Math.max(
      1,
      Math.ceil((rlResult.reset - Date.now()) / 1_000),
    );
    return json(
      {
        error:
          "Demasiados intentos de registro. Intenta de nuevo en unos minutos.",
        retryAfter,
      },
      429,
      { "Retry-After": String(retryAfter) },
    );
  }

  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return json({ error: "Configuración del servidor incompleta" }, 500);
  }

  const siteOrigin = resolveSiteUrl(env.NEXT_PUBLIC_SITE_URL).origin;
  const callbackUrl = `${siteOrigin}/api/auth/callback?next=/dashboard`;

  const cookieStore = await cookies();
  const supabase = createSupabaseServerClient(
    cookieStore,
    supabaseUrl,
    supabaseAnonKey,
  );

  const { data: signUpData, error: signUpError } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: callbackUrl,
      data: {
        full_name: fullName,
      },
    },
  });

  if (signUpError) {
    const lower = signUpError.message.toLowerCase();
    if (
      lower.includes("already registered") ||
      lower.includes("already been registered")
    ) {
      // Uniform verification message prevents account enumeration
      return json({ status: "verification_required" }, 200);
    }
    logger.warn("[auth/register] signUp failed", {
      reason: signUpError.message,
    });
    return json(
      {
        error:
          "No pudimos completar el registro con estos datos. Verifica tu correo y contraseña.",
      },
      400,
    );
  }

  // Supabase obfuscated duplicate user check (`identities` empty array when email confirm is ON)
  if (
    signUpData.user &&
    Array.isArray(signUpData.user.identities) &&
    signUpData.user.identities.length === 0
  ) {
    return json({ status: "verification_required" }, 200);
  }

  const user = signUpData.user;
  if (!user) {
    return json({ status: "verification_required" }, 200);
  }

  const db = getDb();

  // Mode A: Session granted immediately (Supabase email confirmation OFF)
  if (signUpData.session) {
    try {
      const provisioned = await provisionInitialStarterWorkspace(db, {
        userId: user.id,
        email,
        fullName,
        companyName,
        rif,
        phone,
      });

      const response = json(
        {
          status: "authenticated",
          redirectTo: "/dashboard",
          workspaceId: provisioned.workspaceId,
        },
        200,
      );

      response.cookies.set(WORKSPACE_COOKIE, provisioned.workspaceId, {
        path: "/",
        maxAge: 60 * 60 * 24 * 365,
        sameSite: "lax",
        secure: env.NODE_ENV === "production",
        httpOnly: false,
      });

      return response;
    } catch (error) {
      logger.error("[auth/register] immediate workspace provisioning failed", {
        userId: user.id,
        reason: error instanceof Error ? error.message : String(error),
      });
      // Even if provisioning hit a transient error, `/onboarding` self-heals on redirect!
      return json({ status: "authenticated", redirectTo: "/onboarding" }, 200);
    }
  }

  // Mode B: Email confirmation required — store pending onboarding metadata in UserProfile
  try {
    await savePendingOnboardingMetadata(db, {
      userId: user.id,
      fullName,
      companyName,
      rif,
      phone,
    });
  } catch (error) {
    logger.warn(
      "[auth/register] failed to persist pendingOnboarding metadata",
      {
        userId: user.id,
        reason: error instanceof Error ? error.message : String(error),
      },
    );
  }

  return json({ status: "verification_required" }, 200);
}
