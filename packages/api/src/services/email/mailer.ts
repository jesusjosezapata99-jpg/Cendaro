/**
 * Cendaro — Zero-Dependency Transactional Email Dispatcher & Outbox
 *
 * Works in two transparent modes:
 *  1. `queued_no_provider` (default today when `RESEND_API_KEY` or `EMAIL_FROM`
 *     is unset): records the outbound intent in `public.email_outbox` without
 *     throwing or blocking registration / commercial lead capture.
 *  2. Live Resend REST mode (automatically active as soon as `RESEND_API_KEY`
 *     and `EMAIL_FROM` are set in Vercel): sends via `POST https://api.resend.com/emails`
 *     with `Idempotency-Key` and stores `provider_message_id` in `email_outbox`.
 *
 * Security invariant: Auth OTP URLs / tokens are NEVER persisted in
 * `email_outbox.payload_meta` — only non-secret operational metadata is logged.
 */
import { eq } from "drizzle-orm";

import type { getDb } from "@cendaro/db/client";
import { EmailOutbox } from "@cendaro/db/schema";

import { logger } from "../../logger";

type Db = ReturnType<typeof getDb>;

export type EmailDeliveryMode = "queued_no_provider" | "sent" | "failed";

export interface EmailProviderConfig {
  resendApiKey?: string;
  emailFrom?: string;
  salesInboxEmail?: string;
}

export interface DispatchEmailParams {
  category:
    | "lead_owner_alert"
    | "lead_prospect_ack"
    | "auth_signup"
    | "auth_recovery"
    | "auth_magiclink"
    | "auth_invite"
    | "auth_email_change"
    | "welcome_starter";
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  idempotencyKey: string;
  /** Non-secret metadata only (never include auth tokens or URLs with tokens). */
  payloadMeta?: Record<string, unknown>;
  /** When true, requires live provider delivery (used by Supabase Send Email Hook). */
  requireLiveProvider?: boolean;
}

export interface DispatchEmailResult {
  ok: boolean;
  status: EmailDeliveryMode;
  providerMessageId?: string;
  error?: string;
}

const RESEND_ENDPOINT = "https://api.resend.com/emails";
const RESEND_TIMEOUT_MS = 6_000;

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function resolveEmailProviderConfig(
  override?: EmailProviderConfig,
): Required<
  Pick<EmailProviderConfig, "resendApiKey" | "emailFrom" | "salesInboxEmail">
> {
  return {
    resendApiKey: (
      override?.resendApiKey ??
      process.env.RESEND_API_KEY ??
      ""
    ).trim(),
    emailFrom: (override?.emailFrom ?? process.env.EMAIL_FROM ?? "").trim(),
    salesInboxEmail: (
      override?.salesInboxEmail ??
      process.env.SALES_INBOX_EMAIL ??
      process.env.NEXT_PUBLIC_CONTACT_EMAIL ??
      ""
    ).trim(),
  };
}

export function isTransactionalEmailConfigured(
  override?: EmailProviderConfig,
): boolean {
  const cfg = resolveEmailProviderConfig(override);
  return cfg.resendApiKey.length > 0 && cfg.emailFrom.length > 0;
}

