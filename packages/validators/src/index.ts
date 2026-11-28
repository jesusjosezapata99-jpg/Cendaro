/**
 * Cendaro — Shared Validators
 *
 * Domain validation schemas shared between frontend and backend.
 * These are used by both tRPC procedures and React Hook Form.
 */
import { z } from "zod/v4";

import { normalizeFiscalId } from "./fiscal";

// ──────────────────────────────────────────────
// Common primitives
// ──────────────────────────────────────────────

/** Venezuelan RIF canonical format: J-12345678-9 */
export const rifSchema = z
  .string()
  .regex(
    /^[JVGEPC]-\d{8}-\d$/,
    "RIF debe tener formato válido (ej: J-12345678-9)",
  );

/** Venezuelan Cédula canonical format: V-12345678 */
export const cedulaSchema = z
  .string()
  .regex(/^[VE]-\d{6,8}$/, "Cédula debe tener formato válido (ej: V-1234567)");

/** Venezuelan SENIAT RIF schema with modulo-11 check-digit verification and normalization */
export const seniatRifSchema = z
  .string()
  .trim()
  .superRefine((val, ctx) => {
    const res = normalizeFiscalId("rif", val);
    if (!res.ok) {
      ctx.addIssue({
        code: "custom",
        message: res.message,
      });
    }
  })
  .transform((val) => {
    const res = normalizeFiscalId("rif", val);
    return res.ok ? res.value : val;
  });

/** Venezuelan Cédula schema with normalization */
export const venezolanaCedulaSchema = z
  .string()
  .trim()
  .superRefine((val, ctx) => {
    const res = normalizeFiscalId("cedula", val);
    if (!res.ok) {
      ctx.addIssue({
        code: "custom",
        message: res.message,
      });
    }
  })
  .transform((val) => {
    const res = normalizeFiscalId("cedula", val);
    return res.ok ? res.value : val;
  });

/** The largest amount a numeric(14,2) column holds. */
const MAX_MONEY = 999_999_999_999.99;

/** Positive monetary amount */
export const moneySchema = z
  .number()
  .nonnegative("El monto no puede ser negativo")
  .max(MAX_MONEY, "El monto supera el máximo permitido")
  .multipleOf(0.01, "El monto debe tener máximo 2 decimales");

/** Exchange rate (positive, up to 4 decimals) */
export const exchangeRateSchema = z
  .number()
  .positive("La tasa debe ser positiva")
  .multipleOf(0.0001, "La tasa debe tener máximo 4 decimales");

/** Percentage (0–100) */
export const percentageSchema = z
  .number()
  .min(0, "Mínimo 0%")
  .max(100, "Máximo 100%");

/** SKU internal code */
export const skuCodeSchema = z
  .string()
  .min(1, "Código interno requerido")
  .max(64, "Máximo 64 caracteres");

/** Barcode */
export const barcodeSchema = z
  .string()
  .max(128, "Código de barras demasiado largo")
  .optional();

/** Venezuelan phone number: +58-XXX-XXXXXXX or 0XXX-XXXXXXX */
export const phoneSchema = z
  .string()
  .regex(
    /^(\+58|0)\d{3}-?\d{7}$/,
    "Teléfono debe tener formato VE válido (ej: 0414-1234567)",
  );

/** Order number: ORD-XXXXXXXX */
export const orderNumberSchema = z
  .string()
  .regex(/^ORD-[A-Z0-9]{4,16}$/, "Número de orden inválido (ej: ORD-A1B2C3D4)");

/** Container number format */
export const containerNumberSchema = z
  .string()
  .min(4, "Número de contenedor muy corto")
  .max(64, "Número de contenedor muy largo");

// ──────────────────────────────────────────────
// RBAC — Single source of truth for user roles
// ──────────────────────────────────────────────

/** All user roles — must match the `user_role` enum in the DB schema */
export const USER_ROLES = [
  "owner",
  "admin",
  "supervisor",
  "employee",
  "vendor",
  "marketing",
] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const userRoleSchema = z.enum(USER_ROLES);

/**
 * NAV_ROLE_RULES — single source of truth for "which roles see this" across
 * the sidebar (`~/lib/navigation.ts`), the global search redaction
 * (`search.global`, T2.11) and any other UI gate that used to hardcode a
 * `roles: UserRole[]` list. Each entry equals the roles of the permission
 * behind its page in `ROLE_PERMISSIONS` (./authz.ts), pinned by
 * packages/api/src/__tests__/authz-matrix.test.ts. `catalog` has no dedicated
 * "import" permission, so the import wizard is gated by `catalog.create`.
 */
