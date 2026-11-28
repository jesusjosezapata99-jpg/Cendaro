/**
 * Cendaro — Standard Webhooks (`v1,whsec_...`) HMAC-SHA256 Verifier
 *
 * Verifies Supabase Auth Hooks (`POST /api/auth/hook/send-email`) using Node's
 * built-in `node:crypto` with zero external runtime dependencies:
 *  - Strips `v1,whsec_` (or `whsec_`) prefix and base64-decodes raw secret bytes
 *  - Enforces ±300s timestamp tolerance window against replay attacks
 *  - Computes HMAC-SHA256 over `${webhookId}.${webhookTimestamp}.${rawBody}`
 *  - Compares space-delimited `v1,<base64sig>` signatures in constant time
 */
import crypto from "node:crypto";

export const WEBHOOK_TOLERANCE_SECONDS = 300;

export interface StandardWebhookHeaders {
  webhookId: string | null;
  webhookTimestamp: string | null;
  webhookSignature: string | null;
}

export type WebhookVerificationResult =
  | { ok: true; webhookId: string; timestampSeconds: number }
  | { ok: false; reason: string };

function decodeStandardWebhookSecret(secret: string): Buffer | null {
  const trimmed = secret.trim();
  const base64Part = trimmed.startsWith("v1,whsec_")
    ? trimmed.slice("v1,whsec_".length)
    : trimmed.startsWith("whsec_")
      ? trimmed.slice("whsec_".length)
      : trimmed;

  if (!base64Part || !/^[A-Za-z0-9+/=]+$/.test(base64Part)) {
    return null;
  }
  const decoded = Buffer.from(base64Part, "base64");
  return decoded.length > 0 ? decoded : null;
}

export function verifyStandardWebhookSignature(params: {
  rawBody: string;
  headers: StandardWebhookHeaders;
  secret: string;
  nowEpochSeconds?: number;
  toleranceSeconds?: number;
}): WebhookVerificationResult {
  const { webhookId, webhookTimestamp, webhookSignature } = params.headers;
  if (!webhookId || !webhookTimestamp || !webhookSignature) {
    return { ok: false, reason: "Missing Standard Webhooks headers" };
  }

  if (!/^\d+$/.test(webhookTimestamp)) {
    return { ok: false, reason: "Invalid webhook-timestamp header" };
  }

  const timestampSeconds = Number(webhookTimestamp);
  const nowSeconds = params.nowEpochSeconds ?? Math.floor(Date.now() / 1_000);
  const tolerance = params.toleranceSeconds ?? WEBHOOK_TOLERANCE_SECONDS;

  if (Math.abs(nowSeconds - timestampSeconds) > tolerance) {
    return { ok: false, reason: "Webhook timestamp outside tolerance window" };
  }

  const secretKey = decodeStandardWebhookSecret(params.secret);
  if (!secretKey) {
    return { ok: false, reason: "Malformed webhook secret" };
  }

  const signedContent = `${webhookId}.${webhookTimestamp}.${params.rawBody}`;
  const expectedBase64 = crypto
    .createHmac("sha256", secretKey)
    .update(signedContent, "utf8")
    .digest("base64");
  const expectedBuffer = Buffer.from(expectedBase64, "utf8");

  const signaturePairs = webhookSignature.trim().split(/\s+/);
  for (const pair of signaturePairs) {
    const commaIdx = pair.indexOf(",");
    if (commaIdx <= 0) continue;
    const version = pair.slice(0, commaIdx);
    const sigValue = pair.slice(commaIdx + 1);
    if (version !== "v1" || !sigValue) continue;

    const providedBuffer = Buffer.from(sigValue, "utf8");
    if (
      providedBuffer.length === expectedBuffer.length &&
      crypto.timingSafeEqual(providedBuffer, expectedBuffer)
    ) {
      return { ok: true, webhookId, timestampSeconds };
    }
  }

  return { ok: false, reason: "No matching v1 webhook signature" };
}
