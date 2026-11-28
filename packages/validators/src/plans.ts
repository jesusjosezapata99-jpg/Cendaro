/**
 * Cendaro — Workspace plan defaults.
 *
 * Shared by `workspace.create` / `provisionInitialStarterWorkspace`
 * (packages/api) and by the public site's plans section so published module and
 * quota tiers can never drift from server enforcement.
 */
import type { ErpModule } from "./authz";
import { ERP_MODULES } from "./authz";

/**
 * Modules enabled on a new (starter) workspace, beyond CORE_MODULES
 * (dashboard, users, settings, audit), which every plan always has.
 * Sync with erpModuleEnum in packages/db/src/schema.ts.
 */
export const STARTER_MODULES = [
  "dashboard",
  "catalog",
  "inventory",
  "orders",
  "pos",
  "customers",
  // POS checkout records the payment (payments.create)
  "payments",
] as const satisfies readonly ErpModule[];

/**
 * Modules enabled on a Pro workspace: Starter + AI container imports, pricing
 * & repricing, automatic BCV/parallel rates, receivables, cash closures,
 * field vendors with commissions, WhatsApp, and Mercado Libre.
 */
export const PRO_MODULES = [
  "dashboard",
  "catalog",
  "inventory",
  "containers",
  "documents",
  "pricing",
  "rates",
  "pos",
  "orders",
  "customers",
  "campaigns",
  "vendors",
  "payments",
  "cash_closure",
  "receivables",
  "marketplace",
  "whatsapp",
  "users",
  "audit",
  "settings",
] as const satisfies readonly ErpModule[];

/** All 20 ERP modules enabled on Enterprise workspaces. */
export const ENTERPRISE_MODULES = ERP_MODULES;

/** Quota row of a new (starter) workspace. A negative limit means unlimited. */
export const STARTER_QUOTA = {
  maxUsers: 1,
  maxWarehouses: 1,
  maxProducts: 500,
  maxCustomers: 50,
  maxStorageMb: 500,
} as const;

/** Commercial defaults for Pro workspaces (-1 = unlimited). */
export const PRO_QUOTA = {
  maxUsers: 10,
  maxWarehouses: 3,
  maxProducts: -1,
  maxCustomers: -1,
  maxStorageMb: 5_120,
} as const;

/** Commercial defaults for Enterprise workspaces (-1 = unlimited). */
export const ENTERPRISE_QUOTA = {
  maxUsers: -1,
  maxWarehouses: -1,
  maxProducts: -1,
  maxCustomers: -1,
  maxStorageMb: -1,
} as const;
