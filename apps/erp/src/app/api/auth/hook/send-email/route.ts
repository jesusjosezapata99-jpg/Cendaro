/**
 * POST /api/auth/hook/send-email
 *
 * Official Supabase Auth "Send Email" Hook (Standard Webhooks HMAC-SHA256).
 *
 * Security invariants:
 *  - Fails closed (`503` / `401`) if `SUPABASE_AUTH_HOOK_SECRET` is unset or
 *    signature / ±300s timestamp verification fails on the exact raw body.
 *  - Constructs PKCE / `token_hash` confirmation links anchored strictly to
 *    `resolveSiteUrl(env.NEXT_PUBLIC_SITE_URL)` (never trusting an external
 *    origin in `redirect_to`).
 *  - Dispatches branded 0-radius Spanish emails via Resend REST API with
 *    `Idempotency-Key: auth-hook/<webhook-id>`, never storing OTP tokens in DB.
 */
import { NextResponse } from "next/server";
import { z } from "zod/v4";

import {
  buildSupabaseAuthEmail,
  dispatchTransactionalEmail,
  logger,
  verifyStandardWebhookSignature,
} from "@cendaro/api";
import { getDb } from "@cendaro/db/client";

import { env } from "~/env";
import { sanitizeRedirectPath } from "~/lib/redirect-allowlist";
import { readBodyWithByteLimit } from "~/lib/request-body-limit";
import { resolveSiteUrl } from "~/lib/site";

const MAX_HOOK_BYTES = 32 * 1024;

const sendEmailHookPayloadSchema = z.object({
  user: z.object({
    id: z.string().optional(),
    email: z.string().email(),
  }),
  email_data: z.object({
    token: z.string().optional(),
    token_hash: z.string().min(1),
    redirect_to: z.string().optional(),
    email_action_type: z.string().min(1),
    token_new: z.string().optional(),
    token_hash_new: z.string().optional(),
  }),
});

export async function POST(request: Request) {
  const hookSecret = env.SUPABASE_AUTH_HOOK_SECRET;
  if (!hookSecret) {
    return NextResponse.json(
      { error: "Supabase Auth Hook secret is not configured" },
      { status: 503 },
    );
  }

  let req: Request = request;
  const rawContentLength = req.headers.get("content-length");
  if (rawContentLength && parseInt(rawContentLength, 10) > MAX_HOOK_BYTES) {
    return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  }
  if (!rawContentLength) {
    const limited = await readBodyWithByteLimit(req, MAX_HOOK_BYTES);
    if (!limited.ok) {
      return NextResponse.json({ error: "Payload too large" }, { status: 413 });
    }
    req = limited.request;
  }

  const rawBody = await req.text();

  const verification = verifyStandardWebhookSignature({
    rawBody,
    headers: {
      webhookId: req.headers.get("webhook-id"),
      webhookTimestamp: req.headers.get("webhook-timestamp"),
      webhookSignature: req.headers.get("webhook-signature"),
    },
    secret: hookSecret,
  });

  if (!verification.ok) {
    logger.warn("[auth/hook/send-email] rejected webhook signature", {
      reason: verification.reason,
    });
    return NextResponse.json(
      { error: "Unauthorized signature" },
      { status: 401 },
    );
  }

  let jsonBody: unknown;
  try {
    jsonBody = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Malformed JSON" }, { status: 400 });
  }

  const parsed = sendEmailHookPayloadSchema.safeParse(jsonBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid hook payload" },
      { status: 400 },
    );
  }

  const { user, email_data: emailData } = parsed.data;
  const siteOrigin = resolveSiteUrl(env.NEXT_PUBLIC_SITE_URL).origin;

  let safeNext = "/dashboard";
  if (emailData.email_action_type === "recovery") {
    safeNext = "/reset-password";
  } else if (emailData.redirect_to) {
    try {
      const parsedRedirect = new URL(emailData.redirect_to, siteOrigin);
      const nextParam = parsedRedirect.searchParams.get("next");
      if (nextParam) {
        safeNext = sanitizeRedirectPath(nextParam, "/dashboard");
      }
    } catch {
      safeNext = "/dashboard";
    }
  }

  const confirmUrl = new URL("/api/auth/callback", siteOrigin);
  confirmUrl.searchParams.set("token_hash", emailData.token_hash);
  confirmUrl.searchParams.set("type", emailData.email_action_type);
  confirmUrl.searchParams.set("next", safeNext);

  const template = buildSupabaseAuthEmail({
    actionType: emailData.email_action_type,
    confirmUrl: confirmUrl.toString(),
    recipientEmail: user.email,
  });

  const dispatchResult = await dispatchTransactionalEmail(
    getDb(),
    {
      category: template.category,
      to: user.email,
      subject: template.subject,
      html: template.html,
      text: template.text,
      idempotencyKey: `auth-hook/${verification.webhookId}`,
      payloadMeta: {
        actionType: emailData.email_action_type,
        userId: user.id ?? null,
      },
      requireLiveProvider: true,
    },
    {
      resendApiKey: env.RESEND_API_KEY,
      emailFrom: env.EMAIL_FROM,
    },
  );

  if (!dispatchResult.ok) {
    return NextResponse.json(
      {
        error: {
          http_code: 500,
          message: dispatchResult.error ?? "Email delivery failed",
        },
      },
      { status: 500 },
    );
  }

  return NextResponse.json({}, { status: 200 });
}