export const NAV_ROLE_RULES = {
  pos: ["owner", "admin", "supervisor", "employee"],
  orders: ["owner", "admin", "supervisor", "employee", "vendor"],
  customers: ["owner", "admin", "supervisor", "employee", "vendor"],
  deliveryNotes: ["owner", "admin", "supervisor"],
  invoices: ["owner", "admin", "supervisor"],
  vendors: ["owner", "admin", "supervisor"],
  createOrder: ["owner", "admin", "supervisor", "employee", "vendor"],
  createCustomer: ["owner", "admin", "supervisor", "employee"],
  pricing: ["owner", "admin", "supervisor"],
  catalogImport: ["owner", "admin", "supervisor"],
  createProduct: ["owner", "admin", "supervisor"],
  containers: ["owner", "admin", "supervisor"],
  documents: ["owner", "admin", "supervisor", "employee"],
  inventory: ["owner", "admin", "supervisor"],
  payments: ["owner", "admin", "supervisor", "employee"],
  accountsReceivable: ["owner", "admin", "supervisor"],
  cashClosure: ["owner", "admin", "supervisor"],
  rates: ["owner", "admin", "supervisor"],
  marketplace: ["owner", "admin", "supervisor", "marketing"],
  campaigns: ["owner", "admin", "supervisor", "marketing"],
  whatsapp: ["owner", "admin", "supervisor", "employee"],
  settings: ["owner", "admin"],
  users: ["owner", "admin"],
  audit: ["owner", "admin"],
  alerts: ["owner", "admin", "supervisor"],
} as const satisfies Record<string, readonly UserRole[]>;

export type NavRoleRuleKey = keyof typeof NAV_ROLE_RULES;

export * from "./authz";
export * from "./campaigns";
export * from "./commerce";
export * from "./fiscal";
export * from "./money";
export * from "./rates";
export * from "./plans";
export * from "./onboarding";
export * from "./rag";
export * from "./ai-import";
export * from "./hybrid-search";
export * from "./xlsx-merges";

// ──────────────────────────────────────────────
// Composite form schemas (frontend ↔ backend)
// ──────────────────────────────────────────────

/** Create order form schema */
export const createOrderSchema = z.object({
  customerId: z.string().uuid().optional(),
  campaignId: z.string().uuid().optional(),
  channel: z.enum([
    "store",
    "mercadolibre",
    "vendors",
    "whatsapp",
    "instagram",
  ]),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().positive(),
        unitPrice: moneySchema,
        discount: percentageSchema.optional(),
      }),
    )
    .min(1, "Se requiere al menos un producto"),
  notes: z.string().optional(),
});

/** Create quote form schema */
export const createQuoteSchema = z.object({
  customerId: z.string().uuid().optional(),
  campaignId: z.string().uuid().optional(),
  validUntil: z.string().datetime().optional(),
  expiresAt: z.string().datetime().optional(),
  channel: z
    .enum(["store", "mercadolibre", "vendors", "whatsapp", "instagram"])
    .optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().positive(),
        unitPrice: moneySchema,
        discount: percentageSchema.optional(),
      }),
    )
    .min(1, "Se requiere al menos un producto"),
  notes: z.string().optional(),
});

/** Payment form schema */
export const createPaymentSchema = z.object({
  orderId: z.string().uuid(),
  method: z.enum([
    "mobile_payment",
    "transfer",
    "cash",
    "pos_terminal",
    "zelle",
  ]),
  amount: moneySchema,
  reference: z.string().max(128).optional(),
  bankName: z.string().max(128).optional(),
  payerName: z.string().max(256).optional(),
  payerIdDoc: z.string().max(32).optional(),
  notes: z.string().optional(),
});

/** Create user form schema — shared between admin panel and API */
export const createUserSchema = z.object({
  username: z.string().min(3, "Mínimo 3 caracteres").max(128),
  fullName: z.string().min(1, "Nombre requerido").max(256),
  email: z.string().email("Correo electrónico inválido"),
  password: z.string().min(12, "Mínimo 12 caracteres").max(256),
  role: userRoleSchema,
  phone: z.string().max(32).optional(),
});

// ──────────────────────────────────────────────
// UI preferences — persisted per-user, per-dashboard layout
// (PLAN-2026-09-DESIGN-SYSTEM §T3.2, mirrors `user_profile.ui_preferences`)
// ──────────────────────────────────────────────

/**
 * Dashboard widget ids — mirrors `DashboardWidgetId` in `packages/db/src/schema.ts`
 * (kept in sync manually since `@cendaro/db` doesn't depend on this package).
 */
export const dashboardWidgetIdSchema = z.enum([
  "sales",
  "grossProfit",
  "receivables",
  "lowStock",
  "pendingDispatch",
  "topProducts",
  "lastClosure",
  "containersInTransit",
]);
export type WidgetId = z.infer<typeof dashboardWidgetIdSchema>;

export const UiPreferencesSchema = z.object({
  dashboard: z
    .object({
      order: z.array(dashboardWidgetIdSchema).max(16),
      hidden: z.array(dashboardWidgetIdSchema).max(16),
    })
    .optional(),
  onboardingChecklistDismissed: z.boolean().optional(),
});
export type UiPreferences = z.infer<typeof UiPreferencesSchema>;
