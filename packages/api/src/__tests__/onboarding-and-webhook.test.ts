import crypto from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  publicCommercialLeadSchema,
  registerAccountSchema,
  unifiedLoginSchema,
} from "@cendaro/validators";

import {
  buildLeadOwnerNotificationEmail,
  buildSupabaseAuthEmail,
  dispatchTransactionalEmail,
} from "../services/email/mailer";
import { verifyStandardWebhookSignature } from "../services/email/standard-webhook";
import { buildWorkspaceSlugBase } from "../services/onboarding";

function signWebhookPayload(params: {
  rawBody: string;
  webhookId: string;
  timestamp: number;
  base64Secret: string;
}): string {
  const key = Buffer.from(params.base64Secret, "base64");
  const sig = crypto
    .createHmac("sha256", key)
    .update(`${params.webhookId}.${String(params.timestamp)}.${params.rawBody}`)
    .digest("base64");
  return `v1,${sig}`;
}

describe("Standard Webhooks HMAC-SHA256 verifier (Supabase Auth Hook)", () => {
  const rawSecret = Buffer.from("0123456789abcdef0123456789abcdef").toString(
    "base64",
  );
  const whsec = `v1,whsec_${rawSecret}`;
  const now = 1_764_300_000;
  const body = JSON.stringify({
    user: { email: "admin@distribuidora.com" },
    email_data: { token_hash: "th_abc123", email_action_type: "signup" },
  });

  it("accepts a valid v1,whsec_ signature within the 300s replay window", () => {
    const signature = signWebhookPayload({
      rawBody: body,
      webhookId: "msg_001",
      timestamp: now - 15,
      base64Secret: rawSecret,
    });

    const result = verifyStandardWebhookSignature({
      rawBody: body,
      headers: {
        webhookId: "msg_001",
        webhookTimestamp: String(now - 15),
        webhookSignature: `v1,invalid_old_key_sig ${signature}`,
      },
      secret: whsec,
      nowEpochSeconds: now,
    });

    expect(result).toEqual({
      ok: true,
      webhookId: "msg_001",
      timestampSeconds: now - 15,
    });
  });

  it("rejects tampered body bytes and expired timestamps", () => {
    const signature = signWebhookPayload({
      rawBody: body,
      webhookId: "msg_002",
      timestamp: now,
      base64Secret: rawSecret,
    });

    const tampered = verifyStandardWebhookSignature({
      rawBody: `${body} `,
      headers: {
        webhookId: "msg_002",
        webhookTimestamp: String(now),
        webhookSignature: signature,
      },
      secret: whsec,
      nowEpochSeconds: now,
    });
    expect(tampered.ok).toBe(false);

    const expired = verifyStandardWebhookSignature({
      rawBody: body,
      headers: {
        webhookId: "msg_002",
        webhookTimestamp: String(now),
        webhookSignature: signature,
      },
      secret: whsec,
      nowEpochSeconds: now + 301,
    });
    expect(expired.ok).toBe(false);
  });
});