async function safeUpsertOutbox(
  db: Db | null | undefined,
  row: {
    category: string;
    recipientEmail: string;
    subject: string;
    idempotencyKey: string;
    status: EmailDeliveryMode;
    providerMessageId?: string | null;
    lastError?: string | null;
    payloadMeta?: Record<string, unknown>;
    sentAt?: Date | null;
  },
): Promise<void> {
  if (!db) return;
  try {
    await db
      .insert(EmailOutbox)
      .values({
        category: row.category.slice(0, 64),
        recipientEmail: row.recipientEmail.slice(0, 256),
        subject: row.subject.slice(0, 256),
        idempotencyKey: row.idempotencyKey.slice(0, 256),
        status: row.status,
        providerMessageId: row.providerMessageId ?? null,
        lastError: row.lastError ?? null,
        payloadMeta: row.payloadMeta ?? {},
        sentAt: row.sentAt ?? null,
      })
      .onConflictDoUpdate({
        target: EmailOutbox.idempotencyKey,
        set: {
          status: row.status,
          providerMessageId: row.providerMessageId ?? null,
          lastError: row.lastError ?? null,
          sentAt: row.sentAt ?? null,
        },
      });
  } catch (error) {
    logger.warn("[email/outbox] failed to persist outbox telemetry", {
      category: row.category,
      idempotencyKey: row.idempotencyKey,
      reason: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function dispatchTransactionalEmail(
  db: Db | null | undefined,
  params: DispatchEmailParams,
  configOverride?: EmailProviderConfig,
): Promise<DispatchEmailResult> {
  const cfg = resolveEmailProviderConfig(configOverride);

  // Fast idempotency short-circuit if already marked `sent` in outbox
  if (db) {
    try {
      const [existing] = await db
        .select({
          status: EmailOutbox.status,
          providerMessageId: EmailOutbox.providerMessageId,
        })
        .from(EmailOutbox)
        .where(eq(EmailOutbox.idempotencyKey, params.idempotencyKey))
        .limit(1);

      if (existing?.status === "sent") {
        return {
          ok: true,
          status: "sent",
          providerMessageId: existing.providerMessageId ?? undefined,
        };
      }
    } catch {
      // Non-fatal if outbox table is unavailable in unit-test mocks
    }
  }

  if (!cfg.resendApiKey || !cfg.emailFrom) {
    if (params.requireLiveProvider) {
      return {
        ok: false,
        status: "failed",
        error:
          "Proveedor de correo transaccional no configurado (RESEND_API_KEY / EMAIL_FROM)",
      };
    }

    await safeUpsertOutbox(db, {
      category: params.category,
      recipientEmail: params.to,
      subject: params.subject,
      idempotencyKey: params.idempotencyKey,
      status: "queued_no_provider",
      payloadMeta: params.payloadMeta,
    });

    return { ok: true, status: "queued_no_provider" };
  }

  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.resendApiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": params.idempotencyKey.slice(0, 256),
      },
      body: JSON.stringify({
        from: cfg.emailFrom,
        to: [params.to],
        ...(params.replyTo ? { reply_to: params.replyTo } : {}),
        subject: params.subject,
        html: params.html,
        text: params.text,
      }),
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
    });

    const bodyText = await response.text();
    let parsedBody: { id?: string; message?: string } = {};
    try {
      parsedBody = JSON.parse(bodyText) as { id?: string; message?: string };
    } catch {
      // keep raw fallback
    }

    if (!response.ok) {
      const errMsg =
        parsedBody.message ?? `Resend HTTP ${String(response.status)}`;
      await safeUpsertOutbox(db, {
        category: params.category,
        recipientEmail: params.to,
        subject: params.subject,
        idempotencyKey: params.idempotencyKey,
        status: "failed",
        lastError: errMsg.slice(0, 500),
        payloadMeta: params.payloadMeta,
      });
      logger.error("[email/mailer] Resend API returned error", {
        category: params.category,
        status: response.status,
        reason: errMsg,
      });
      return { ok: false, status: "failed", error: errMsg };
    }

    await safeUpsertOutbox(db, {
      category: params.category,
      recipientEmail: params.to,
      subject: params.subject,
      idempotencyKey: params.idempotencyKey,
      status: "sent",
      providerMessageId: parsedBody.id ?? null,
      payloadMeta: params.payloadMeta,
      sentAt: new Date(),
    });

    return {
      ok: true,
      status: "sent",
      providerMessageId: parsedBody.id,
    };
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    await safeUpsertOutbox(db, {
      category: params.category,
      recipientEmail: params.to,
      subject: params.subject,
      idempotencyKey: params.idempotencyKey,
      status: "failed",
      lastError: errMsg.slice(0, 500),
      payloadMeta: params.payloadMeta,
    });
    logger.error("[email/mailer] network error sending transactional email", {
      category: params.category,
      reason: errMsg,
    });
    return { ok: false, status: "failed", error: errMsg };
  }
}

// ── 0-Radius Editorial HTML / Plain-Text Email Templates ─────────────────────

