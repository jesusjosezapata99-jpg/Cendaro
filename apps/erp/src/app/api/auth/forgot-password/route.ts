/**
 * POST /api/auth/forgot-password
 *
 * Initiates Supabase password recovery with anti-enumeration guarantees:
 *  - Uniform 200 response whether or not the email exists
 *  - Composite rate limiting (IP + hashed email)
 *  - Optional Cloudflare Turnstile + honeypot verification
 */
import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { logger } from "@cendaro/api";
import { createSupabaseServerClient } from "@cendaro/auth/server";
import { forgotPasswordSchema } from "@cendaro/validators";

import { env } from "~/env";
import { getClientIp } from "~/lib/client-ip";
import { rateLimitComposite } from "~/lib/rate-limit";
import { readBodyWithByteLimit } from "~/lib/request-body-limit";
import { resolveSiteUrl } from "~/lib/site";
import { isTrustedOrigin } from "~/lib/trusted-origin";
import { verifyTurnstileToken } from "~/lib/turnstile";

const MAX_BODY_BYTES = 4 * 1024;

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

export async function POST(request: Request) {
  if (
    !(request.headers.get("content-type") ?? "").includes("application/json")
  ) {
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

  const parsed = forgotPasswordSchema.safeParse(
    await req.json().catch(() => ({})),
  );
  if (!parsed.success) {
    return json({ error: "Ingresa un correo electrónico válido" }, 400);
  }

  const { email, captchaToken, websiteUrl } = parsed.data;
  if (websiteUrl && websiteUrl.trim().length > 0) {
    return json({ ok: true }, 200);
  }

  const ip = getClientIp(req.headers);
  const captcha = await verifyTurnstileToken(
    captchaToken,
    ip,
    env.TURNSTILE_SECRET_KEY,
  );
  if (!captcha.success) {
    return json(
      { error: "Verificación de seguridad fallida. Intenta nuevamente." },
      403,
    );
  }

  const emailHash = crypto
    .createHash("sha256")
    .update(`cendaro:recover:${email}`)
    .digest("hex")
    .slice(0, 24);

  const rl = await rateLimitComposite([
    { key: `recover:ip:${ip}`, window: 15 * 60_000, max: 5 },
    { key: `recover:email:${emailHash}`, window: 15 * 60_000, max: 3 },
  ]);
  if (!rl.success) {
    const retryAfter = Math.max(1, Math.ceil((rl.reset - Date.now()) / 1_000));
    return json(
      { error: "Demasiados intentos. Intenta de nuevo en unos minutos." },
      429,
      { "Retry-After": String(retryAfter) },
    );
  }

  const siteOrigin = resolveSiteUrl(env.NEXT_PUBLIC_SITE_URL).origin;
  const cookieStore = await cookies();
  const supabase = createSupabaseServerClient(
    cookieStore,
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${siteOrigin}/api/auth/callback?type=recovery&next=/reset-password`,
  });

  if (error) {
    logger.warn("[auth/forgot-password] resetPasswordForEmail warning", {
      reason: error.message,
    });
  }

  // Uniform success prevents user enumeration
  return json({ ok: true }, 200);
}