describe("Zero-dependency transactional mailer & outbox", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("operates in queued_no_provider mode without failing when RESEND_API_KEY is unset", async () => {
    const res = await dispatchTransactionalEmail(
      null,
      {
        category: "lead_owner_alert",
        to: "ventas@cendaro.local",
        subject: "Lead Test",
        html: "<p>Hola</p>",
        text: "Hola",
        idempotencyKey: "lead-owner-alert/test-1",
      },
      { resendApiKey: "", emailFrom: "" },
    );

    expect(res).toEqual({ ok: true, status: "queued_no_provider" });
  });

  it("fails closed when requireLiveProvider is true (Supabase Send Email Hook) and provider is unset", async () => {
    const res = await dispatchTransactionalEmail(
      null,
      {
        category: "auth_signup",
        to: "cliente@empresa.com",
        subject: "Confirma tu correo",
        html: "<p>Confirma</p>",
        text: "Confirma",
        idempotencyKey: "auth-hook/msg_99",
        requireLiveProvider: true,
      },
      { resendApiKey: "", emailFrom: "" },
    );

    expect(res.ok).toBe(false);
    expect(res.status).toBe("failed");
  });

  it("sends via Resend REST API with Idempotency-Key header when configured and escapes HTML", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ id: "re_msg_777" }), { status: 200 }),
      );

    const mail = buildLeadOwnerNotificationEmail({
      id: "00000000-0000-4000-8000-000000000099",
      intent: "plan_pro",
      fullName: 'Juan <script>alert("xss")</script>',
      companyName: "Inversiones & Repuestos C.A.",
      email: "juan@repuestos.com",
      message: "Importamos <b>contenedores</b>",
    });

    expect(mail.html).not.toContain("<script>");
    expect(mail.html).toContain("&lt;script&gt;");

    const res = await dispatchTransactionalEmail(
      null,
      {
        category: "lead_owner_alert",
        to: "owner@cendaro.io",
        replyTo: "juan@repuestos.com",
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        idempotencyKey: "lead-owner-alert/00000000-0000-4000-8000-000000000099",
      },
      {
        resendApiKey: "re_live_test_key",
        emailFrom: "Cendaro <notificaciones@cendaro.io>",
      },
    );

    expect(res).toEqual({
      ok: true,
      status: "sent",
      providerMessageId: "re_msg_777",
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [, init] = fetchMock.mock.calls[0] ?? [];
    expect((init?.headers as Record<string, string>)["Idempotency-Key"]).toBe(
      "lead-owner-alert/00000000-0000-4000-8000-000000000099",
    );
  });

  it("builds recovery and signup auth email templates with safe URLs", () => {
    const recovery = buildSupabaseAuthEmail({
      actionType: "recovery",
      confirmUrl:
        "https://cendaro.io/api/auth/callback?token_hash=abc&type=recovery",
      recipientEmail: "gerencia@empresa.com",
    });
    expect(recovery.category).toBe("auth_recovery");
    expect(recovery.html).toContain("token_hash=abc&amp;type=recovery");
  });
});

describe("Onboarding & Commercial Lead Zod v4 validators", () => {
  it("normalizes Venezuelan RIF and strips invisible control characters in registration & leads", () => {
    const reg = registerAccountSchema.parse({
      fullName: "  María\u0007 Gómez  ",
      companyName: "Distribuidora Oriente C.A.",
      email: "MARIA@ORIENTE.COM",
      password: "super-secure-password",
      rif: "j401234569",
    });
    expect(reg.fullName).toBe("María Gómez");
    expect(reg.email).toBe("maria@oriente.com");
    expect(reg.rif).toBe("J-40123456-9");

    const lead = publicCommercialLeadSchema.parse({
      intent: "plan_pro",
      fullName: "Pedro Pérez",
      email: "pedro@empresa.ve",
      companyName: "Importadora Central",
      teamSize: "6-15",
      approxSkus: "2000-10000",
    });
    expect(lead.intent).toBe("plan_pro");
    expect(buildWorkspaceSlugBase("Importadora Central C.A.")).toBe(
      "importadora-central-c-a",
    );

    // Linear O(n) ReDoS regression guard against pathological hyphen runs
    const adversarial = `${"-".repeat(50_000)}a`;
    const t0 = performance.now();
    expect(buildWorkspaceSlugBase(adversarial)).toBe("empresa");
    expect(performance.now() - t0).toBeLessThan(50);
    expect(buildWorkspaceSlugBase(`---Distribuidora---Norte---`)).toBe(
      "distribuidora-norte",
    );
  });

  it("accepts both email identifier and legacy username in unifiedLoginSchema", () => {
    expect(
      unifiedLoginSchema.safeParse({
        identifier: "ventas@empresa.com",
        password: "secretPassword",
      }).success,
    ).toBe(true);

    expect(
      unifiedLoginSchema.safeParse({
        username: "ventas_admin",
        password: "secretPassword",
      }).success,
    ).toBe(true);
  });
});
