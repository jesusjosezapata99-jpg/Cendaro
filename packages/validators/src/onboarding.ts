/**
 * Cendaro — Public Registration, Auth Recovery, First-Workspace Onboarding &
 * Commercial Lead Capture Schemas (Zod v4).
 */
import { z } from "zod/v4";

import { normalizeFiscalId } from "./fiscal";

/** Strip invisible control characters & Plane-14 tag characters from untrusted public input. */
export function sanitizePublicText(raw: string): string {
  const normalized = raw.normalize("NFKC");
  let out = "";
  for (const ch of normalized) {
    const code = ch.codePointAt(0) ?? 0;
    const isPlane14Tag = code >= 0xe0000 && code <= 0xe007f;
    const isDisallowedControl =
      (code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
      code === 0x7f;
    if (!isPlane14Tag && !isDisallowedControl) {
      out += ch;
    }
  }
  return out.trim();
}

export const LEAD_STATUSES = [
  "new",
  "contacted",
  "qualified",
  "converted",
  "archived",
] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const LEAD_INTENTS = [
  "diagnosis",
  "plan_starter",
  "plan_pro",
  "plan_enterprise",
  "workspace_upgrade",
  "general",
] as const;

export type LeadIntent = (typeof LEAD_INTENTS)[number];

export const TEAM_SIZE_OPTIONS = ["1", "2-5", "6-15", "16-50", "50+"] as const;
export type TeamSizeOption = (typeof TEAM_SIZE_OPTIONS)[number];

export const APPROX_SKUS_OPTIONS = [
  "<500",
  "500-2000",
  "2000-10000",
  "10000+",
] as const;
export type ApproxSkusOption = (typeof APPROX_SKUS_OPTIONS)[number];

export const CURRENT_TOOLS_OPTIONS = [
  "Excel / Hojas de cálculo",
  "Profit / Saint / Galac",
  "Otro sistema",
  "Cuaderno / WhatsApp",
] as const;
export type CurrentToolsOption = (typeof CURRENT_TOOLS_OPTIONS)[number];

const optionalRifSchema = z
  .string()
  .max(32, "RIF demasiado largo")
  .transform((val) => sanitizePublicText(val))
  .superRefine((val, ctx) => {
    if (!val) return;
    const normalized = normalizeFiscalId("rif", val);
    if (!normalized.ok) {
      ctx.addIssue({
        code: "custom",
        message: normalized.message,
      });
    }
  })
  .transform((val) => {
    if (!val) return undefined;
    const normalized = normalizeFiscalId("rif", val);
    return normalized.ok ? normalized.value : val;
  })
  .optional();

const optionalLeadRifSchema = z
  .string()
  .max(32, "RIF demasiado largo")
  .transform((val) => sanitizePublicText(val))
  .refine(
    (val) => !val || /^[JVGEPCjvgepc0-9-\s]{5,24}$/.test(val),
    "Ingresa un RIF válido (ej. J-12345678-9)",
  )
  .transform((val) => {
    if (!val) return undefined;
    const normalized = normalizeFiscalId("rif", val);
    return normalized.ok ? normalized.value : val.toUpperCase();
  })
  .optional();

const optionalContactPhoneSchema = z
  .string()
  .max(40, "Teléfono demasiado largo")
  .transform((val) => sanitizePublicText(val))
  .refine(
    (val) => !val || /^[+0-9()\-\s]{7,32}$/.test(val),
    "Ingresa un número de teléfono o WhatsApp válido",
  )
  .transform((val) => (val ? val : undefined))
  .optional();

/** Self-serve Starter registration payload (`POST /api/auth/register`). */
export const registerAccountSchema = z.object({
  fullName: z
    .string()
    .transform((v) => sanitizePublicText(v))
    .pipe(
      z
        .string()
        .min(2, "Ingresa tu nombre completo")
        .max(160, "Máximo 160 caracteres"),
    ),
  companyName: z
    .string()
    .transform((v) => sanitizePublicText(v))
    .pipe(
      z
        .string()
        .min(2, "Ingresa el nombre de tu empresa o comercio")
        .max(160, "Máximo 160 caracteres"),
    ),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Ingresa un correo electrónico válido")
    .max(254, "Correo demasiado largo"),
  password: z
    .string()
    .min(8, "La contraseña debe tener al menos 8 caracteres")
    .max(256, "Contraseña demasiado larga"),
  rif: optionalRifSchema,
  phone: optionalContactPhoneSchema,
  captchaToken: z.string().max(2048).optional(),
  /** Hidden anti-bot honeypot field — must stay empty. */
  websiteUrl: z.string().max(256).optional(),
});

export type RegisterAccountInput = z.infer<typeof registerAccountSchema>;

/** Unified login payload accepting either `{ identifier }` (email or username) or `{ username }`. */
export const unifiedLoginSchema = z
  .object({
    identifier: z.string().trim().min(1).max(254).optional(),
    username: z.string().trim().min(1).max(254).optional(),
    password: z.string().min(6, "Campo requerido").max(256, "Demasiado largo"),
    captchaToken: z.string().max(2048).optional(),
  })
  .refine((data) => Boolean(data.identifier ?? data.username), {
    message: "Correo o usuario requerido",
    path: ["identifier"],
  });

export const forgotPasswordSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Ingresa un correo electrónico válido")
    .max(254),
  captchaToken: z.string().max(2048).optional(),
  websiteUrl: z.string().max(256).optional(),
});

