/**
 * POST /api/auth/reset-password
 *
 * Updates the authenticated user's password after following a recovery link
 * verified by `/api/auth/callback?type=recovery`.
 */
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

import { logger } from "@cendaro/api";
import { createSupabaseServerClient } from "@cendaro/auth/server";
import { resetPasswordSchema } from "@cendaro/validators";

import { env } from "~/env";
import { getClientIp } from "~/lib/client-ip";
import { rateLimit } from "~/lib/rate-limit";
import { readBodyWithByteLimit } from "~/lib/request-body-limit";
import { isTrustedOrigin } from "~/lib/trusted-origin";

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

  const ip = getClientIp(request.headers);
  const rl = await rateLimit(`reset-password:ip:${ip}`, {
    window: 15 * 60_000,
    max: 8,
  });
  if (!rl.success) {
    const retryAfter = Math.max(1, Math.ceil((rl.reset - Date.now()) / 1_000));
    return json(
      { error: "Demasiados intentos. Intenta de nuevo en unos minutos." },
      429,
      { "Retry-After": String(retryAfter) },
    );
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

  const parsed = resetPasswordSchema.safeParse(
    await req.json().catch(() => ({})),
  );
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message ?? "Contraseña inválida";
    return json({ error: msg }, 400);
  }

  const cookieStore = await cookies();
  const supabase = createSupabaseServerClient(
    cookieStore,
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return json(
      {
        error:
          "Tu enlace de recuperación expiró o ya fue utilizado. Solicita uno nuevo.",
      },
      401,
    );
  }

  const { error: updateError } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });

  if (updateError) {
    logger.warn("[auth/reset-password] updateUser failed", {
      userId: user.id,
      reason: updateError.message,
    });
    return json(
      {
        error:
          "No se pudo actualizar la contraseña. Elige una contraseña diferente e intenta de nuevo.",
      },
      400,
    );
  }

  return json({ ok: true, redirectTo: "/dashboard" }, 200);
}
