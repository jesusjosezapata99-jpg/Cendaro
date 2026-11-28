/**
 * POST /api/public/leads
 *
 * Public B2B commercial inquiry & Pro / Enterprise plan lead capture endpoint:
 *  - Persists every qualified inquiry into `public.commercial_lead` in Supabase
 *    so the founder can review all prospects directly in Supabase Studio.
 *  - Queues outbound notifications in `public.email_outbox` (`queued_no_provider`
 *    when corporate email is not configured yet, or sends live via Resend REST
 *    the moment `RESEND_API_KEY` + `EMAIL_FROM` are set).
 *  - Hardened with `isTrustedOrigin`, 12 KB body cap, honeypot (`websiteUrl`),
 *    minimum human fill-time check, optional Cloudflare Turnstile, and
 *    Postgres-backed sliding-window IP rate limiting.
 */
import crypto from "node:crypto";
import { NextResponse } from "next/server";

import { logger, recordCommercialLead } from "@cendaro/api";
import { getDb } from "@cendaro/db/client";
import { publicCommercialLeadSchema } from "@cendaro/validators";

import { env } from "~/env";
import { getClientIp } from "~/lib/client-ip";
import { rateLimitComposite } from "~/lib/rate-limit";
import { readBodyWithByteLimit } from "~/lib/request-body-limit";
import { isTrustedOrigin } from "~/lib/trusted-origin";
import { verifyTurnstileToken } from "~/lib/turnstile";

const MAX_BODY_BYTES = 12 * 1024;
const MIN_HUMAN_FILL_MS = 800;

const SECURITY_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
} as const;

function json(body: unknown, status: number, extra: HeadersInit = {}) {
  return NextResponse.json(body, {
    status,
    headers: { ...SECURITY_HEADERS, ...extra },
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

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return json({ error: "Formulario inválido" }, 400);
  }

  const parsed = publicCommercialLeadSchema.safeParse(rawBody);
  if (!parsed.success) {
    const msg =
      parsed.error.issues[0]?.message ?? "Revisa los campos del formulario";
    return json({ error: msg }, 400);
  }

  const data = parsed.data;

  // Anti-bot honeypot & sub-second automated POST filter
  if (data.websiteUrl && data.websiteUrl.trim().length > 0) {
    return json(
      { ok: true, leadId: "00000000-0000-4000-8000-000000000000" },
      200,
    );
  }
  if (
    typeof data.formRenderedAt === "number" &&
    data.formRenderedAt > 0 &&
    Date.now() - data.formRenderedAt < MIN_HUMAN_FILL_MS
  ) {
    return json(
      { ok: true, leadId: "00000000-0000-4000-8000-000000000000" },
      200,
    );
  }

  const ip = getClientIp(req.headers);
  const captcha = await verifyTurnstileToken(
    data.captchaToken,
    ip,
    env.TURNSTILE_SECRET_KEY,
  );
  if (!captcha.success) {
    return json(
      { error: "Verificación de seguridad fallida. Intenta nuevamente." },
      403,
    );
  }

  const emailKey = crypto
    .createHash("sha256")
    .update(`cendaro:lead-email:${data.email}`)
    .digest("hex")
    .slice(0, 24);

  const rl = await rateLimitComposite([
    { key: `leads:ip:${ip}`, window: 15 * 60_000, max: 5 },
    { key: `leads:email:${emailKey}`, window: 15 * 60_000, max: 3 },
  ]);

  if (!rl.success) {
    const retryAfter = Math.max(1, Math.ceil((rl.reset - Date.now()) / 1_000));
    return json(
      {
        error:
          "Ya recibimos varias solicitudes recientes. Intenta de nuevo en unos minutos.",
      },
      429,
      { "Retry-After": String(retryAfter) },
    );
  }

  try {
    const result = await recordCommercialLead(getDb(), {
      intent: data.intent,
      fullName: data.fullName,
      email: data.email,
      phone: data.phone,
      companyName: data.companyName,
      rif: data.rif,
      teamSize: data.teamSize,
      approxSkus: data.approxSkus,
      currentTools: data.currentTools,
      message: data.message,
      sourcePath: data.sourcePath,
      sourceContext: data.sourceContext,
      utmSource: data.utmSource,
      utmMedium: data.utmMedium,
      utmCampaign: data.utmCampaign,
      clientIp: ip,
      emailConfig: {
        resendApiKey: env.RESEND_API_KEY,
        emailFrom: env.EMAIL_FROM,
        salesInboxEmail: env.SALES_INBOX_EMAIL ?? env.NEXT_PUBLIC_CONTACT_EMAIL,
      },
    });

    return json(
      {
        ok: true,
        leadId: result.leadId,
      },
      200,
    );
  } catch (error) {
    logger.error("[api/public/leads] failed to store commercial lead", {
      reason: error instanceof Error ? error.message : String(error),
    });
    return json(
      {
        error:
          "No pudimos registrar tu solicitud en este momento. Intenta nuevamente en unos segundos.",
      },
      500,
    );
  }
}