function renderEditorialShell(params: {
  eyebrow: string;
  heading: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerNote: string;
}): string {
  const ctaBlock =
    params.ctaLabel && params.ctaUrl
      ? `<p style="margin:28px 0 0 0;">
           <a href="${escapeHtml(params.ctaUrl)}" style="display:inline-block;background:#111111;color:#ffffff;text-decoration:none;padding:12px 22px;font-size:14px;font-weight:500;border:1px solid #111111;">
             ${escapeHtml(params.ctaLabel)}
           </a>
         </p>`
      : "";

  return `<!DOCTYPE html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
  </head>
  <body style="margin:0;padding:32px 16px;background:#f7f7f5;color:#111111;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #d9d9d4;">
      <tr>
        <td style="padding:28px 32px;border-bottom:1px solid #e6e6e1;">
          <div style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#666660;">
            CENDARO · ${escapeHtml(params.eyebrow)}
          </div>
          <h1 style="margin:10px 0 0 0;font-size:22px;line-height:1.3;font-weight:500;color:#111111;">
            ${escapeHtml(params.heading)}
          </h1>
        </td>
      </tr>
      <tr>
        <td style="padding:28px 32px;font-size:14px;line-height:1.65;color:#222220;">
          ${params.bodyHtml}
          ${ctaBlock}
        </td>
      </tr>
      <tr>
        <td style="padding:18px 32px;border-top:1px solid #e6e6e1;font-size:12px;line-height:1.5;color:#666660;">
          ${escapeHtml(params.footerNote)}
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export function buildLeadOwnerNotificationEmail(lead: {
  id: string;
  intent: string;
  fullName: string;
  companyName: string;
  email: string;
  phone?: string | null;
  rif?: string | null;
  teamSize?: string | null;
  approxSkus?: string | null;
  currentTools?: string | null;
  sourceContext?: string | null;
  workspaceId?: string | null;
  message?: string | null;
}): { subject: string; html: string; text: string } {
  const intentLabels: Record<string, string> = {
    plan_pro: "Plan Pro",
    plan_enterprise: "Plan Empresa",
    plan_starter: "Plan Starter",
    workspace_upgrade: "Upgrade de Workspace Existente",
    diagnosis: "Diagnóstico Operativo (30 min)",
    general: "Consulta Comercial",
  };
  const label = intentLabels[lead.intent] ?? lead.intent;
  const subject = `[Lead Cendaro · ${label}] ${lead.companyName} — ${lead.fullName}`;

  const rows: (readonly [string, string])[] = [
    ["Interés", label],
    ["Empresa", lead.companyName],
    ["Contacto", lead.fullName],
    ["Correo", lead.email],
    ...(lead.phone ? ([["WhatsApp / Teléfono", lead.phone]] as const) : []),
    ...(lead.rif ? ([["RIF", lead.rif]] as const) : []),
    ...(lead.teamSize
      ? ([["Equipo", `${lead.teamSize} personas`]] as const)
      : []),
    ...(lead.approxSkus
      ? ([["Catálogo estimado", `${lead.approxSkus} SKUs`]] as const)
      : []),
    ...(lead.currentTools
      ? ([["Sistema actual", lead.currentTools]] as const)
      : []),
    ...(lead.sourceContext ? ([["Origen", lead.sourceContext]] as const) : []),
    ...(lead.workspaceId
      ? ([["Workspace ID", lead.workspaceId]] as const)
      : []),
  ];

  const tableHtml = rows
    .map(
      ([k, v]) =>
        `<tr>
          <td style="padding:6px 12px 6px 0;color:#666660;vertical-align:top;white-space:nowrap;">${escapeHtml(k)}</td>
          <td style="padding:6px 0;color:#111111;font-weight:500;">${escapeHtml(v)}</td>
        </tr>`,
    )
    .join("");

  const messageBlock = lead.message
    ? `<div style="margin-top:20px;padding:14px 16px;background:#f7f7f5;border:1px solid #e6e6e1;">
         <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.1em;color:#666660;margin-bottom:6px;">Notas del cliente</div>
         <div>${escapeHtml(lead.message)}</div>
       </div>`
    : "";

  const html = renderEditorialShell({
    eyebrow: "NUEVO PROSPECTO COMERCIAL",
    heading: `${lead.companyName} solicitó ${label}`,
    bodyHtml: `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="font-size:13px;">${tableHtml}</table>${messageBlock}`,
    footerNote: `ID de registro en Supabase (public.commercial_lead): ${lead.id}`,
  });

  const text = [
    `Nuevo prospecto en Cendaro (${label})`,
    ...rows.map(([k, v]) => `- ${k}: ${v}`),
    ...(lead.message ? ["", `Mensaje: ${lead.message}`] : []),
    "",
    `Lead ID (Supabase commercial_lead): ${lead.id}`,
  ].join("\n");

  return { subject, html, text };
}

export function buildLeadProspectAckEmail(lead: {
  fullName: string;
  companyName: string;
  intent: string;
}): { subject: string; html: string; text: string } {
  const subject = "Recibimos tu solicitud en Cendaro";
  const html = renderEditorialShell({
    eyebrow: "SOLICITUD RECIBIDA",
    heading: `Hola ${lead.fullName}, recibimos los datos de ${lead.companyName}`,
    bodyHtml: `<p style="margin:0 0 14px 0;">Revisaremos la operación de <strong>${escapeHtml(lead.companyName)}</strong> para coordinar tu diagnóstico de 30 minutos y mostrarte cómo llevar tu catálogo, stock, cobranzas y tasas en Cendaro.</p>
      <p style="margin:0;">En planes Pro y Empresa nos encargamos directamente de migrar tu catálogo y stock inicial desde tus hojas de Excel.</p>`,
    footerNote:
      "Cendaro ERP · Operación comercial en dólares y bolívares para distribuidoras y comercios.",
  });

  const text = [
    `Hola ${lead.fullName},`,
    "",
    `Recibimos la solicitud de ${lead.companyName} en Cendaro.`,
    "Nuestro equipo revisará tu caso y se pondrá en contacto contigo para coordinar el diagnóstico de 30 minutos.",
    "",
    "Cendaro ERP",
  ].join("\n");

  return { subject, html, text };
}

export type SupabaseEmailActionType = string;

export function buildSupabaseAuthEmail(params: {
  actionType: SupabaseEmailActionType;
  confirmUrl: string;
  recipientEmail: string;
}): {
  category: DispatchEmailParams["category"];
  subject: string;
  html: string;
  text: string;
} {
  switch (params.actionType) {
    case "recovery":
      return {
        category: "auth_recovery",
        subject: "Restablece tu contraseña en Cendaro",
        html: renderEditorialShell({
          eyebrow: "SEGURIDAD DE CUENTA",
          heading: "Solicitud para restablecer tu contraseña",
          bodyHtml: `<p style="margin:0;">Recibimos una solicitud para cambiar la contraseña asociada a <strong>${escapeHtml(params.recipientEmail)}</strong>. Usa el botón inferior para definir una clave nueva.</p>`,
          ctaLabel: "Restablecer contraseña",
          ctaUrl: params.confirmUrl,
          footerNote:
            "Si no solicitaste este cambio, puedes ignorar este mensaje; tu contraseña actual seguirá intacta.",
        }),
        text: `Restablece tu contraseña en Cendaro:\n\n${params.confirmUrl}\n\nSi no solicitaste este cambio, ignora este correo.`,
      };

    case "invite":
      return {
        category: "auth_invite",
        subject: "Te invitaron a colaborar en Cendaro",
        html: renderEditorialShell({
          eyebrow: "INVITACIÓN A EMPRESA",
          heading: "Tienes una invitación pendiente en Cendaro",
          bodyHtml: `<p style="margin:0;">Has sido invitado con el correo <strong>${escapeHtml(params.recipientEmail)}</strong> para acceder a un espacio de trabajo en Cendaro ERP.</p>`,
          ctaLabel: "Aceptar invitación",
          ctaUrl: params.confirmUrl,
          footerNote: "Cendaro ERP · Control operativo multi-empresa.",
        }),
        text: `Acepta tu invitación a Cendaro ERP:\n\n${params.confirmUrl}`,
      };

    case "magiclink":
      return {
        category: "auth_magiclink",
        subject: "Tu enlace de acceso a Cendaro",
        html: renderEditorialShell({
          eyebrow: "ACCESO RÁPIDO",
          heading: "Inicia sesión en Cendaro",
          bodyHtml: `<p style="margin:0;">Haz clic en el siguiente botón para entrar directamente a tu cuenta (<strong>${escapeHtml(params.recipientEmail)}</strong>).</p>`,
          ctaLabel: "Entrar a Cendaro",
          ctaUrl: params.confirmUrl,
          footerNote:
            "Este enlace es de un solo uso. Si no lo solicitaste, ignora este correo.",
        }),
        text: `Entra a Cendaro con este enlace de un solo uso:\n\n${params.confirmUrl}`,
      };

    case "email_change":
      return {
        category: "auth_email_change",
        subject: "Confirma tu nuevo correo en Cendaro",
        html: renderEditorialShell({
          eyebrow: "CAMBIO DE CORREO",
          heading: "Confirma la actualización de tu correo electrónico",
          bodyHtml: `<p style="margin:0;">Confirma el cambio de correo para tu cuenta de Cendaro haciendo clic a continuación.</p>`,
          ctaLabel: "Confirmar correo",
          ctaUrl: params.confirmUrl,
          footerNote:
            "Si no solicitaste este cambio, contacta de inmediato al administrador de tu empresa.",
        }),
        text: `Confirma tu nuevo correo en Cendaro:\n\n${params.confirmUrl}`,
      };

    case "signup":
    default:
      return {
        category: "auth_signup",
        subject: "Confirma tu cuenta en Cendaro",
        html: renderEditorialShell({
          eyebrow: "ACTIVACIÓN DE CUENTA",
          heading: "Confirma tu correo para abrir tu empresa en Cendaro",
          bodyHtml: `<p style="margin:0;">Confirma la dirección <strong>${escapeHtml(params.recipientEmail)}</strong> para activar tu cuenta y dejar listo tu espacio de trabajo Starter con catálogo, inventario, punto de venta y cobranzas.</p>`,
          ctaLabel: "Confirmar correo y entrar",
          ctaUrl: params.confirmUrl,
          footerNote:
            "Si no creaste una cuenta en Cendaro, puedes ignorar este mensaje.",
        }),
        text: `Confirma tu cuenta en Cendaro y activa tu empresa:\n\n${params.confirmUrl}`,
      };
  }
}