export const resendVerificationSchema = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Ingresa un correo electrónico válido")
    .max(254),
  captchaToken: z.string().max(2048).optional(),
});

export const resetPasswordSchema = z.object({
  password: z
    .string()
    .min(8, "La contraseña debe tener al menos 8 caracteres")
    .max(256, "Contraseña demasiado larga"),
});

/** Public B2B sales / diagnosis / Pro & Enterprise lead form (`POST /api/public/leads`). */
export const publicCommercialLeadSchema = z.object({
  intent: z.enum(LEAD_INTENTS).default("diagnosis"),
  fullName: z
    .string()
    .transform((v) => sanitizePublicText(v))
    .pipe(
      z
        .string()
        .min(2, "Ingresa tu nombre y apellido")
        .max(160, "Máximo 160 caracteres"),
    ),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .email("Ingresa un correo electrónico válido")
    .max(254, "Correo demasiado largo"),
  phone: optionalContactPhoneSchema,
  companyName: z
    .string()
    .transform((v) => sanitizePublicText(v))
    .pipe(
      z
        .string()
        .min(2, "Ingresa el nombre de tu empresa")
        .max(200, "Máximo 200 caracteres"),
    ),
  rif: optionalLeadRifSchema,
  teamSize: z.enum(TEAM_SIZE_OPTIONS).optional(),
  approxSkus: z.enum(APPROX_SKUS_OPTIONS).optional(),
  currentTools: z.enum(CURRENT_TOOLS_OPTIONS).optional(),
  message: z
    .string()
    .max(2000, "Máximo 2000 caracteres")
    .transform((v) => sanitizePublicText(v))
    .optional(),
  sourcePath: z
    .string()
    .max(256)
    .transform((v) => sanitizePublicText(v))
    .optional(),
  sourceContext: z
    .string()
    .max(128)
    .transform((v) => sanitizePublicText(v))
    .optional(),
  utmSource: z
    .string()
    .max(128)
    .transform((v) => sanitizePublicText(v))
    .optional(),
  utmMedium: z
    .string()
    .max(128)
    .transform((v) => sanitizePublicText(v))
    .optional(),
  utmCampaign: z
    .string()
    .max(128)
    .transform((v) => sanitizePublicText(v))
    .optional(),
  captchaToken: z.string().max(2048).optional(),
  /** Hidden anti-bot honeypot field — must stay empty. */
  websiteUrl: z.string().max(256).optional(),
  /** Client render timestamp (ms) used to filter sub-second automated form spam. */
  formRenderedAt: z.number().int().nonnegative().optional(),
});

export type PublicCommercialLeadInput = z.infer<
  typeof publicCommercialLeadSchema
>;

/** First-workspace self-provisioning input (`workspace.bootstrapFirstWorkspace`). */
export const bootstrapFirstWorkspaceSchema = z.object({
  companyName: z
    .string()
    .transform((v) => sanitizePublicText(v))
    .pipe(
      z
        .string()
        .min(2, "Ingresa el nombre de tu empresa")
        .max(160, "Máximo 160 caracteres"),
    ),
  rif: optionalRifSchema,
  phone: optionalContactPhoneSchema,
  warehouseName: z
    .string()
    .transform((v) => sanitizePublicText(v))
    .pipe(z.string().min(2).max(120))
    .optional(),
});

/** In-app Starter -> Pro / Enterprise upgrade lead (`workspace.requestPlanUpgrade`). */
export const requestPlanUpgradeSchema = z.object({
  targetPlan: z.enum(["pro", "enterprise"]),
  phone: optionalContactPhoneSchema,
  teamSize: z.enum(TEAM_SIZE_OPTIONS).optional(),
  approxSkus: z.enum(APPROX_SKUS_OPTIONS).optional(),
  message: z
    .string()
    .max(1500, "Máximo 1500 caracteres")
    .transform((v) => sanitizePublicText(v))
    .optional(),
});
