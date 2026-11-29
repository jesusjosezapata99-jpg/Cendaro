/**
 * Cendaro — Database Schema
 *
 * Phase 0: Foundation (audit_log, organization)
 * Phase 1: Identity, RBAC, permissions
 * Phase 2: Catalog (brand, category, supplier, product, attributes, prices)
 * Phase 3: Inventory + Containers (warehouse, stock, channels, movements, counts, containers)
 * Phase 4: Pricing Engine (exchange rates, price history, repricing events)
 * Phase 5: Sales, Payments & Cash (customer, orders, payments, cash closure)
 * Phase 6: Vendor Portal & AR (commissions, accounts receivable)
 * Phase 7: Integrations (Mercado Libre, WhatsApp, integration logs)
 * Phase 8: Dashboard & Alerts (executive KPIs, system alerts)
 *
 * Convention: All tables use snake_case via Drizzle `casing` option.
 * All IDs are UUIDv4. All timestamps are `timestamptz`.
 */
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import {
  bigint,
  customType,
  foreignKey,
  index,
  pgEnum,
  pgPolicy,
  pgRole,
  pgTable,
  primaryKey,
  smallint,
  unique,
  vector,
} from "drizzle-orm/pg-core";

// ╔══════════════════════════════════════════════╗
// ║ ENUMS                                       ║
// ╚══════════════════════════════════════════════╝

// --- Phase 1 enums ---

export const userRoleEnum = pgEnum("user_role", [
  "owner",
  "admin",
  "supervisor",
  "employee",
  "vendor",
  "marketing",
]);

export const userStatusEnum = pgEnum("user_status", [
  "active",
  "inactive",
  "suspended",
]);

export const permissionActionEnum = pgEnum("permission_action", [
  "create",
  "read",
  "update",
  "delete",
  "approve",
  "export",
]);

export const erpModuleEnum = pgEnum("erp_module", [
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
]);

// --- Phase 2 enums ---

export const productStatusEnum = pgEnum("product_status", [
  "active",
  "draft",
  "discontinued",
]);

export const priceTypeEnum = pgEnum("price_type", [
  "store", // precio tienda
  "wholesale", // precio mayor
  "vendor", // precio vendedor nacional
  "promo", // precio promo online
  "special", // precio especial manual
]);

export const supplierStatusEnum = pgEnum("supplier_status", [
  "active",
  "inactive",
]);

// --- Catalog Import enums ---

export const importSessionStatusEnum = pgEnum("import_session_status", [
  "pending",
  "validating",
  "category_mapping",
  "dry_run",
  "committed",
  "failed",
  "expired",
]);

export const importSessionRowStatusEnum = pgEnum("import_session_row_status", [
  "pending",
  "valid",
  "warning",
  "error",
  "committed",
  "skipped",
  "failed",
]);

export const importSessionRowActionEnum = pgEnum("import_session_row_action", [
  "insert",
  "update",
  "skip",
]);

// --- Phase 3 enums ---

export const salesChannelEnum = pgEnum("sales_channel", [
  "store", // tienda física
  "mercadolibre", // Mercado Libre
  "vendors", // vendedores nacionales (pool compartido)
  "whatsapp", // WhatsApp (consumes store stock)
  "instagram", // Instagram (consumes store stock)
]);

export const movementTypeEnum = pgEnum("movement_type", [
  "purchase", // entrada por compra/importación
  "sale", // salida por venta
  "transfer", // transferencia entre canales
  "adjustment_in", // ajuste positivo
  "adjustment_out", // ajuste negativo
  "return", // devolución
  "container_receipt", // recepción de contenedor
  "count_adjustment", // ajuste por conteo cíclico
  "initial_stock", // stock inicial al crear producto
]);

export const containerStatusEnum = pgEnum("container_status", [
  "created", // creado
  "in_transit", // embarcado / en tránsito
  "received", // recibido total
  "closed", // cerrado
]);

export const countStatusEnum = pgEnum("count_status", [
  "draft",
  "in_progress",
  "completed",
  "approved",
]);

export const warehouseTypeEnum = pgEnum("warehouse_type", [
  "showroom", // tienda / exhibición
  "warehouse", // almacén principal
  "external", // almacén externo
  "transit", // stock en tránsito / standby
  "reserved", // stock reservado / emergencia
  "defective", // stock defectuoso
]);

// --- Phase 4 enums ---

export const rateTypeEnum = pgEnum("rate_type", [
  "bcv", // tasa BCV oficial
  "parallel", // tasa paralela interna
  "rmb_usd", // RMB/CNY → USD
  "rmb_bs", // RMB/CNY → Bs (derivada)
]);

export const repricingTriggerEnum = pgEnum("repricing_trigger", [
  "auto", // disparado por variación ≥ 5%
  "manual", // editado por admin/supervisor
  "scheduled", // programado
]);

// --- Phase 5 enums ---

export const customerTypeEnum = pgEnum("customer_type", [
  "wholesale", // mayorista
  "retail", // detal
  "distributor", // distribuidor
  "vip", // VIP
  "marketplace", // marketplace
  "vendor_client", // cliente de vendedor
]);

export const orderStatusEnum = pgEnum("order_status", [
  "draft", // borrador
  "pending", // pendiente
  "pending_confirmation", // pendiente de confirmación
  "confirmed", // confirmado
  "prepared", // preparado
  "dispatched", // despachado
  "delivered", // entregado
  "invoiced", // facturado
  "cancelled", // anulado
  "returned", // devuelto
]);

export const paymentMethodEnum = pgEnum("payment_method", [
  "mobile_payment", // pago móvil
  "transfer", // transferencia
  "cash", // efectivo
  "pos_terminal", // punto de venta
  "zelle", // Zelle / similares
]);

export const closureStatusEnum = pgEnum("closure_status", [
  "open",
  "closed",
  "reviewed",
]);

// --- Phase 6 enums ---

export const arStatusEnum = pgEnum("ar_status", [
  "pending", // pendiente
  "partial", // abono parcial
  "paid", // pagado completo
  "overdue", // vencido
  "written_off", // castigado
]);

// --- Phase 7 enums ---

export const mlListingStatusEnum = pgEnum("ml_listing_status", [
  "active", // publicado
  "paused", // pausado
  "closed", // cerrado
  "out_of_stock", // sin stock
  "error", // error de sincronización
]);

export const integrationLogLevelEnum = pgEnum("integration_log_level", [
  "info",
  "warning",
  "error",
  "critical",
]);

// --- Phase 8 enums ---

export const alertTypeEnum = pgEnum("alert_type", [
  "low_stock", // stock bajo
  "inventory_diff", // diferencia de inventario
  "product_blocked", // producto bloqueado por inconsistencia
  "rate_change", // cambio de tasa / repricing pendiente
  "vendor_under_target", // vendedor bajo meta
  "order_late", // pedido atrasado
  "ml_failure", // falla de integración ML
  "ar_overdue", // CxC vencidas
]);

// --- Phase 9 enums (Approvals & Signatures) ---

export const approvalTypeEnum = pgEnum("approval_type", [
  "credit_sale", // venta a crédito
  "inventory_adjustment", // ajuste de inventario
  "channel_stock_move", // movimiento entre canales
  "product_unblock", // desbloqueo de producto
  "price_change", // cambio de precio / repricing
  "container_close", // cierre de contenedor
  "cash_closure", // cierre de caja
  "price_override", // precio bajo el mínimo permitido
  "edit_post_issue_document", // edición de doc post-emisión
]);

export const approvalStatusEnum = pgEnum("approval_status", [
  "pending", // pendiente de aprobación
  "approved", // aprobado
  "rejected", // rechazado
  "expired", // expirado
]);

export const taxClassificationEnum = pgEnum("tax_classification", [
  "standard_16", // IVA alícuota general 16%
  "reduced_8", // IVA alícuota reducida 8%
  "exempt_0", // Exento 0%
]);

export const fiscalDocumentTypeEnum = pgEnum("fiscal_document_type", [
  "factura", // Factura fiscal SENIAT
  "nota_credito", // Nota de crédito fiscal
  "nota_debito", // Nota de débito fiscal
]);

// --- Multi-tenancy enums ---

export const workspaceStatusEnum = pgEnum("workspace_status", [
  "active",
  "suspended",
  "archived",
]);

export const memberStatusEnum = pgEnum("member_status", [
  "active",
  "invited",
  "suspended",
  "removed",
]);

export const workspacePlanEnum = pgEnum("workspace_plan", [
  "starter",
  "pro",
  "enterprise",
]);

export const notificationBucketTypeEnum = pgEnum("notification_bucket_type", [
  "finance",
  "operations",
  "inventory",
  "sales",
  "integrations",
  "general",
]);

// --- Sprint 2 enums (Commercial Flow) ---

export const quoteStatusEnum = pgEnum("quote_status", [
  "draft", // borrador
  "sent", // enviada al cliente
  "accepted", // aceptada → se convierte en orden
  "rejected", // rechazada por el cliente
  "expired", // expirada
  "converted", // convertida en orden
]);

export const documentStatusEnum = pgEnum("document_status", [
  "draft", // borrador
  "issued", // emitido
  "cancelled", // anulado
]);

export const creditNoteStatusEnum = pgEnum("credit_note_status", [
  "draft",
  "pending_approval",
  "approved",
  "applied",
  "cancelled",
]);

export const installmentStatusEnum = pgEnum("installment_status", [
  "pending", // pendiente
  "paid", // pagado
  "overdue", // vencido
  "partially_paid", // parcialmente pagado
]);

// ╔══════════════════════════════════════════════╗
// ║ RLS INFRASTRUCTURE                           ║
// ╚══════════════════════════════════════════════╝

/** DB role without BYPASSRLS — created via migration, referenced here for policies. */
export const appUserRole = pgRole("app_user").existing();

/**
 * One-liner factory: adds workspace isolation RLS to any table with workspace_id.
 *
 * MUST be `as: "permissive"` (Postgres's default policy type): a RESTRICTIVE
 * policy only narrows down rows already allowed by a PERMISSIVE one — it
 * never grants access on its own. Since this is the only policy on each
 * table, marking it "restrictive" made every row unconditionally
 * inaccessible to `app_user` regardless of workspace_id, independent of the
 * `app_user` role-grant (C1) and the `SET LOCAL app.workspace_id` parameter
 * binding fix. Confirmed 2026-09 via `pg_policy.polpermissive = false` on
 * all ~60 workspace-scoped tables and a direct reproduction (INSERT with the
 * exact matching workspace_id still rejected with 42501). See
 * `packages/db/migrations/002_fix_workspace_policy_permissive.sql`.
 *
 * `current_setting()` is wrapped in a scalar subquery with the cast OUTSIDE:
 * `(select current_setting('app.workspace_id', true))::uuid`. That makes it an
 * InitPlan evaluated once per statement instead of once per scanned row, in
 * the exact form Supabase lint 0003 (auth_rls_initplan) recognises. Guarded by
 * `packages/api/src/__tests__/rls-coverage.test.ts`; see migration 006.
 */
export const workspacePolicy = (tableName: string) =>
  pgPolicy(`${tableName}_workspace_isolation`, {
    as: "permissive",
    for: "all",
    to: appUserRole,
    using: sql`workspace_id = (select current_setting('app.workspace_id', true))::uuid`,
    withCheck: sql`workspace_id = (select current_setting('app.workspace_id', true))::uuid`,
  });

// ╔══════════════════════════════════════════════╗
// ║ PHASE 1 — Organization, Identity, RBAC      ║
// ╚══════════════════════════════════════════════╝

/**
 * internal plan F1 — RLS enabled with NO app_user policy
 * (default-deny): the API never reads or writes organization as app_user,
 * and FK checks from user_profile/workspace bypass RLS. postgres and
 * service_role bypass RLS; anon/authenticated have no grants (migration 004).
 */
export const Organization = pgTable("organization", (t) => ({
  id: t.uuid().notNull().primaryKey().defaultRandom(),
  name: t.varchar({ length: 256 }).notNull(),
  legalName: t.varchar({ length: 512 }),
  rif: t.varchar({ length: 32 }),
  currency: t.varchar({ length: 3 }).notNull().default("USD"),
  timezone: t.varchar({ length: 64 }).notNull().default("America/Caracas"),
  createdAt: t
    .timestamp({ mode: "date", withTimezone: true })
    .defaultNow()
    .notNull(),
  updatedAt: t
    .timestamp({ mode: "date", withTimezone: true })
    .$onUpdateFn(() => sql`now()`),
})).enableRLS();

/**
 * Dashboard widget ids — mirrors `WidgetId` in `@cendaro/validators`
 * (`packages/db` doesn't depend on `packages/validators`, so this is kept
 * in sync by convention rather than a shared import; PLAN-2026-09-DESIGN-
 * SYSTEM §T3.2/§T3.3).
 */
export type DashboardWidgetId =
  | "sales"
  | "grossProfit"
  | "receivables"
  | "lowStock"
  | "pendingDispatch"
  | "topProducts"
  | "lastClosure"
  | "containersInTransit";

export interface UiPreferences {
  dashboard?: {
    order: DashboardWidgetId[];
    hidden: DashboardWidgetId[];
  };
  pendingOnboarding?: {
    companyName: string;
    rif?: string | null;
    phone?: string | null;
    requestedAt: string;
  } | null;
  onboardingChecklistDismissed?: boolean;
}

/**
 * A user_profile row whose owner belongs to the transaction's workspace:
 * readable while active or suspended, writable only while active. A pending
 * invitation or a removed membership is no relationship and grants nothing.
 */
const profileReadableInCurrentWorkspace = sql`exists (select 1 from public.workspace_member m where m.user_id = user_profile.id and m.workspace_id = (select current_setting('app.workspace_id', true))::uuid and m.status in ('active', 'suspended'))`;
const profileWritableInCurrentWorkspace = sql`exists (select 1 from public.workspace_member m where m.user_id = user_profile.id and m.workspace_id = (select current_setting('app.workspace_id', true))::uuid and m.status = 'active')`;

export const UserProfile = pgTable(
  "user_profile",
  (t) => ({
    id: t.uuid().notNull().primaryKey(),
    email: t.varchar({ length: 256 }).notNull(),
    fullName: t.varchar({ length: 256 }).notNull(),
    role: userRoleEnum().notNull().default("employee"),
    status: userStatusEnum().notNull().default("active"),
    phone: t.varchar({ length: 32 }),
    username: t.varchar({ length: 128 }).notNull(),
    avatarUrl: t.text(),
    organizationId: t.uuid().references(() => Organization.id),
    defaultWorkspaceId: t.uuid(), // FK added after Workspace table is defined
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .$onUpdateFn(() => sql`now()`),
    lastLoginAt: t.timestamp({ mode: "date", withTimezone: true }),
    uiPreferences: t.jsonb().$type<UiPreferences>().notNull().default({}),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_user_profile_organization_id").on(table.organizationId),
    index("idx_user_profile_role").on(table.role),
    index("idx_user_profile_status").on(table.status),
    index("idx_user_profile_email").on(table.email),

    // internal plan F3 (migration 016) — a profile is one global row
    // shared by every workspace of its owner, so app_user only reads (users.
    // byId) profiles of active or suspended members of the workspace bound to
    // the transaction and edits (users.update) those of active members. No
    // INSERT: accounts are created by /api/auth/create-user with the service
    // role. No DELETE: anonymizeMyData runs as postgres. Invitees are looked
    // up through the SECURITY DEFINER function find_active_user_id_by_email;
    // the login lookup uses service_role, which bypasses RLS.
    pgPolicy("user_profile_app_user_select", {
      as: "permissive",
      for: "select",
      to: appUserRole,
      using: profileReadableInCurrentWorkspace,
    }),
    pgPolicy("user_profile_app_user_update", {
      as: "permissive",
      for: "update",
      to: appUserRole,
      using: profileWritableInCurrentWorkspace,
      withCheck: profileWritableInCurrentWorkspace,
    }),
  ],
).enableRLS();

export const Permission = pgTable(
  "permission",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    module: erpModuleEnum().notNull(),
    action: permissionActionEnum().notNull(),
    description: t.varchar({ length: 512 }),
  }),
  (table) => [
    unique("uq_permission_module_action").on(table.module, table.action),

    // internal plan F1 — read-only for app_user. Since
    // internal plan F2 the API enforces ROLE_PERMISSIONS from
    // @cendaro/validators; this table is its mirror (migration 012).
    pgPolicy("permission_app_user_select", {
      as: "permissive",
      for: "select",
      to: appUserRole,
      using: sql`true`,
    }),
  ],
).enableRLS();

export const RolePermission = pgTable(
  "role_permission",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    role: userRoleEnum().notNull(),
    permissionId: t
      .uuid()
      .notNull()
      .references(() => Permission.id, { onDelete: "cascade" }),
    grantedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    grantedBy: t.uuid(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_role_permission_permission_id").on(table.permissionId),
    unique("uq_role_permission").on(table.role, table.permissionId),
    index("idx_role_permission_role").on(table.role),

    // internal plan F1 — read-only for app_user. Mirror of
    // ROLE_PERMISSIONS in @cendaro/validators (internal plan F2,
    // migration 012); the API does not query it at request time.
    pgPolicy("role_permission_app_user_select", {
      as: "permissive",
      for: "select",
      to: appUserRole,
      using: sql`true`,
    }),
  ],
).enableRLS();

export const AuditLog = pgTable(
  "audit_log",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    actorId: t.uuid(),
    actorRole: userRoleEnum(),
    actorName: t.varchar({ length: 256 }),
    action: t.varchar({ length: 128 }).notNull(),
    entity: t.varchar({ length: 64 }).notNull(),
    entityId: t.uuid(),
    oldValue: t.jsonb(),
    newValue: t.jsonb(),
    metadata: t.jsonb(),
    correlationId: t.uuid(),
    ipAddress: t.varchar({ length: 45 }),
    userAgent: t.text(),
    // Set by trg_audit_log_chain (migration 029), never by the application.
    // NOT NULL in the database: audit_log_chain assigns it once it holds the lock.
    seq: t.bigint({ mode: "number" }),
    prevHash: t.text(),
    chainHash: t.text(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_audit_log_workspace_id").on(table.workspaceId),
    index("idx_audit_log_workspace_created").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("idx_audit_log_workspace_seq").on(table.workspaceId, table.seq),
    index("idx_audit_log_actor").on(table.actorId),
    index("idx_audit_log_entity").on(table.entity, table.entityId),
    index("idx_audit_log_created").on(table.createdAt),
    index("idx_audit_log_action").on(table.action),

    // Idempotency lookup of inventory imports (migration 017): partial, so it
    // stays small while audit_log grows.
    index("idx_audit_log_import_idempotency")
      .on(
        table.workspaceId,
        table.action,
        sql`((${table.newValue} ->> 'idempotencyKey'))`,
      )
      .where(sql`${table.entity} = 'inventory_import'`),

    // WORM (Write-Once, Read-Many) immutable audit trail (SOC 1 / SOC 2 Type II / ISO 27001):
    // Only SELECT and INSERT are permitted for app_user. UPDATE and DELETE are strictly denied by RLS.
    pgPolicy("audit_log_workspace_select", {
      as: "permissive",
      for: "select",
      to: appUserRole,
      using: sql`workspace_id = (select current_setting('app.workspace_id', true))::uuid`,
    }),
    pgPolicy("audit_log_workspace_insert", {
      as: "permissive",
      for: "insert",
      to: appUserRole,
      withCheck: sql`workspace_id = (select current_setting('app.workspace_id', true))::uuid`,
    }),
  ],
).enableRLS();

// ╔══════════════════════════════════════════════╗
// ║ MULTI-TENANCY — Workspace Infrastructure    ║
// ╚══════════════════════════════════════════════╝

export const Workspace = pgTable(
  "workspace",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    organizationId: t.uuid().references(() => Organization.id),
    name: t.varchar({ length: 256 }).notNull(),
    slug: t.varchar({ length: 128 }).notNull(),
    plan: workspacePlanEnum().notNull().default("starter"),
    status: workspaceStatusEnum().notNull().default("active"),
    createdBy: t.uuid().references(() => UserProfile.id),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .$onUpdateFn(() => sql`now()`),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_workspace_created_by").on(table.createdBy),
    unique("uq_workspace_slug").on(table.slug),
    index("idx_workspace_org").on(table.organizationId),
    index("idx_workspace_status").on(table.status),
    index("idx_workspace_plan").on(table.plan),

    // app_user may read and update only the workspace bound to the current
    // transaction. Migration 004 first shipped SELECT as `true`; migration 022
    // (internal plan F9.2) scoped it, because every path
    // that lists workspaces across tenants runs as `postgres`. anon and
    // authenticated have no access at all (migration 004 revokes their grants).
    pgPolicy("workspace_app_user_select", {
      as: "permissive",
      for: "select",
      to: appUserRole,
      using: sql`id = (select current_setting('app.workspace_id', true))::uuid`,
    }),
    pgPolicy("workspace_app_user_update", {
      as: "permissive",
      for: "update",
      to: appUserRole,
      using: sql`id = (select current_setting('app.workspace_id', true))::uuid`,
      withCheck: sql`id = (select current_setting('app.workspace_id', true))::uuid`,
    }),
  ],
).enableRLS();

export const WorkspaceMember = pgTable(
  "workspace_member",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id')::uuid`),
    userId: t
      .uuid()
      .notNull()
      .references(() => UserProfile.id, { onDelete: "cascade" }),
    role: userRoleEnum().notNull().default("employee"),
    status: memberStatusEnum().notNull().default("active"),
    invitedBy: t.uuid().references(() => UserProfile.id),
    joinedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_workspace_member_invited_by").on(table.invitedBy),
    unique("uq_workspace_member").on(table.workspaceId, table.userId),
    index("idx_wm_workspace").on(table.workspaceId),
    index("idx_wm_user").on(table.userId),
    workspacePolicy("workspace_member"),
  ],
).enableRLS();

export const WorkspaceModule = pgTable(
  "workspace_module",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id')::uuid`),
    module: erpModuleEnum().notNull(),
    enabledAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    enabledBy: t.uuid().references(() => UserProfile.id),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_workspace_module_enabled_by").on(table.enabledBy),
    unique("uq_workspace_module").on(table.workspaceId, table.module),
    index("idx_wsm_workspace").on(table.workspaceId),
    workspacePolicy("workspace_module"),
  ],
).enableRLS();

export const WorkspaceQuota = pgTable(
  "workspace_quota",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id')::uuid`),
    maxUsers: t.integer().notNull().default(1),
    maxProducts: t.integer().notNull().default(500),
    maxCustomers: t.integer().notNull().default(50),
    maxWarehouses: t.integer().notNull().default(1),
    maxStorageMb: t.integer().notNull().default(500),
    maxUsersPerRole: t.jsonb().notNull().default({}),
  }),
  (table) => [
    unique("uq_workspace_quota_ws").on(table.workspaceId),
    workspacePolicy("workspace_quota"),
  ],
).enableRLS();

export const WorkspaceProfile = pgTable(
  "workspace_profile",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id')::uuid`),
    displayName: t.varchar({ length: 256 }),
    legalName: t.varchar({ length: 512 }),
    taxId: t.varchar({ length: 64 }),
    logoUrl: t.text(),
    addressLine: t.text(),
    city: t.varchar({ length: 128 }),
    state: t.varchar({ length: 128 }),
    country: t.varchar({ length: 64 }).default("VE"),
    phone: t.varchar({ length: 32 }),
    supportEmail: t.varchar({ length: 256 }),
    baseCurrency: t.varchar({ length: 3 }).notNull().default("USD"),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .$onUpdateFn(() => sql`now()`),
  }),
  (table) => [
    unique("uq_workspace_profile_ws").on(table.workspaceId),
    workspacePolicy("workspace_profile"),
  ],
).enableRLS();

export const DocumentSequence = pgTable(
  "document_sequence",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id')::uuid`),
    documentType: t.varchar({ length: 32 }).notNull(),
    lastNumber: t.integer().notNull().default(0),
  }),
  (table) => [
    unique("uq_doc_seq_ws_type").on(table.workspaceId, table.documentType),
    workspacePolicy("document_sequence"),
  ],
).enableRLS();

export const NotificationBucket = pgTable(
  "notification_bucket",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id')::uuid`),
    bucket: notificationBucketTypeEnum().notNull(),
    label: t.varchar({ length: 128 }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_notification_bucket").on(table.workspaceId, table.bucket),
    workspacePolicy("notification_bucket"),
  ],
).enableRLS();

export const NotificationBucketAssignee = pgTable(
  "notification_bucket_assignee",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id')::uuid`),
    bucketId: t
      .uuid()
      .notNull()
      .references(() => NotificationBucket.id, { onDelete: "cascade" }),
    memberId: t
      .uuid()
      .notNull()
      .references(() => WorkspaceMember.id, { onDelete: "cascade" }),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_notification_bucket_assignee_member_id").on(table.memberId),
    index("idx_notification_bucket_assignee_workspace_id").on(
      table.workspaceId,
    ),
    unique("uq_nba_bucket_member").on(table.bucketId, table.memberId),
    workspacePolicy("notification_bucket_assignee"),
  ],
).enableRLS();

export const NotificationRoutingRule = pgTable(
  "notification_routing_rule",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id')::uuid`),
    alertType: alertTypeEnum().notNull(),
    bucketId: t
      .uuid()
      .notNull()
      .references(() => NotificationBucket.id, { onDelete: "cascade" }),
    isActive: t.boolean().notNull().default(true),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_notification_routing_rule_bucket_id").on(table.bucketId),
    unique("uq_nrr_workspace_alert").on(table.workspaceId, table.alertType),
    workspacePolicy("notification_routing_rule"),
  ],
).enableRLS();

// ╔══════════════════════════════════════════════╗
// ║ PHASE 2 — Catalog Domain                    ║
// ╚══════════════════════════════════════════════╝

export const Brand = pgTable(
  "brand",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    name: t.varchar({ length: 256 }).notNull(),
    slug: t.varchar({ length: 256 }).notNull(),
    logoUrl: t.text(),
    description: t.text(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_brand_slug").on(table.workspaceId, table.slug),
    index("idx_brand_name").on(table.name),

    workspacePolicy("brand"),
  ],
).enableRLS();

export const Category = pgTable(
  "category",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    name: t.varchar({ length: 256 }).notNull(),
    slug: t.varchar({ length: 256 }).notNull(),
    parentId: t.uuid(),
    depth: t.integer().notNull().default(0),
    sortOrder: t.integer().notNull().default(0),
    attributesTemplate: t.jsonb(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_category_slug").on(table.workspaceId, table.slug),
    index("idx_category_parent").on(table.parentId),

    workspacePolicy("category"),
  ],
).enableRLS();

export const Supplier = pgTable(
  "supplier",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    name: t.varchar({ length: 256 }).notNull(),
    rif: t.varchar({ length: 32 }),
    country: t.varchar({ length: 3 }).notNull().default("CN"),
    contactName: t.varchar({ length: 256 }),
    contactEmail: t.varchar({ length: 256 }),
    contactPhone: t.varchar({ length: 32 }),
    status: supplierStatusEnum().notNull().default("active"),
    notes: t.text(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    unique("uq_supplier_id_ws").on(table.id, table.workspaceId),
    index("idx_supplier_workspace_id").on(table.workspaceId),
    index("idx_supplier_name").on(table.name),
    index("idx_supplier_status").on(table.status),

    workspacePolicy("supplier"),
  ],
).enableRLS();

export const Product = pgTable(
  "product",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    sku: t.varchar({ length: 64 }).notNull(),
    barcode: t.varchar({ length: 128 }),
    name: t.varchar({ length: 512 }).notNull(),
    descriptionShort: t.varchar({ length: 512 }),
    descriptionLong: t.text(),
    brandId: t.uuid().references(() => Brand.id),
    categoryId: t.uuid().references(() => Category.id),
    supplierId: t.uuid().references(() => Supplier.id),
    imageUrl: t.text(),
    weight: t.doublePrecision(),
    volume: t.doublePrecision(),
    baseUom: t.varchar({ length: 32 }).notNull().default("unit"),
    unitsPerBox: t.integer(),
    boxesPerBulk: t.integer(),
    presentationQty: t.integer().notNull().default(1),
    sellingUnit: t.varchar({ length: 32 }).notNull().default("unit"),
    costAvg: t.numeric({ precision: 12, scale: 4 }).default("0"),
    status: productStatusEnum().notNull().default("draft"),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .$onUpdateFn(() => sql`now()`),
  }),
  (table) => [
    unique("uq_product_id_ws").on(table.id, table.workspaceId),
    unique("uq_product_sku").on(table.workspaceId, table.sku),
    index("idx_product_barcode").on(table.barcode),
    index("idx_product_ws_barcode").on(table.workspaceId, table.barcode),
    index("idx_product_ws_created").on(table.workspaceId, table.createdAt),
    index("idx_product_brand").on(table.brandId),
    index("idx_product_category").on(table.categoryId),
    index("idx_product_supplier").on(table.supplierId),
    index("idx_product_status").on(table.status),
    index("idx_product_name").on(table.name),
    // pg_trgm GIN indexes serving ILIKE '%term%' search (created by
    // migration 001). Declared so drizzle-kit keeps them.
    index("idx_product_name_trgm").using("gin", table.name.op("gin_trgm_ops")),
    index("idx_product_sku_trgm").using("gin", table.sku.op("gin_trgm_ops")),
    index("idx_product_barcode_trgm").using(
      "gin",
      table.barcode.op("gin_trgm_ops"),
    ),

    workspacePolicy("product"),
  ],
).enableRLS();

export const ProductAttribute = pgTable(
  "product_attribute",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id, { onDelete: "cascade" }),
    key: t.varchar({ length: 128 }).notNull(),
    value: t.varchar({ length: 512 }).notNull(),
  }),
  (table) => [
    unique("uq_product_attr_key").on(
      table.workspaceId,
      table.productId,
      table.key,
    ),
    index("idx_product_attr_product").on(table.productId),

    workspacePolicy("product_attribute"),
  ],
).enableRLS();

export const ProductUomEquivalence = pgTable(
  "product_uom_equivalence",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id, { onDelete: "cascade" }),
    baseUom: t.varchar({ length: 32 }).notNull().default("unit"),
    altUom: t.varchar({ length: 32 }).notNull(),
    conversionFactor: t.doublePrecision().notNull().default(1),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_product_uom_equivalence_workspace_id").on(table.workspaceId),
    index("idx_puom_product").on(table.productId),
    workspacePolicy("product_uom_equivalence"),
  ],
).enableRLS();

export const ProductSupplier = pgTable(
  "product_supplier",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id, { onDelete: "cascade" }),
    supplierId: t
      .uuid()
      .notNull()
      .references(() => Supplier.id),
    supplierSku: t.varchar({ length: 128 }),
    cost: t.numeric({ precision: 14, scale: 4, mode: "number" }),
    leadTimeDays: t.integer(),
    isPrimary: t.boolean().notNull().default(false),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_product_supplier").on(
      table.workspaceId,
      table.productId,
      table.supplierId,
    ),
    index("idx_ps_product").on(table.productId),
    index("idx_ps_supplier").on(table.supplierId),

    workspacePolicy("product_supplier"),
  ],
).enableRLS();

export const ProductPrice = pgTable(
  "product_price",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id, { onDelete: "cascade" }),
    priceType: priceTypeEnum().notNull(),
    amountUsd: t.numeric({ precision: 14, scale: 4, mode: "number" }).notNull(),
    amountBs: t.numeric({ precision: 18, scale: 2, mode: "number" }),
    rateUsed: t.numeric({ precision: 18, scale: 6, mode: "number" }),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_product_price_type").on(
      table.workspaceId,
      table.productId,
      table.priceType,
    ),
    index("idx_product_price_product").on(table.productId),
    index("idx_product_price_type").on(table.priceType),

    workspacePolicy("product_price"),
  ],
).enableRLS();

// ╔══════════════════════════════════════════════╗
// ║ CATALOG IMPORT — Category Aliases & Sessions ║
// ╚══════════════════════════════════════════════╝

export const CategoryAlias = pgTable(
  "category_alias",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    alias: t.varchar({ length: 256 }).notNull(),
    categoryId: t
      .uuid()
      .notNull()
      .references(() => Category.id),
    createdBy: t.uuid(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_category_alias_category_id").on(table.categoryId),
    unique("uq_category_alias_alias").on(table.workspaceId, table.alias),
    index("idx_category_alias_alias").on(table.alias),

    workspacePolicy("category_alias"),
  ],
).enableRLS();

export const ImportSession = pgTable(
  "import_session",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    userId: t.uuid().notNull(),
    type: t.varchar({ length: 32 }).notNull().default("catalog"),
    status: importSessionStatusEnum().notNull().default("pending"),
    filename: t.varchar({ length: 256 }),
    fileHash: t.varchar({ length: 64 }),
    totalRows: t.integer().notNull().default(0),
    validRows: t.integer().notNull().default(0),
    errorRows: t.integer().notNull().default(0),
    inserted: t.integer().notNull().default(0),
    updated: t.integer().notNull().default(0),
    skipped: t.integer().notNull().default(0),
    failed: t.integer().notNull().default(0),
    idempotencyKey: t.uuid(),
    metadata: t.jsonb(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    committedAt: t.timestamp({ mode: "date", withTimezone: true }),
    expiresAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .notNull()
      .default(sql`NOW() + INTERVAL '24 hours'`),
  }),
  (table) => [
    unique("uq_import_session_idempotency").on(
      table.workspaceId,
      table.idempotencyKey,
    ),
    index("idx_import_session_user").on(table.userId),
    index("idx_import_session_status").on(table.status),

    workspacePolicy("import_session"),
  ],
).enableRLS();

export const ImportSessionRow = pgTable(
  "import_session_row",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    importSessionId: t
      .uuid()
      .notNull()
      .references(() => ImportSession.id, { onDelete: "cascade" }),
    rowIndex: t.integer().notNull(),
    status: importSessionRowStatusEnum().notNull().default("pending"),
    action: importSessionRowActionEnum(),
    rawData: t.jsonb().notNull(),
    normalizedData: t.jsonb(),
    resolvedCategoryId: t.uuid().references(() => Category.id),
    resolvedBrandId: t.uuid().references(() => Brand.id),
    resolvedProductId: t.uuid().references(() => Product.id),
    errors: t.jsonb(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_import_session_row_resolved_brand_id").on(table.resolvedBrandId),
    index("idx_import_session_row_resolved_category_id").on(
      table.resolvedCategoryId,
    ),
    index("idx_import_session_row_resolved_product_id").on(
      table.resolvedProductId,
    ),
    index("idx_import_session_row_workspace_id").on(table.workspaceId),
    index("idx_isr_session").on(table.importSessionId),
    index("idx_isr_status").on(table.status),

    workspacePolicy("import_session_row"),
  ],
).enableRLS();

// --- Catalog Import inferred types ---
export type CategoryAlias = typeof CategoryAlias.$inferSelect;
export type NewCategoryAlias = typeof CategoryAlias.$inferInsert;
export type ImportSession = typeof ImportSession.$inferSelect;
export type NewImportSession = typeof ImportSession.$inferInsert;
export type ImportSessionRow = typeof ImportSessionRow.$inferSelect;
export type NewImportSessionRow = typeof ImportSessionRow.$inferInsert;

// ╔══════════════════════════════════════════════╗
// ║ PHASE 3 — Inventory + Containers             ║
// ╚══════════════════════════════════════════════╝

export const Warehouse = pgTable(
  "warehouse",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    name: t.varchar({ length: 256 }).notNull(),
    type: warehouseTypeEnum().notNull(),
    location: t.varchar({ length: 512 }),
    isActive: t.boolean().notNull().default(true),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_warehouse_workspace_id").on(table.workspaceId),
    index("idx_warehouse_type").on(table.type),
    workspacePolicy("warehouse"),
  ],
).enableRLS();

export const WarehouseLocation = pgTable(
  "warehouse_location",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    warehouseId: t
      .uuid()
      .notNull()
      .references(() => Warehouse.id, { onDelete: "cascade" }),
    code: t.varchar({ length: 32 }).notNull(),
    description: t.varchar({ length: 256 }),
    isActive: t.boolean().notNull().default(true),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_wl_warehouse_code").on(
      table.workspaceId,
      table.warehouseId,
      table.code,
    ),
    index("idx_wl_warehouse").on(table.warehouseId),

    workspacePolicy("warehouse_location"),
  ],
).enableRLS();

export const StockLedger = pgTable(
  "stock_ledger",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id),
    warehouseId: t
      .uuid()
      .notNull()
      .references(() => Warehouse.id),
    quantity: t.integer().notNull().default(0),
    isLocked: t.boolean().notNull().default(false),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_stock_product_warehouse").on(
      table.workspaceId,
      table.productId,
      table.warehouseId,
    ),
    index("idx_stock_product").on(table.productId),
    index("idx_stock_warehouse").on(table.warehouseId),

    workspacePolicy("stock_ledger"),
  ],
).enableRLS();

export const ChannelAllocation = pgTable(
  "channel_allocation",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id),
    channel: salesChannelEnum().notNull(),
    quantity: t.integer().notNull().default(0),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_channel_product").on(
      table.workspaceId,
      table.productId,
      table.channel,
    ),
    index("idx_channel_product").on(table.productId),
    index("idx_channel_channel").on(table.channel),

    workspacePolicy("channel_allocation"),
  ],
).enableRLS();

export const StockMovement = pgTable(
  "stock_movement",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id),
    movementType: movementTypeEnum().notNull(),
    quantity: t.integer().notNull(),
    fromChannel: salesChannelEnum(),
    toChannel: salesChannelEnum(),
    warehouseId: t.uuid().references(() => Warehouse.id),
    referenceId: t.uuid(),
    referenceType: t.varchar({ length: 64 }),
    notes: t.text(),
    createdBy: t.uuid(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_stock_movement_warehouse_id").on(table.warehouseId),
    index("idx_stock_movement_workspace_id").on(table.workspaceId),
    index("idx_movement_product").on(table.productId),
    index("idx_movement_type").on(table.movementType),
    index("idx_movement_created").on(table.createdAt),

    workspacePolicy("stock_movement"),
  ],
).enableRLS();

export const InventoryCount = pgTable(
  "inventory_count",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    warehouseId: t
      .uuid()
      .notNull()
      .references(() => Warehouse.id),
    status: countStatusEnum().notNull().default("draft"),
    scheduledAt: t.timestamp({ mode: "date", withTimezone: true }),
    completedAt: t.timestamp({ mode: "date", withTimezone: true }),
    approvedBy: t.uuid(),
    notes: t.text(),
    createdBy: t.uuid(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_inventory_count_workspace_id").on(table.workspaceId),
    index("idx_count_warehouse").on(table.warehouseId),
    index("idx_count_status").on(table.status),

    workspacePolicy("inventory_count"),
  ],
).enableRLS();

export const InventoryCountItem = pgTable(
  "inventory_count_item",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    countId: t
      .uuid()
      .notNull()
      .references(() => InventoryCount.id, { onDelete: "cascade" }),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id),
    systemQty: t.integer().notNull().default(0),
    countedQty: t.integer(),
    difference: t.integer(),
    notes: t.text(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_inventory_count_item_workspace_id").on(table.workspaceId),
    index("idx_ici_count").on(table.countId),
    index("idx_ici_product").on(table.productId),

    workspacePolicy("inventory_count_item"),
  ],
).enableRLS();

export const InventoryDiscrepancy = pgTable(
  "inventory_discrepancy",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    countId: t
      .uuid()
      .notNull()
      .references(() => InventoryCount.id),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id),
    systemQty: t.integer().notNull(),
    countedQty: t.integer().notNull(),
    difference: t.integer().notNull(),
    resolution: t.text(),
    resolvedBy: t.uuid().references(() => UserProfile.id),
    resolvedAt: t.timestamp({ mode: "date", withTimezone: true }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_inventory_discrepancy_resolved_by").on(table.resolvedBy),
    index("idx_inventory_discrepancy_workspace_id").on(table.workspaceId),
    index("idx_id_count").on(table.countId),
    index("idx_id_product").on(table.productId),

    workspacePolicy("inventory_discrepancy"),
  ],
).enableRLS();

export const Container = pgTable(
  "container",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    containerNumber: t.varchar({ length: 64 }).notNull(),
    supplierId: t.uuid().references(() => Supplier.id),
    status: containerStatusEnum().notNull().default("created"),
    departureDate: t.timestamp({ mode: "date", withTimezone: true }),
    arrivalDate: t.timestamp({ mode: "date", withTimezone: true }),
    costFob: t.numeric({ precision: 14, scale: 2, mode: "number" }),
    notes: t.text(),
    closedBy: t.uuid(),
    closedAt: t.timestamp({ mode: "date", withTimezone: true }),
    createdBy: t.uuid(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    // Packing list AI processing
    packingListUrl: t.text(),
    packingListStatus: t.varchar({ length: 32 }).notNull().default("none"),
    packingListProcessedAt: t.timestamp({ mode: "date", withTimezone: true }),
    packingListItemCount: t.integer().notNull().default(0),
  }),
  (table) => [
    unique("uq_container_number").on(table.workspaceId, table.containerNumber),
    index("idx_container_status").on(table.status),
    index("idx_container_supplier").on(table.supplierId),

    workspacePolicy("container"),
  ],
).enableRLS();

export const ContainerItem = pgTable(
  "container_item",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    containerId: t
      .uuid()
      .notNull()
      .references(() => Container.id, { onDelete: "cascade" }),
    productId: t.uuid().references(() => Product.id),
    quantityExpected: t.integer().notNull(),
    quantityReceived: t.integer().default(0),
    unitCost: t.numeric({ precision: 14, scale: 4, mode: "number" }),
    notes: t.text(),
    // AI-parsed packing list fields
    originalName: t.text(),
    translatedName: t.text(),
    weightKg: t.doublePrecision(),
    skuHint: t.varchar({ length: 128 }),
    categoryHint: t.varchar({ length: 256 }),
    matchType: t.varchar({ length: 32 }),
    isMatched: t.boolean().notNull().default(false),
    // AI confidence & matching
    confidence: t.doublePrecision(),
    suggestedProductId: t.uuid().references(() => Product.id),
    aiCorrected: t.boolean().notNull().default(false),
    // AI vision pipeline
    imageUrl: t.text(),
    imageDescription: t.text(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_container_item_suggested_product_id").on(
      table.suggestedProductId,
    ),
    index("idx_container_item_workspace_id").on(table.workspaceId),
    index("idx_citem_container").on(table.containerId),
    index("idx_citem_product").on(table.productId),

    workspacePolicy("container_item"),
  ],
).enableRLS();

export const ContainerDocument = pgTable(
  "container_document",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    containerId: t
      .uuid()
      .notNull()
      .references(() => Container.id, { onDelete: "cascade" }),
    documentType: t.varchar({ length: 64 }).notNull(),
    fileUrl: t.text().notNull(),
    fileName: t.varchar({ length: 256 }),
    uploadedBy: t.uuid().references(() => UserProfile.id),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_container_document_uploaded_by").on(table.uploadedBy),
    index("idx_container_document_workspace_id").on(table.workspaceId),
    index("idx_cd_container").on(table.containerId),
    workspacePolicy("container_document"),
  ],
).enableRLS();

// AI Prompt Configuration
export const AiPromptConfig = pgTable(
  "ai_prompt_config",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    configKey: t.varchar({ length: 64 }).notNull(),
    systemPrompt: t.text().notNull(),
    fewShotExamples: t.jsonb().notNull().default([]),
    businessContext: t.text(),
    categoryRules: t.text(),
    active: t.boolean().notNull().default(true),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_ai_prompt_config_key").on(table.workspaceId, table.configKey),
    workspacePolicy("ai_prompt_config"),
  ],
).enableRLS();

// ╔══════════════════════════════════════════════╗
// ║ PHASE 4 — Pricing Engine                     ║
// ╚══════════════════════════════════════════════╝

export const ExchangeRate = pgTable(
  "exchange_rate",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    rateType: rateTypeEnum().notNull(),
    rate: t.numeric({ precision: 18, scale: 6, mode: "number" }).notNull(),
    source: t.varchar({ length: 128 }),
    notes: t.text(),
    updatedBy: t.uuid(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_exchange_rate_workspace_id").on(table.workspaceId),
    index("idx_rate_type").on(table.rateType),
    index("idx_rate_created").on(table.createdAt),

    workspacePolicy("exchange_rate"),
  ],
).enableRLS();

export const PriceHistory = pgTable(
  "price_history",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id),
    priceType: priceTypeEnum().notNull(),
    oldAmountUsd: t.numeric({ precision: 14, scale: 4, mode: "number" }),
    newAmountUsd: t
      .numeric({ precision: 14, scale: 4, mode: "number" })
      .notNull(),
    oldAmountBs: t.numeric({ precision: 18, scale: 2, mode: "number" }),
    newAmountBs: t.numeric({ precision: 18, scale: 2, mode: "number" }),
    rateUsed: t.numeric({ precision: 18, scale: 6, mode: "number" }),
    trigger: repricingTriggerEnum().notNull(),
    userId: t.uuid(),
    repricingEventId: t.uuid(),
    notes: t.text(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_price_history_workspace_id").on(table.workspaceId),
    index("idx_ph_product").on(table.productId),
    index("idx_ph_created").on(table.createdAt),
    index("idx_ph_trigger").on(table.trigger),

    workspacePolicy("price_history"),
  ],
).enableRLS();

export const PricingRule = pgTable(
  "pricing_rule",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    name: t.varchar({ length: 128 }).notNull(),
    ruleType: t.varchar({ length: 32 }).notNull(),
    conditions: t.jsonb().notNull().default({}),
    adjustments: t.jsonb().notNull().default({}),
    priority: t.integer().notNull().default(0),
    isActive: t.boolean().notNull().default(true),
    validFrom: t.timestamp({ mode: "date", withTimezone: true }),
    validUntil: t.timestamp({ mode: "date", withTimezone: true }),
    createdBy: t.uuid().references(() => UserProfile.id),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_pricing_rule_created_by").on(table.createdBy),
    index("idx_pricing_rule_workspace_id").on(table.workspaceId),
    index("idx_pr_type").on(table.ruleType),
    index("idx_pr_active").on(table.isActive),

    workspacePolicy("pricing_rule"),
  ],
).enableRLS();

export const RepricingEvent = pgTable(
  "repricing_event",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    trigger: repricingTriggerEnum().notNull(),
    rateType: rateTypeEnum(),
    oldRate: t.numeric({ precision: 18, scale: 6, mode: "number" }),
    newRate: t.numeric({ precision: 18, scale: 6, mode: "number" }),
    variationPct: t.doublePrecision(),
    productsAffected: t.integer().notNull().default(0),
    isApproved: t.boolean().default(false),
    approvedBy: t.uuid(),
    approvedAt: t.timestamp({ mode: "date", withTimezone: true }),
    expiresAt: t.timestamp({ mode: "date", withTimezone: true }),
    notes: t.text(),
    createdBy: t.uuid(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_repricing_event_workspace_id").on(table.workspaceId),
    index("idx_reprice_trigger").on(table.trigger),
    index("idx_reprice_approved").on(table.isApproved),
    index("idx_reprice_created").on(table.createdAt),

    workspacePolicy("repricing_event"),
  ],
).enableRLS();

// ╔══════════════════════════════════════════════╗
// ║ PHASE 5 — Sales, Payments & Cash             ║
// ╚══════════════════════════════════════════════╝

/**
 * Person behind a customer's identification: a natural person's personal RIF
 * (V/E-########-#) maps to their cédula form (V-12345678), everything else is
 * its own key. Kept byte-identical to migration 014 (guarded by
 * customer-fiscal.test.ts) and mirrored by `fiscalPersonKey` in
 * @cendaro/validators.
 */
export const CUSTOMER_PERSON_KEY_SQL =
  "CASE WHEN identification ~ '^[VE]-[0-9]{8}-[0-9]$' AND substr(identification, 3, 8) <> '00000000' THEN substr(identification, 1, 2) || ltrim(substr(identification, 3, 8), '0') ELSE identification END";

export const Customer = pgTable(
  "customer",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    name: t.varchar({ length: 256 }).notNull(),
    legalName: t.varchar({ length: 512 }),
    identification: t.varchar({ length: 32 }),
    /** Generated (migration 014); never written by the app. */
    personKey: t
      .varchar({ length: 32 })
      .generatedAlwaysAs(sql.raw(CUSTOMER_PERSON_KEY_SQL)),
    customerType: customerTypeEnum().notNull().default("retail"),
    phone: t.varchar({ length: 32 }),
    phone2: t.varchar({ length: 32 }),
    email: t.varchar({ length: 256 }),
    address: t.text(),
    assignedVendorId: t.uuid().references(() => UserProfile.id),
    creditLimit: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .default(0),
    creditDays: t.integer().default(0),
    balance: t.numeric({ precision: 14, scale: 2, mode: "number" }).default(0),
    notes: t.text(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_customer_workspace_id").on(table.workspaceId),
    index("idx_customer_type").on(table.customerType),
    index("idx_customer_name").on(table.name),
    index("idx_customer_vendor").on(table.assignedVendorId),
    // One customer per person per workspace (migration 014, replaces 013's
    // uq_customer_workspace_identification): a cédula and the personal RIF
    // built from it collide. NULL identifications stay allowed.
    unique("uq_customer_id_ws").on(table.id, table.workspaceId),
    unique("uq_customer_workspace_person_key").on(
      table.workspaceId,
      table.personKey,
    ),

    workspacePolicy("customer"),
  ],
).enableRLS();

export const CustomerAddress = pgTable(
  "customer_address",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    customerId: t
      .uuid()
      .notNull()
      .references(() => Customer.id, { onDelete: "cascade" }),
    label: t.varchar({ length: 64 }).notNull().default("principal"),
    addressLine: t.text().notNull(),
    city: t.varchar({ length: 128 }),
    state: t.varchar({ length: 128 }),
    zip: t.varchar({ length: 16 }),
    country: t.varchar({ length: 64 }).default("VE"),
    isDefault: t.boolean().notNull().default(false),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_customer_address_workspace_id").on(table.workspaceId),
    index("idx_ca_customer").on(table.customerId),
    workspacePolicy("customer_address"),
  ],
).enableRLS();

export const SalesOrder = pgTable(
  "sales_order",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    orderNumber: t.varchar({ length: 32 }).notNull(),
    customerId: t.uuid().references(() => Customer.id),
    campaignId: t.uuid().references((): AnyPgColumn => MarketingCampaign.id, {
      onDelete: "set null",
    }),
    channel: salesChannelEnum().notNull().default("store"),
    status: orderStatusEnum().notNull().default("pending"),
    subtotal: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    discount: t.numeric({ precision: 14, scale: 2, mode: "number" }).default(0),
    total: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    totalPaid: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .default(0),
    notes: t.text(),
    stockDeducted: t.boolean().notNull().default(false),
    closedBy: t.uuid().references(() => UserProfile.id),
    createdBy: t.uuid().references(() => UserProfile.id),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .$onUpdateFn(() => sql`now()`),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_sales_order_closed_by").on(table.closedBy),
    index("idx_sales_order_created_by").on(table.createdBy),
    unique("uq_order_number").on(table.workspaceId, table.orderNumber),
    index("idx_order_customer").on(table.customerId),
    index("idx_sales_order_campaign_id").on(table.campaignId),
    index("idx_sales_order_ws_customer_created").on(
      table.workspaceId,
      table.customerId,
      table.createdAt,
    ),
    index("idx_order_channel").on(table.channel),
    index("idx_order_status").on(table.status),
    index("idx_order_created").on(table.createdAt),
    index("idx_order_ws_created").on(table.workspaceId, table.createdAt),

    workspacePolicy("sales_order"),
  ],
).enableRLS();

export const OrderItem = pgTable(
  "order_item",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    orderId: t
      .uuid()
      .notNull()
      .references(() => SalesOrder.id, { onDelete: "cascade" }),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id),
    quantity: t.integer().notNull(),
    unitPrice: t.numeric({ precision: 14, scale: 4, mode: "number" }).notNull(),
    discount: t.numeric({ precision: 14, scale: 2, mode: "number" }).default(0),
    lineTotal: t.numeric({ precision: 14, scale: 2, mode: "number" }).notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_order_item_workspace_id").on(table.workspaceId),
    index("idx_oitem_order").on(table.orderId),
    index("idx_oitem_product").on(table.productId),

    workspacePolicy("order_item"),
  ],
).enableRLS();

export const Payment = pgTable(
  "payment",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    orderId: t
      .uuid()
      .notNull()
      .references(() => SalesOrder.id),
    method: paymentMethodEnum().notNull(),
    amount: t.numeric({ precision: 14, scale: 2, mode: "number" }).notNull(),
    reference: t.varchar({ length: 128 }),
    bankName: t.varchar({ length: 128 }),
    payerName: t.varchar({ length: 256 }),
    payerIdDoc: t.varchar({ length: 32 }),
    evidenceUrl: t.text(),
    isValidated: t.boolean().default(false),
    validatedBy: t.uuid(),
    idempotencyKey: t.uuid(),
    notes: t.text(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_payment_workspace_id").on(table.workspaceId),
    index("idx_payment_order").on(table.orderId),
    index("idx_payment_method").on(table.method),
    index("idx_payment_created").on(table.createdAt),

    workspacePolicy("payment"),
  ],
).enableRLS();

export const PaymentEvidence = pgTable(
  "payment_evidence",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    paymentId: t
      .uuid()
      .notNull()
      .references(() => Payment.id, { onDelete: "cascade" }),
    evidenceUrl: t.text().notNull(),
    evidenceType: t.varchar({ length: 32 }).notNull().default("image"),
    uploadedBy: t.uuid().references(() => UserProfile.id),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_payment_evidence_uploaded_by").on(table.uploadedBy),
    index("idx_payment_evidence_workspace_id").on(table.workspaceId),
    index("idx_pe_payment").on(table.paymentId),
    workspacePolicy("payment_evidence"),
  ],
).enableRLS();

export const PaymentAllocation = pgTable(
  "payment_allocation",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    paymentId: t
      .uuid()
      .notNull()
      .references(() => Payment.id),
    receivableId: t
      .uuid()
      .notNull()
      .references(() => AccountReceivable.id),
    amount: t.numeric({ precision: 14, scale: 2, mode: "number" }).notNull(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_payment_allocation_workspace_id").on(table.workspaceId),
    index("idx_pa_payment").on(table.paymentId),
    index("idx_pa_receivable").on(table.receivableId),

    workspacePolicy("payment_allocation"),
  ],
).enableRLS();

export const CashClosure = pgTable(
  "cash_closure",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    closureDate: t.timestamp({ mode: "date", withTimezone: true }).notNull(),
    status: closureStatusEnum().notNull().default("open"),
    totalSales: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .default(0),
    totalCash: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .default(0),
    totalDigital: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .default(0),
    expectedTotal: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .default(0),
    actualTotal: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .default(0),
    discrepancy: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .default(0),
    notes: t.text(),
    closedBy: t.uuid(),
    reviewedBy: t.uuid(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_cash_closure_workspace_id").on(table.workspaceId),
    index("idx_closure_date").on(table.closureDate),
    index("idx_closure_status").on(table.status),

    workspacePolicy("cash_closure"),
  ],
).enableRLS();

// ╔══════════════════════════════════════════════╗
// ║ PHASE 5b — Quotes, Delivery Notes, Invoices  ║
// ╚══════════════════════════════════════════════╝

export const Quote = pgTable(
  "quote",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    quoteNumber: t.varchar({ length: 32 }).notNull(),
    customerId: t.uuid().references(() => Customer.id),
    campaignId: t.uuid().references((): AnyPgColumn => MarketingCampaign.id, {
      onDelete: "set null",
    }),
    status: quoteStatusEnum().notNull().default("draft"),
    channel: salesChannelEnum().notNull().default("store"),
    subtotal: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    discount: t.numeric({ precision: 14, scale: 2, mode: "number" }).default(0),
    total: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    validUntil: t.timestamp({ mode: "date", withTimezone: true }),
    convertedOrderId: t.uuid().references(() => SalesOrder.id),
    notes: t.text(),
    createdBy: t.uuid().references(() => UserProfile.id),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t.timestamp({ mode: "date", withTimezone: true }),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_quote_converted_order_id").on(table.convertedOrderId),
    index("idx_quote_created_by").on(table.createdBy),
    unique("uq_quote_number").on(table.workspaceId, table.quoteNumber),
    index("idx_quote_customer").on(table.customerId),
    index("idx_quote_campaign_id").on(table.campaignId),
    index("idx_quote_status").on(table.status),

    workspacePolicy("quote"),
  ],
).enableRLS();

export const QuoteItem = pgTable(
  "quote_item",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    quoteId: t
      .uuid()
      .notNull()
      .references(() => Quote.id, { onDelete: "cascade" }),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id),
    quantity: t.integer().notNull(),
    unitPrice: t.numeric({ precision: 14, scale: 4, mode: "number" }).notNull(),
    discount: t.numeric({ precision: 14, scale: 2, mode: "number" }).default(0),
    lineTotal: t.numeric({ precision: 14, scale: 2, mode: "number" }).notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_quote_item_workspace_id").on(table.workspaceId),
    index("idx_qi_quote").on(table.quoteId),
    index("idx_qi_product").on(table.productId),

    workspacePolicy("quote_item"),
  ],
).enableRLS();

export const DeliveryNote = pgTable(
  "delivery_note",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    noteNumber: t.varchar({ length: 32 }).notNull(),
    orderId: t
      .uuid()
      .notNull()
      .references(() => SalesOrder.id),
    status: documentStatusEnum().notNull().default("draft"),
    deliveryAddress: t.text(),
    recipientName: t.varchar({ length: 256 }),
    recipientIdDoc: t.varchar({ length: 32 }),
    dispatchedAt: t.timestamp({ mode: "date", withTimezone: true }),
    deliveredAt: t.timestamp({ mode: "date", withTimezone: true }),
    notes: t.text(),
    createdBy: t.uuid().references(() => UserProfile.id),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_delivery_note_created_by").on(table.createdBy),
    unique("uq_delivery_note_number").on(table.workspaceId, table.noteNumber),
    index("idx_dn_order").on(table.orderId),
    index("idx_dn_status").on(table.status),

    workspacePolicy("delivery_note"),
  ],
).enableRLS();

export const DeliveryNoteItem = pgTable(
  "delivery_note_item",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    deliveryNoteId: t
      .uuid()
      .notNull()
      .references(() => DeliveryNote.id, { onDelete: "cascade" }),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id),
    quantityDispatched: t.integer().notNull(),
    quantityDelivered: t.integer().default(0),
    notes: t.text(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_delivery_note_item_workspace_id").on(table.workspaceId),
    index("idx_dni_note").on(table.deliveryNoteId),
    index("idx_dni_product").on(table.productId),

    workspacePolicy("delivery_note_item"),
  ],
).enableRLS();

export const InternalInvoice = pgTable(
  "internal_invoice",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    invoiceNumber: t.varchar({ length: 32 }).notNull(),
    orderId: t
      .uuid()
      .notNull()
      .references(() => SalesOrder.id),
    customerId: t.uuid().references(() => Customer.id),
    status: documentStatusEnum().notNull().default("draft"),
    subtotal: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    discount: t.numeric({ precision: 14, scale: 2, mode: "number" }).default(0),
    tax: t.numeric({ precision: 14, scale: 2, mode: "number" }).default(0),
    total: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    issuedAt: t.timestamp({ mode: "date", withTimezone: true }),
    notes: t.text(),
    createdBy: t.uuid().references(() => UserProfile.id),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_internal_invoice_created_by").on(table.createdBy),
    unique("uq_invoice_number").on(table.workspaceId, table.invoiceNumber),
    index("idx_inv_order").on(table.orderId),
    index("idx_inv_customer").on(table.customerId),
    index("idx_internal_invoice_ws_customer_issued").on(
      table.workspaceId,
      table.customerId,
      table.issuedAt,
    ),
    index("idx_inv_status").on(table.status),

    workspacePolicy("internal_invoice"),
  ],
).enableRLS();

export const InternalInvoiceItem = pgTable(
  "internal_invoice_item",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    invoiceId: t
      .uuid()
      .notNull()
      .references(() => InternalInvoice.id, { onDelete: "cascade" }),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id),
    quantity: t.integer().notNull(),
    unitPrice: t.numeric({ precision: 14, scale: 4, mode: "number" }).notNull(),
    discount: t.numeric({ precision: 14, scale: 2, mode: "number" }).default(0),
    lineTotal: t.numeric({ precision: 14, scale: 2, mode: "number" }).notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_internal_invoice_item_workspace_id").on(table.workspaceId),
    index("idx_iii_invoice").on(table.invoiceId),
    index("idx_iii_product").on(table.productId),

    workspacePolicy("internal_invoice_item"),
  ],
).enableRLS();

export const CreditNote = pgTable(
  "credit_note",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    creditNoteNumber: t.varchar({ length: 32 }).notNull(),
    orderId: t
      .uuid()
      .notNull()
      .references(() => SalesOrder.id),
    internalInvoiceId: t.uuid().references(() => InternalInvoice.id),
    customerId: t.uuid().references(() => Customer.id),
    status: creditNoteStatusEnum().notNull().default("pending_approval"),
    reason: t.text().notNull(),
    returnToStock: t.boolean().notNull().default(true),
    warehouseId: t.uuid().references(() => Warehouse.id),
    subtotalUsd: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    taxUsd: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    totalUsd: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    exchangeRateBcv: t
      .numeric({ precision: 18, scale: 6, mode: "number" })
      .notNull()
      .default(1),
    totalVes: t
      .numeric({ precision: 18, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    refundMethod: paymentMethodEnum(),
    externalRefundReference: t.varchar({ length: 128 }),
    requestedBy: t.uuid().references(() => UserProfile.id),
    approvedBy: t.uuid().references(() => UserProfile.id),
    approvedAt: t.timestamp({ mode: "date", withTimezone: true }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t.timestamp({ mode: "date", withTimezone: true }),
  }),
  (table) => [
    unique("uq_credit_note_number").on(
      table.workspaceId,
      table.creditNoteNumber,
    ),
    index("idx_credit_note_workspace_id").on(table.workspaceId),
    index("idx_credit_note_order_id").on(table.orderId),
    index("idx_credit_note_internal_invoice_id").on(table.internalInvoiceId),
    index("idx_credit_note_customer_id").on(table.customerId),
    index("idx_credit_note_warehouse_id").on(table.warehouseId),
    index("idx_credit_note_requested_by").on(table.requestedBy),
    index("idx_credit_note_approved_by").on(table.approvedBy),
    index("idx_credit_note_status").on(table.status),

    workspacePolicy("credit_note"),
  ],
).enableRLS();

export const CreditNoteItem = pgTable(
  "credit_note_item",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    creditNoteId: t
      .uuid()
      .notNull()
      .references(() => CreditNote.id, { onDelete: "cascade" }),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id),
    quantity: t.integer().notNull(),
    unitPriceUsd: t
      .numeric({ precision: 14, scale: 4, mode: "number" })
      .notNull(),
    subtotalUsd: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull(),
  }),
  (table) => [
    index("idx_credit_note_item_workspace_id").on(table.workspaceId),
    index("idx_credit_note_item_credit_note_id").on(table.creditNoteId),
    index("idx_credit_note_item_product_id").on(table.productId),

    workspacePolicy("credit_note_item"),
  ],
).enableRLS();

export const LegalEntity = pgTable(
  "legal_entity",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id')::uuid`),
    rif: t.varchar({ length: 32 }).notNull(),
    legalName: t.varchar({ length: 256 }).notNull(),
    tradeName: t.varchar({ length: 256 }),
    fiscalAddress: t.text().notNull(),
    taxpayerType: t.varchar({ length: 64 }).notNull().default("ordinario"),
    isSpecialTaxpayer: t.boolean().notNull().default(false),
    retentionRatePct: t.integer().notNull().default(75),
    isDefault: t.boolean().notNull().default(false),
    isActive: t.boolean().notNull().default(true),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_legal_entity_rif").on(table.workspaceId, table.rif),
    index("idx_legal_entity_workspace_id").on(table.workspaceId),

    workspacePolicy("legal_entity"),
  ],
).enableRLS();

export const Branch = pgTable(
  "branch",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id')::uuid`),
    legalEntityId: t
      .uuid()
      .notNull()
      .references(() => LegalEntity.id, { onDelete: "cascade" }),
    code: t.varchar({ length: 32 }).notNull(),
    name: t.varchar({ length: 256 }).notNull(),
    address: t.text(),
    city: t.varchar({ length: 128 }),
    state: t.varchar({ length: 128 }),
    phone: t.varchar({ length: 64 }),
    invoiceSeriesPrefix: t.varchar({ length: 16 }).notNull().default("A"),
    controlNumberPrefix: t.varchar({ length: 16 }).notNull().default("00-"),
    defaultWarehouseId: t.uuid().references(() => Warehouse.id),
    isMain: t.boolean().notNull().default(false),
    isActive: t.boolean().notNull().default(true),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_branch_code").on(table.workspaceId, table.code),
    index("idx_branch_workspace_id").on(table.workspaceId),
    index("idx_branch_legal_entity_id").on(table.legalEntityId),
    index("idx_branch_default_warehouse_id").on(table.defaultWarehouseId),

    workspacePolicy("branch"),
  ],
).enableRLS();

export const FiscalDocument = pgTable(
  "fiscal_document",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    legalEntityId: t.uuid().references(() => LegalEntity.id),
    branchId: t.uuid().references(() => Branch.id),
    orderId: t.uuid().references(() => SalesOrder.id),
    internalInvoiceId: t.uuid().references(() => InternalInvoice.id),
    creditNoteId: t.uuid().references(() => CreditNote.id),
    customerId: t.uuid().references(() => Customer.id),
    documentType: fiscalDocumentTypeEnum().notNull().default("factura"),
    fiscalInvoiceNumber: t.varchar({ length: 64 }).notNull(),
    controlNumber: t.varchar({ length: 64 }).notNull(),
    affectedInvoiceNumber: t.varchar({ length: 64 }),
    buyerRif: t.varchar({ length: 32 }).notNull(),
    buyerLegalName: t.varchar({ length: 256 }).notNull(),
    buyerAddress: t.text(),
    exchangeRateBcv: t
      .numeric({ precision: 18, scale: 6, mode: "number" })
      .notNull()
      .default(1),
    exemptAmountUsd: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    taxableBase16Usd: t
      .numeric("taxable_base_16_usd", {
        precision: 14,
        scale: 2,
        mode: "number",
      })
      .notNull()
      .default(0),
    iva16Usd: t
      .numeric("iva_16_usd", { precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    taxableBase8Usd: t
      .numeric("taxable_base_8_usd", {
        precision: 14,
        scale: 2,
        mode: "number",
      })
      .notNull()
      .default(0),
    iva8Usd: t
      .numeric("iva_8_usd", { precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    igtfBaseUsd: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    igtf3Usd: t
      .numeric("igtf_3_usd", { precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    totalUsd: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    totalVes: t
      .numeric({ precision: 18, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    ivaRetentionPct: t.integer().notNull().default(0),
    ivaRetentionVoucher: t.varchar({ length: 64 }),
    ivaRetentionUsd: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    ivaRetentionVes: t
      .numeric({ precision: 18, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    islrRetentionPct: t
      .numeric({ precision: 7, scale: 4, mode: "number" })
      .notNull()
      .default(0),
    islrRetentionVoucher: t.varchar({ length: 64 }),
    islrRetentionUsd: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    retentionAppliedUsd: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    issuedBy: t.uuid().references(() => UserProfile.id),
    issuedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_fiscal_document_control_number").on(
      table.workspaceId,
      table.controlNumber,
    ),
    index("idx_fiscal_document_workspace_id").on(table.workspaceId),
    index("idx_fiscal_document_legal_entity_id").on(table.legalEntityId),
    index("idx_fiscal_document_branch_id").on(table.branchId),
    index("idx_fiscal_document_order_id").on(table.orderId),
    index("idx_fiscal_document_internal_invoice_id").on(
      table.internalInvoiceId,
    ),
    index("idx_fiscal_document_credit_note_id").on(table.creditNoteId),
    index("idx_fiscal_document_customer_id").on(table.customerId),
    index("idx_fiscal_document_issued_by").on(table.issuedBy),
    index("idx_fiscal_document_issued_at").on(
      table.workspaceId,
      table.issuedAt,
    ),

    workspacePolicy("fiscal_document"),
  ],
).enableRLS();

// ╔══════════════════════════════════════════════╗
// ║ PHASE 6 — Vendor Portal & AR                 ║
// ╚══════════════════════════════════════════════╝

export const VendorCommission = pgTable(
  "vendor_commission",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    vendorId: t
      .uuid()
      .notNull()
      .references(() => UserProfile.id),
    orderId: t
      .uuid()
      .notNull()
      .references(() => SalesOrder.id),
    orderTotal: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull(),
    commissionPct: t
      .numeric({ precision: 7, scale: 4, mode: "number" })
      .notNull()
      .default(0),
    commissionAmount: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    isPaid: t.boolean().default(false),
    paidAt: t.timestamp({ mode: "date", withTimezone: true }),
    notes: t.text(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_vendor_commission_workspace_id").on(table.workspaceId),
    index("idx_vc_vendor").on(table.vendorId),
    index("idx_vc_order").on(table.orderId),
    index("idx_vc_paid").on(table.isPaid),

    workspacePolicy("vendor_commission"),
  ],
).enableRLS();

export const AccountReceivable = pgTable(
  "account_receivable",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    customerId: t
      .uuid()
      .notNull()
      .references(() => Customer.id),
    orderId: t.uuid().references(() => SalesOrder.id),
    totalAmount: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull(),
    paidAmount: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    balance: t.numeric({ precision: 14, scale: 2, mode: "number" }).notNull(),
    status: arStatusEnum().notNull().default("pending"),
    dueDate: t.timestamp({ mode: "date", withTimezone: true }).notNull(),
    notes: t.text(),
    createdBy: t.uuid(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_account_receivable_order_id").on(table.orderId),
    index("idx_account_receivable_workspace_id").on(table.workspaceId),
    index("idx_ar_customer").on(table.customerId),
    index("idx_ar_status").on(table.status),
    index("idx_ar_due").on(table.dueDate),

    workspacePolicy("account_receivable"),
  ],
).enableRLS();

// --- AR Installments (PRD §18) ---

export const ArInstallment = pgTable(
  "ar_installment",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    receivableId: t
      .uuid()
      .notNull()
      .references(() => AccountReceivable.id, { onDelete: "cascade" }),
    installmentNumber: t.integer().notNull(),
    amount: t.numeric({ precision: 14, scale: 2, mode: "number" }).notNull(),
    dueDate: t.timestamp({ mode: "date", withTimezone: true }).notNull(),
    status: installmentStatusEnum().notNull().default("pending"),
    paidAmount: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .default(0),
    paidAt: t.timestamp({ mode: "date", withTimezone: true }),
    notes: t.text(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_ar_installment_workspace_id").on(table.workspaceId),
    index("idx_ari_receivable").on(table.receivableId),
    index("idx_ari_status").on(table.status),
    index("idx_ari_due").on(table.dueDate),

    workspacePolicy("ar_installment"),
  ],
).enableRLS();

// ╔══════════════════════════════════════════════╗
// ║ PHASE 7 — Integrations (ML + WhatsApp)        ║
// ╚══════════════════════════════════════════════╝

export const MlListing = pgTable(
  "ml_listing",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    productId: t
      .uuid()
      .notNull()
      .references(() => Product.id),
    mlItemId: t.varchar({ length: 64 }).notNull(),
    title: t.varchar({ length: 512 }).notNull(),
    status: mlListingStatusEnum().notNull().default("active"),
    price: t.numeric({ precision: 14, scale: 4, mode: "number" }).notNull(),
    stockSynced: t.integer().default(0),
    permalink: t.text(),
    lastSyncAt: t.timestamp({ mode: "date", withTimezone: true }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_ml_item").on(table.workspaceId, table.mlItemId),
    index("idx_ml_product").on(table.productId),
    index("idx_ml_status").on(table.status),

    workspacePolicy("ml_listing"),
  ],
).enableRLS();

export const MlOrder = pgTable(
  "ml_order",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    mlOrderId: t.varchar({ length: 64 }).notNull(),
    mlListingId: t.uuid().references(() => MlListing.id),
    salesOrderId: t.uuid().references(() => SalesOrder.id),
    buyerNickname: t.varchar({ length: 128 }),
    quantity: t.integer().notNull().default(1),
    unitPrice: t.numeric({ precision: 14, scale: 4, mode: "number" }).notNull(),
    shippingStatus: t.varchar({ length: 64 }),
    trackingNumber: t.varchar({ length: 128 }),
    isImported: t.boolean().default(false),
    importedAt: t.timestamp({ mode: "date", withTimezone: true }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_ml_order_sales_order_id").on(table.salesOrderId),
    unique("uq_ml_order").on(table.workspaceId, table.mlOrderId),
    index("idx_mlo_listing").on(table.mlListingId),
    index("idx_mlo_imported").on(table.isImported),

    workspacePolicy("ml_order"),
  ],
).enableRLS();

export const IntegrationLog = pgTable(
  "integration_log",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    source: t.varchar({ length: 32 }).notNull(),
    level: integrationLogLevelEnum().notNull().default("info"),
    message: t.text().notNull(),
    payload: t.text(),
    isResolved: t.boolean().default(false),
    resolvedBy: t.uuid(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_integration_log_workspace_id").on(table.workspaceId),
    index("idx_ilog_source").on(table.source),
    index("idx_ilog_level").on(table.level),
    index("idx_ilog_resolved").on(table.isResolved),

    workspacePolicy("integration_log"),
  ],
).enableRLS();

export const MercadolibreAccount = pgTable(
  "mercadolibre_account",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    nickname: t.varchar({ length: 128 }).notNull(),
    mlUserId: t.varchar({ length: 64 }),
    isActive: t.boolean().notNull().default(true),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_ml_user").on(table.workspaceId, table.mlUserId),
    workspacePolicy("mercadolibre_account"),
  ],
).enableRLS();

export const MercadolibreOrderEvent = pgTable(
  "mercadolibre_order_event",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    mlOrderId: t.uuid().references(() => MlOrder.id),
    eventType: t.varchar({ length: 64 }).notNull(),
    payload: t.jsonb(),
    processedAt: t.timestamp({ mode: "date", withTimezone: true }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_mercadolibre_order_event_workspace_id").on(table.workspaceId),
    index("idx_moe_order").on(table.mlOrderId),
    index("idx_moe_type").on(table.eventType),

    workspacePolicy("mercadolibre_order_event"),
  ],
).enableRLS();

export const IntegrationFailure = pgTable(
  "integration_failure",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    source: t.varchar({ length: 64 }).notNull(),
    errorCode: t.varchar({ length: 64 }),
    errorMessage: t.text().notNull(),
    payload: t.jsonb(),
    retryCount: t.integer().notNull().default(0),
    maxRetries: t.integer().notNull().default(3),
    isResolved: t.boolean().notNull().default(false),
    resolvedBy: t.uuid().references(() => UserProfile.id),
    resolvedAt: t.timestamp({ mode: "date", withTimezone: true }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_integration_failure_resolved_by").on(table.resolvedBy),
    index("idx_integration_failure_workspace_id").on(table.workspaceId),
    index("idx_if_source").on(table.source),
    index("idx_if_resolved").on(table.isResolved),

    workspacePolicy("integration_failure"),
  ],
).enableRLS();

// ╔══════════════════════════════════════════════╗
// ║ PHASE 8 — Dashboard & Alerts                  ║
// ╚══════════════════════════════════════════════╝

export const SystemAlert = pgTable(
  "system_alert",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    alertType: alertTypeEnum().notNull(),
    title: t.varchar({ length: 256 }).notNull(),
    message: t.text().notNull(),
    severity: t.varchar({ length: 16 }).notNull().default("medium"),
    entityType: t.varchar({ length: 64 }),
    entityId: t.uuid(),
    isDismissed: t.boolean().default(false),
    dismissedBy: t.uuid(),
    dismissedAt: t.timestamp({ mode: "date", withTimezone: true }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_system_alert_workspace_id").on(table.workspaceId),
    index("idx_alert_type").on(table.alertType),
    index("idx_alert_severity").on(table.severity),
    index("idx_alert_dismissed").on(table.isDismissed),
    index("idx_alert_created").on(table.createdAt),

    workspacePolicy("system_alert"),
  ],
).enableRLS();

// ╔══════════════════════════════════════════════╗
// ║ PHASE 9 — Approvals & Signatures             ║
// ╚══════════════════════════════════════════════╝

export const Approval = pgTable(
  "approval",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    approvalType: approvalTypeEnum().notNull(),
    status: approvalStatusEnum().notNull().default("pending"),
    entityType: t.varchar({ length: 64 }).notNull(),
    entityId: t.uuid().notNull(),
    requestedBy: t
      .uuid()
      .notNull()
      .references(() => UserProfile.id),
    requestedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    resolvedBy: t.uuid().references(() => UserProfile.id),
    resolvedAt: t.timestamp({ mode: "date", withTimezone: true }),
    reason: t.text(),
    metadata: t.jsonb(),
    expiresAt: t.timestamp({ mode: "date", withTimezone: true }),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_approval_workspace_id").on(table.workspaceId),
    index("idx_approval_type").on(table.approvalType),
    index("idx_approval_status").on(table.status),
    index("idx_approval_entity").on(table.entityType, table.entityId),
    index("idx_approval_requested").on(table.requestedBy),
    index("idx_approval_resolved").on(table.resolvedBy),

    workspacePolicy("approval"),
  ],
).enableRLS();

export const Signature = pgTable(
  "signature",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id')::uuid`),
    approvalId: t
      .uuid()
      .notNull()
      .references(() => Approval.id, { onDelete: "cascade" }),
    signedBy: t
      .uuid()
      .notNull()
      .references(() => UserProfile.id),
    role: userRoleEnum().notNull(),
    action: t.varchar({ length: 32 }).notNull(),
    ipAddress: t.varchar({ length: 45 }),
    signedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    // FK covering indexes (migration 007)
    index("idx_signature_workspace_id").on(table.workspaceId),
    index("idx_sig_approval").on(table.approvalId),
    index("idx_sig_signed_by").on(table.signedBy),

    workspacePolicy("signature"),
  ],
).enableRLS();

// ╔══════════════════════════════════════════════╗
// ║ RELATIONS                                    ║
// ╚══════════════════════════════════════════════╝

export const organizationRelations = relations(Organization, ({ many }) => ({
  users: many(UserProfile),
  workspaces: many(Workspace),
}));

export const userProfileRelations = relations(UserProfile, ({ one, many }) => ({
  organization: one(Organization, {
    fields: [UserProfile.organizationId],
    references: [Organization.id],
  }),
  memberships: many(WorkspaceMember),
  sessionActivities: many(UserSessionActivity),
}));

export const permissionRelations = relations(Permission, ({ many }) => ({
  rolePermissions: many(RolePermission),
}));

export const rolePermissionRelations = relations(RolePermission, ({ one }) => ({
  permission: one(Permission, {
    fields: [RolePermission.permissionId],
    references: [Permission.id],
  }),
}));

export const auditLogRelations = relations(AuditLog, ({ one }) => ({
  workspace: one(Workspace, {
    fields: [AuditLog.workspaceId],
    references: [Workspace.id],
  }),
  actor: one(UserProfile, {
    fields: [AuditLog.actorId],
    references: [UserProfile.id],
  }),
}));

export const categoryRelations = relations(Category, ({ one, many }) => ({
  parent: one(Category, {
    fields: [Category.parentId],
    references: [Category.id],
    relationName: "categoryTree",
  }),
  children: many(Category, { relationName: "categoryTree" }),
  products: many(Product),
}));

export const brandRelations = relations(Brand, ({ many }) => ({
  products: many(Product),
}));

export const supplierRelations = relations(Supplier, ({ many }) => ({
  products: many(Product),
}));

export const productRelations = relations(Product, ({ one, many }) => ({
  brand: one(Brand, {
    fields: [Product.brandId],
    references: [Brand.id],
  }),
  category: one(Category, {
    fields: [Product.categoryId],
    references: [Category.id],
  }),
  supplier: one(Supplier, {
    fields: [Product.supplierId],
    references: [Supplier.id],
  }),
  attributes: many(ProductAttribute),
  uomEquivalences: many(ProductUomEquivalence),
  productSuppliers: many(ProductSupplier),
  prices: many(ProductPrice),
}));

export const productAttributeRelations = relations(
  ProductAttribute,
  ({ one }) => ({
    product: one(Product, {
      fields: [ProductAttribute.productId],
      references: [Product.id],
    }),
  }),
);

export const productUomEquivalenceRelations = relations(
  ProductUomEquivalence,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [ProductUomEquivalence.workspaceId],
      references: [Workspace.id],
    }),
    product: one(Product, {
      fields: [ProductUomEquivalence.productId],
      references: [Product.id],
    }),
  }),
);

export const productSupplierRelations = relations(
  ProductSupplier,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [ProductSupplier.workspaceId],
      references: [Workspace.id],
    }),
    product: one(Product, {
      fields: [ProductSupplier.productId],
      references: [Product.id],
    }),
    supplier: one(Supplier, {
      fields: [ProductSupplier.supplierId],
      references: [Supplier.id],
    }),
  }),
);

export const productPriceRelations = relations(ProductPrice, ({ one }) => ({
  product: one(Product, {
    fields: [ProductPrice.productId],
    references: [Product.id],
  }),
}));

// --- Catalog Import relations ---

export const categoryAliasRelations = relations(CategoryAlias, ({ one }) => ({
  category: one(Category, {
    fields: [CategoryAlias.categoryId],
    references: [Category.id],
  }),
}));

export const importSessionRelations = relations(ImportSession, ({ many }) => ({
  rows: many(ImportSessionRow),
}));

export const importSessionRowRelations = relations(
  ImportSessionRow,
  ({ one }) => ({
    session: one(ImportSession, {
      fields: [ImportSessionRow.importSessionId],
      references: [ImportSession.id],
    }),
    resolvedCategory: one(Category, {
      fields: [ImportSessionRow.resolvedCategoryId],
      references: [Category.id],
    }),
    resolvedBrand: one(Brand, {
      fields: [ImportSessionRow.resolvedBrandId],
      references: [Brand.id],
    }),
    resolvedProduct: one(Product, {
      fields: [ImportSessionRow.resolvedProductId],
      references: [Product.id],
    }),
  }),
);

// --- Phase 3 relations ---

export const warehouseRelations = relations(Warehouse, ({ one, many }) => ({
  workspace: one(Workspace, {
    fields: [Warehouse.workspaceId],
    references: [Workspace.id],
  }),
  locations: many(WarehouseLocation),
  stockLedgers: many(StockLedger),
  stockMovements: many(StockMovement),
  inventoryCounts: many(InventoryCount),
}));

export const warehouseLocationRelations = relations(
  WarehouseLocation,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [WarehouseLocation.workspaceId],
      references: [Workspace.id],
    }),
    warehouse: one(Warehouse, {
      fields: [WarehouseLocation.warehouseId],
      references: [Warehouse.id],
    }),
  }),
);

export const stockLedgerRelations = relations(StockLedger, ({ one }) => ({
  product: one(Product, {
    fields: [StockLedger.productId],
    references: [Product.id],
  }),
  warehouse: one(Warehouse, {
    fields: [StockLedger.warehouseId],
    references: [Warehouse.id],
  }),
}));

export const channelAllocationRelations = relations(
  ChannelAllocation,
  ({ one }) => ({
    product: one(Product, {
      fields: [ChannelAllocation.productId],
      references: [Product.id],
    }),
  }),
);

export const stockMovementRelations = relations(StockMovement, ({ one }) => ({
  product: one(Product, {
    fields: [StockMovement.productId],
    references: [Product.id],
  }),
  warehouse: one(Warehouse, {
    fields: [StockMovement.warehouseId],
    references: [Warehouse.id],
  }),
}));

export const inventoryCountRelations = relations(
  InventoryCount,
  ({ one, many }) => ({
    workspace: one(Workspace, {
      fields: [InventoryCount.workspaceId],
      references: [Workspace.id],
    }),
    warehouse: one(Warehouse, {
      fields: [InventoryCount.warehouseId],
      references: [Warehouse.id],
    }),
    items: many(InventoryCountItem),
    discrepancies: many(InventoryDiscrepancy),
  }),
);

export const inventoryCountItemRelations = relations(
  InventoryCountItem,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [InventoryCountItem.workspaceId],
      references: [Workspace.id],
    }),
    count: one(InventoryCount, {
      fields: [InventoryCountItem.countId],
      references: [InventoryCount.id],
    }),
    product: one(Product, {
      fields: [InventoryCountItem.productId],
      references: [Product.id],
    }),
  }),
);

export const inventoryDiscrepancyRelations = relations(
  InventoryDiscrepancy,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [InventoryDiscrepancy.workspaceId],
      references: [Workspace.id],
    }),
    count: one(InventoryCount, {
      fields: [InventoryDiscrepancy.countId],
      references: [InventoryCount.id],
    }),
    product: one(Product, {
      fields: [InventoryDiscrepancy.productId],
      references: [Product.id],
    }),
    resolvedByUser: one(UserProfile, {
      fields: [InventoryDiscrepancy.resolvedBy],
      references: [UserProfile.id],
    }),
  }),
);

export const containerRelations = relations(Container, ({ one, many }) => ({
  supplier: one(Supplier, {
    fields: [Container.supplierId],
    references: [Supplier.id],
  }),
  items: many(ContainerItem),
  documents: many(ContainerDocument),
}));

export const containerItemRelations = relations(ContainerItem, ({ one }) => ({
  container: one(Container, {
    fields: [ContainerItem.containerId],
    references: [Container.id],
  }),
  product: one(Product, {
    fields: [ContainerItem.productId],
    references: [Product.id],
  }),
  suggestedProduct: one(Product, {
    fields: [ContainerItem.suggestedProductId],
    references: [Product.id],
    relationName: "containerSuggestedProduct",
  }),
}));

export const containerDocumentRelations = relations(
  ContainerDocument,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [ContainerDocument.workspaceId],
      references: [Workspace.id],
    }),
    container: one(Container, {
      fields: [ContainerDocument.containerId],
      references: [Container.id],
    }),
    uploadedByUser: one(UserProfile, {
      fields: [ContainerDocument.uploadedBy],
      references: [UserProfile.id],
    }),
  }),
);

export const aiPromptConfigRelations = relations(AiPromptConfig, ({ one }) => ({
  workspace: one(Workspace, {
    fields: [AiPromptConfig.workspaceId],
    references: [Workspace.id],
  }),
}));

// --- Phase 4 relations ---

export const exchangeRateRelations = relations(ExchangeRate, ({ one }) => ({
  workspace: one(Workspace, {
    fields: [ExchangeRate.workspaceId],
    references: [Workspace.id],
  }),
}));

export const priceHistoryRelations = relations(PriceHistory, ({ one }) => ({
  product: one(Product, {
    fields: [PriceHistory.productId],
    references: [Product.id],
  }),
  repricingEvent: one(RepricingEvent, {
    fields: [PriceHistory.repricingEventId],
    references: [RepricingEvent.id],
  }),
}));

export const pricingRuleRelations = relations(PricingRule, ({ one }) => ({
  workspace: one(Workspace, {
    fields: [PricingRule.workspaceId],
    references: [Workspace.id],
  }),
  createdByUser: one(UserProfile, {
    fields: [PricingRule.createdBy],
    references: [UserProfile.id],
  }),
}));

export const repricingEventRelations = relations(
  RepricingEvent,
  ({ one, many }) => ({
    workspace: one(Workspace, {
      fields: [RepricingEvent.workspaceId],
      references: [Workspace.id],
    }),
    priceHistories: many(PriceHistory),
  }),
);

// --- Phase 5 relations ---

export const customerRelations = relations(Customer, ({ one, many }) => ({
  assignedVendor: one(UserProfile, {
    fields: [Customer.assignedVendorId],
    references: [UserProfile.id],
  }),
  addresses: many(CustomerAddress),
  orders: many(SalesOrder),
  quotes: many(Quote),
  receivables: many(AccountReceivable),
}));

export const customerAddressRelations = relations(
  CustomerAddress,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [CustomerAddress.workspaceId],
      references: [Workspace.id],
    }),
    customer: one(Customer, {
      fields: [CustomerAddress.customerId],
      references: [Customer.id],
    }),
  }),
);

export const salesOrderRelations = relations(SalesOrder, ({ one, many }) => ({
  customer: one(Customer, {
    fields: [SalesOrder.customerId],
    references: [Customer.id],
  }),
  items: many(OrderItem),
  payments: many(Payment),
  deliveryNotes: many(DeliveryNote),
  internalInvoices: many(InternalInvoice),
  receivables: many(AccountReceivable),
}));

export const orderItemRelations = relations(OrderItem, ({ one }) => ({
  order: one(SalesOrder, {
    fields: [OrderItem.orderId],
    references: [SalesOrder.id],
  }),
  product: one(Product, {
    fields: [OrderItem.productId],
    references: [Product.id],
  }),
}));

export const paymentRelations = relations(Payment, ({ one, many }) => ({
  order: one(SalesOrder, {
    fields: [Payment.orderId],
    references: [SalesOrder.id],
  }),
  evidences: many(PaymentEvidence),
  allocations: many(PaymentAllocation),
}));

export const paymentEvidenceRelations = relations(
  PaymentEvidence,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [PaymentEvidence.workspaceId],
      references: [Workspace.id],
    }),
    payment: one(Payment, {
      fields: [PaymentEvidence.paymentId],
      references: [Payment.id],
    }),
    uploadedByUser: one(UserProfile, {
      fields: [PaymentEvidence.uploadedBy],
      references: [UserProfile.id],
    }),
  }),
);

export const paymentAllocationRelations = relations(
  PaymentAllocation,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [PaymentAllocation.workspaceId],
      references: [Workspace.id],
    }),
    payment: one(Payment, {
      fields: [PaymentAllocation.paymentId],
      references: [Payment.id],
    }),
    receivable: one(AccountReceivable, {
      fields: [PaymentAllocation.receivableId],
      references: [AccountReceivable.id],
    }),
  }),
);

export const cashClosureRelations = relations(CashClosure, ({ one }) => ({
  workspace: one(Workspace, {
    fields: [CashClosure.workspaceId],
    references: [Workspace.id],
  }),
}));

export const quoteRelations = relations(Quote, ({ one, many }) => ({
  workspace: one(Workspace, {
    fields: [Quote.workspaceId],
    references: [Workspace.id],
  }),
  customer: one(Customer, {
    fields: [Quote.customerId],
    references: [Customer.id],
  }),
  convertedOrder: one(SalesOrder, {
    fields: [Quote.convertedOrderId],
    references: [SalesOrder.id],
  }),
  createdByUser: one(UserProfile, {
    fields: [Quote.createdBy],
    references: [UserProfile.id],
  }),
  items: many(QuoteItem),
}));

export const quoteItemRelations = relations(QuoteItem, ({ one }) => ({
  workspace: one(Workspace, {
    fields: [QuoteItem.workspaceId],
    references: [Workspace.id],
  }),
  quote: one(Quote, {
    fields: [QuoteItem.quoteId],
    references: [Quote.id],
  }),
  product: one(Product, {
    fields: [QuoteItem.productId],
    references: [Product.id],
  }),
}));

export const deliveryNoteRelations = relations(
  DeliveryNote,
  ({ one, many }) => ({
    workspace: one(Workspace, {
      fields: [DeliveryNote.workspaceId],
      references: [Workspace.id],
    }),
    order: one(SalesOrder, {
      fields: [DeliveryNote.orderId],
      references: [SalesOrder.id],
    }),
    createdByUser: one(UserProfile, {
      fields: [DeliveryNote.createdBy],
      references: [UserProfile.id],
    }),
    items: many(DeliveryNoteItem),
  }),
);

export const deliveryNoteItemRelations = relations(
  DeliveryNoteItem,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [DeliveryNoteItem.workspaceId],
      references: [Workspace.id],
    }),
    deliveryNote: one(DeliveryNote, {
      fields: [DeliveryNoteItem.deliveryNoteId],
      references: [DeliveryNote.id],
    }),
    product: one(Product, {
      fields: [DeliveryNoteItem.productId],
      references: [Product.id],
    }),
  }),
);

export const internalInvoiceRelations = relations(
  InternalInvoice,
  ({ one, many }) => ({
    workspace: one(Workspace, {
      fields: [InternalInvoice.workspaceId],
      references: [Workspace.id],
    }),
    order: one(SalesOrder, {
      fields: [InternalInvoice.orderId],
      references: [SalesOrder.id],
    }),
    customer: one(Customer, {
      fields: [InternalInvoice.customerId],
      references: [Customer.id],
    }),
    createdByUser: one(UserProfile, {
      fields: [InternalInvoice.createdBy],
      references: [UserProfile.id],
    }),
    items: many(InternalInvoiceItem),
  }),
);

export const internalInvoiceItemRelations = relations(
  InternalInvoiceItem,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [InternalInvoiceItem.workspaceId],
      references: [Workspace.id],
    }),
    invoice: one(InternalInvoice, {
      fields: [InternalInvoiceItem.invoiceId],
      references: [InternalInvoice.id],
    }),
    product: one(Product, {
      fields: [InternalInvoiceItem.productId],
      references: [Product.id],
    }),
  }),
);

export const creditNoteRelations = relations(CreditNote, ({ one, many }) => ({
  workspace: one(Workspace, {
    fields: [CreditNote.workspaceId],
    references: [Workspace.id],
  }),
  order: one(SalesOrder, {
    fields: [CreditNote.orderId],
    references: [SalesOrder.id],
  }),
  internalInvoice: one(InternalInvoice, {
    fields: [CreditNote.internalInvoiceId],
    references: [InternalInvoice.id],
  }),
  customer: one(Customer, {
    fields: [CreditNote.customerId],
    references: [Customer.id],
  }),
  warehouse: one(Warehouse, {
    fields: [CreditNote.warehouseId],
    references: [Warehouse.id],
  }),
  requestedByUser: one(UserProfile, {
    fields: [CreditNote.requestedBy],
    references: [UserProfile.id],
  }),
  approvedByUser: one(UserProfile, {
    fields: [CreditNote.approvedBy],
    references: [UserProfile.id],
  }),
  items: many(CreditNoteItem),
}));

export const creditNoteItemRelations = relations(CreditNoteItem, ({ one }) => ({
  workspace: one(Workspace, {
    fields: [CreditNoteItem.workspaceId],
    references: [Workspace.id],
  }),
  creditNote: one(CreditNote, {
    fields: [CreditNoteItem.creditNoteId],
    references: [CreditNote.id],
  }),
  product: one(Product, {
    fields: [CreditNoteItem.productId],
    references: [Product.id],
  }),
}));

export const legalEntityRelations = relations(LegalEntity, ({ one, many }) => ({
  workspace: one(Workspace, {
    fields: [LegalEntity.workspaceId],
    references: [Workspace.id],
  }),
  branches: many(Branch),
  fiscalDocuments: many(FiscalDocument),
}));

export const branchRelations = relations(Branch, ({ one, many }) => ({
  workspace: one(Workspace, {
    fields: [Branch.workspaceId],
    references: [Workspace.id],
  }),
  legalEntity: one(LegalEntity, {
    fields: [Branch.legalEntityId],
    references: [LegalEntity.id],
  }),
  defaultWarehouse: one(Warehouse, {
    fields: [Branch.defaultWarehouseId],
    references: [Warehouse.id],
  }),
  fiscalDocuments: many(FiscalDocument),
}));

export const fiscalDocumentRelations = relations(FiscalDocument, ({ one }) => ({
  workspace: one(Workspace, {
    fields: [FiscalDocument.workspaceId],
    references: [Workspace.id],
  }),
  legalEntity: one(LegalEntity, {
    fields: [FiscalDocument.legalEntityId],
    references: [LegalEntity.id],
  }),
  branch: one(Branch, {
    fields: [FiscalDocument.branchId],
    references: [Branch.id],
  }),
  order: one(SalesOrder, {
    fields: [FiscalDocument.orderId],
    references: [SalesOrder.id],
  }),
  internalInvoice: one(InternalInvoice, {
    fields: [FiscalDocument.internalInvoiceId],
    references: [InternalInvoice.id],
  }),
  creditNote: one(CreditNote, {
    fields: [FiscalDocument.creditNoteId],
    references: [CreditNote.id],
  }),
  customer: one(Customer, {
    fields: [FiscalDocument.customerId],
    references: [Customer.id],
  }),
  issuedByUser: one(UserProfile, {
    fields: [FiscalDocument.issuedBy],
    references: [UserProfile.id],
  }),
}));

// --- Phase 6 relations ---

export const vendorCommissionRelations = relations(
  VendorCommission,
  ({ one }) => ({
    vendor: one(UserProfile, {
      fields: [VendorCommission.vendorId],
      references: [UserProfile.id],
    }),
    order: one(SalesOrder, {
      fields: [VendorCommission.orderId],
      references: [SalesOrder.id],
    }),
  }),
);

export const accountReceivableRelations = relations(
  AccountReceivable,
  ({ one, many }) => ({
    customer: one(Customer, {
      fields: [AccountReceivable.customerId],
      references: [Customer.id],
    }),
    order: one(SalesOrder, {
      fields: [AccountReceivable.orderId],
      references: [SalesOrder.id],
    }),
    installments: many(ArInstallment),
    allocations: many(PaymentAllocation),
  }),
);

export const arInstallmentRelations = relations(ArInstallment, ({ one }) => ({
  workspace: one(Workspace, {
    fields: [ArInstallment.workspaceId],
    references: [Workspace.id],
  }),
  receivable: one(AccountReceivable, {
    fields: [ArInstallment.receivableId],
    references: [AccountReceivable.id],
  }),
}));

// --- Phase 7 relations ---

export const mlListingRelations = relations(MlListing, ({ one, many }) => ({
  product: one(Product, {
    fields: [MlListing.productId],
    references: [Product.id],
  }),
  orders: many(MlOrder),
}));

export const mlOrderRelations = relations(MlOrder, ({ one, many }) => ({
  listing: one(MlListing, {
    fields: [MlOrder.mlListingId],
    references: [MlListing.id],
  }),
  salesOrder: one(SalesOrder, {
    fields: [MlOrder.salesOrderId],
    references: [SalesOrder.id],
  }),
  events: many(MercadolibreOrderEvent),
}));

export const integrationLogRelations = relations(IntegrationLog, ({ one }) => ({
  workspace: one(Workspace, {
    fields: [IntegrationLog.workspaceId],
    references: [Workspace.id],
  }),
}));

export const mercadolibreAccountRelations = relations(
  MercadolibreAccount,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [MercadolibreAccount.workspaceId],
      references: [Workspace.id],
    }),
  }),
);

export const mercadolibreOrderEventRelations = relations(
  MercadolibreOrderEvent,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [MercadolibreOrderEvent.workspaceId],
      references: [Workspace.id],
    }),
    mlOrder: one(MlOrder, {
      fields: [MercadolibreOrderEvent.mlOrderId],
      references: [MlOrder.id],
    }),
  }),
);

export const integrationFailureRelations = relations(
  IntegrationFailure,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [IntegrationFailure.workspaceId],
      references: [Workspace.id],
    }),
    resolvedByUser: one(UserProfile, {
      fields: [IntegrationFailure.resolvedBy],
      references: [UserProfile.id],
    }),
  }),
);

// --- Phase 8 relations ---

export const systemAlertRelations = relations(SystemAlert, ({ one }) => ({
  workspace: one(Workspace, {
    fields: [SystemAlert.workspaceId],
    references: [Workspace.id],
  }),
}));

// --- Phase 9 relations ---

export const approvalRelations = relations(Approval, ({ one, many }) => ({
  requestedByUser: one(UserProfile, {
    fields: [Approval.requestedBy],
    references: [UserProfile.id],
    relationName: "approvalRequester",
  }),
  resolvedByUser: one(UserProfile, {
    fields: [Approval.resolvedBy],
    references: [UserProfile.id],
    relationName: "approvalResolver",
  }),
  signatures: many(Signature),
}));

export const signatureRelations = relations(Signature, ({ one }) => ({
  approval: one(Approval, {
    fields: [Signature.approvalId],
    references: [Approval.id],
  }),
  user: one(UserProfile, {
    fields: [Signature.signedBy],
    references: [UserProfile.id],
  }),
}));

// --- Multi-tenancy relations ---

export const workspaceRelations = relations(Workspace, ({ one, many }) => ({
  organization: one(Organization, {
    fields: [Workspace.organizationId],
    references: [Organization.id],
  }),
  members: many(WorkspaceMember),
  modules: many(WorkspaceModule),
  profile: one(WorkspaceProfile, {
    fields: [Workspace.id],
    references: [WorkspaceProfile.workspaceId],
  }),
  quota: one(WorkspaceQuota, {
    fields: [Workspace.id],
    references: [WorkspaceQuota.workspaceId],
  }),
  sequences: many(DocumentSequence),
  notificationBuckets: many(NotificationBucket),
}));

export const workspaceMemberRelations = relations(
  WorkspaceMember,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [WorkspaceMember.workspaceId],
      references: [Workspace.id],
    }),
    user: one(UserProfile, {
      fields: [WorkspaceMember.userId],
      references: [UserProfile.id],
    }),
  }),
);

export const workspaceModuleRelations = relations(
  WorkspaceModule,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [WorkspaceModule.workspaceId],
      references: [Workspace.id],
    }),
  }),
);

export const workspaceQuotaRelations = relations(WorkspaceQuota, ({ one }) => ({
  workspace: one(Workspace, {
    fields: [WorkspaceQuota.workspaceId],
    references: [Workspace.id],
  }),
}));

export const workspaceProfileRelations = relations(
  WorkspaceProfile,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [WorkspaceProfile.workspaceId],
      references: [Workspace.id],
    }),
  }),
);

export const documentSequenceRelations = relations(
  DocumentSequence,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [DocumentSequence.workspaceId],
      references: [Workspace.id],
    }),
  }),
);

export const notificationBucketRelations = relations(
  NotificationBucket,
  ({ one, many }) => ({
    workspace: one(Workspace, {
      fields: [NotificationBucket.workspaceId],
      references: [Workspace.id],
    }),
    assignees: many(NotificationBucketAssignee),
    routingRules: many(NotificationRoutingRule),
  }),
);

export const notificationBucketAssigneeRelations = relations(
  NotificationBucketAssignee,
  ({ one }) => ({
    bucket: one(NotificationBucket, {
      fields: [NotificationBucketAssignee.bucketId],
      references: [NotificationBucket.id],
    }),
    member: one(WorkspaceMember, {
      fields: [NotificationBucketAssignee.memberId],
      references: [WorkspaceMember.id],
    }),
  }),
);

export const notificationRoutingRuleRelations = relations(
  NotificationRoutingRule,
  ({ one }) => ({
    bucket: one(NotificationBucket, {
      fields: [NotificationRoutingRule.bucketId],
      references: [NotificationBucket.id],
    }),
  }),
);

// ╔══════════════════════════════════════════════╗
// ║ RATE LIMITING (migration 019)               ║
// ╚══════════════════════════════════════════════╝

/**
 * Sliding-window request counters shared by every server instance
 * (internal plan F6). One row per key per window, not per
 * request. RLS is enabled with no policy on purpose: this is infrastructure,
 * not workspace data, so only roles that bypass RLS (postgres, service_role)
 * reach it — `app_user` cannot read another tenant's counters because it
 * cannot read the table at all.
 */
export const RateLimitBucket = pgTable(
  "rate_limit_bucket",
  (t) => ({
    key: t.text().notNull(),
    windowStart: t.timestamp({ mode: "date", withTimezone: true }).notNull(),
    count: t.integer().notNull().default(1),
    expiresAt: t.timestamp({ mode: "date", withTimezone: true }).notNull(),
  }),
  (table) => [
    primaryKey({ columns: [table.key, table.windowStart] }),
    index("idx_rate_limit_bucket_expires").on(table.expiresAt),
  ],
).enableRLS();

/** Hard blocks applied after repeated authentication failures (F6.3). */
export const RateLimitLockout = pgTable(
  "rate_limit_lockout",
  (t) => ({
    key: t.text().notNull().primaryKey(),
    lockedUntil: t.timestamp({ mode: "date", withTimezone: true }).notNull(),
    reason: t.text(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [index("idx_rate_limit_lockout_until").on(table.lockedUntil)],
).enableRLS();

// ╔══════════════════════════════════════════════╗
// ║ SESSION ACTIVITY (migration 020)            ║
// ╚══════════════════════════════════════════════╝

/**
 * Server-verified last-activity timestamp per JWT `session_id`
 * (internal plan F7.1). RLS enabled, no policy: only
 * postgres/service_role reach it, same as the rate-limit tables — it is
 * checked before `SET LOCAL ROLE app_user`.
 */
export const UserSessionActivity = pgTable(
  "user_session_activity",
  (t) => ({
    sessionId: t.uuid().notNull().primaryKey(),
    userId: t.uuid().notNull(),
    lastSeenAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    index("idx_user_session_activity_user").on(table.userId),
    index("idx_user_session_activity_last_seen").on(table.lastSeenAt),
  ],
).enableRLS();

export const userSessionActivityRelations = relations(
  UserSessionActivity,
  ({ one }) => ({
    user: one(UserProfile, {
      fields: [UserSessionActivity.userId],
      references: [UserProfile.id],
    }),
  }),
);

// ╔══════════════════════════════════════════════╗
// ║ TYPE EXPORTS                                ║
// ╚══════════════════════════════════════════════╝

export type WorkspaceSelect = typeof Workspace.$inferSelect;
export type WorkspaceInsert = typeof Workspace.$inferInsert;
export type WorkspaceMemberSelect = typeof WorkspaceMember.$inferSelect;
export type WorkspaceMemberInsert = typeof WorkspaceMember.$inferInsert;
export type WorkspaceModuleSelect = typeof WorkspaceModule.$inferSelect;
export type WorkspaceModuleInsert = typeof WorkspaceModule.$inferInsert;
export type WorkspaceQuotaSelect = typeof WorkspaceQuota.$inferSelect;
export type WorkspaceQuotaInsert = typeof WorkspaceQuota.$inferInsert;
export type WorkspaceProfileSelect = typeof WorkspaceProfile.$inferSelect;
export type WorkspaceProfileInsert = typeof WorkspaceProfile.$inferInsert;
export type DocumentSequenceSelect = typeof DocumentSequence.$inferSelect;
export type NotificationBucketSelect = typeof NotificationBucket.$inferSelect;

// ╔══════════════════════════════════════════════╗
// ║ PHASE 9 — RAG System (pgvector)              ║
// ╚══════════════════════════════════════════════╝

export const ragDocumentTypeEnum = pgEnum("rag_document_type", [
  "packing_list",
  "commercial_invoice",
  "fiscal_invoice",
  "delivery_note",
  "inventory_sheet",
  "catalog_sheet",
  "bill_of_lading",
  "customs_declaration",
  "purchase_invoice",
  "payment_proof",
  "contract",
  "price_list",
  "general_document",
]);

export const ragDocumentStatusEnum = pgEnum("rag_document_status", [
  "pending",
  "processing",
  "indexed",
  "failed",
]);

/**
 * Master table for ingested commercial documents (packing lists, invoices, etc.)
 */
export const ragDocuments = pgTable(
  "rag_documents",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    documentType: ragDocumentTypeEnum().notNull(),
    documentNumber: t.varchar({ length: 64 }),
    title: t.varchar({ length: 256 }).notNull(),
    fileUrl: t.text(),
    fileName: t.varchar({ length: 256 }),
    fileSha256: t.varchar({ length: 64 }),
    mimeType: t.varchar({ length: 128 }),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }),
    pageCount: t.integer(),
    sourceModule: t.varchar({ length: 64 }),
    sourceEntityId: t.uuid(),
    embeddingModel: t
      .varchar({ length: 64 })
      .notNull()
      .default("gemini-embedding-001:1536"),
    allowedRoles: t.text().array(),
    restrictedVendorId: t.uuid(),
    status: ragDocumentStatusEnum().notNull().default("pending"),
    metadata: t.jsonb().notNull().default({}),
    tokenCount: t.integer().notNull().default(0),
    chunkCount: t.integer().notNull().default(0),
    errorMessage: t.text(),
    createdBy: t.uuid().references(() => UserProfile.id),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdateFn(() => sql`now()`)
      .notNull(),
  }),
  (table) => [
    unique("uq_rag_documents_id_ws").on(table.id, table.workspaceId),
    index("idx_rag_documents_workspace_id").on(table.workspaceId),
    index("idx_rag_documents_type").on(table.documentType),
    index("idx_rag_documents_status").on(table.status),
    index("idx_rag_documents_created_by").on(table.createdBy),
    index("idx_rag_documents_ws_vendor").on(
      table.workspaceId,
      table.restrictedVendorId,
    ),
    workspacePolicy("rag_documents"),
  ],
).enableRLS();

export const tsvector = customType<{ data: string; driverData: string }>({
  dataType() {
    return "tsvector";
  },
});

const RAG_CHUNK_SEARCH_TSV_SQL =
  "setweight(to_tsvector('simple', coalesce(section_title, '')), 'A') || setweight(to_tsvector('spanish', coalesce(content, '')), 'B') || setweight(to_tsvector('simple', coalesce(content, '')), 'C')";

const PRODUCT_EMBEDDING_SEARCH_TSV_SQL =
  "setweight(to_tsvector('spanish', coalesce(search_document, '')), 'A') || setweight(to_tsvector('simple', coalesce(search_document, '')), 'B')";

/**
 * Hierarchical chunks and vector embeddings (1536 dims) for semantic + lexical retrieval.
 */
export const ragDocumentChunks = pgTable(
  "rag_document_chunks",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    documentId: t.uuid().notNull(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    parentChunkId: t
      .uuid()
      .references((): AnyPgColumn => ragDocumentChunks.id, {
        onDelete: "cascade",
      }),
    pageNumber: t.integer(),
    sectionTitle: t.varchar({ length: 256 }),
    allowedRoles: t.text().array(),
    restrictedVendorId: t.uuid(),
    embeddingModel: t
      .varchar({ length: 64 })
      .notNull()
      .default("gemini-embedding-001:1536"),
    chunkIndex: t.integer().notNull(),
    chunkType: t.varchar({ length: 64 }).notNull().default("document_summary"),
    content: t.text().notNull(),
    metadata: t.jsonb().notNull().default({}),
    tokenCount: t.integer(),
    embedding: vector("embedding", { dimensions: 1536 }).notNull(),
    /** Generated full-text tsvector (migration 040); never written by the app. */
    searchTsv: tsvector("search_tsv").generatedAlwaysAs(
      sql.raw(RAG_CHUNK_SEARCH_TSV_SQL),
    ),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdateFn(() => sql`now()`)
      .notNull(),
  }),
  (table) => [
    foreignKey({
      columns: [table.documentId, table.workspaceId],
      foreignColumns: [ragDocuments.id, ragDocuments.workspaceId],
      name: "rag_document_chunks_doc_ws_fkey",
    }).onDelete("cascade"),
    index("idx_rag_document_chunks_doc_ws").on(
      table.documentId,
      table.workspaceId,
    ),
    index("idx_rag_document_chunks_workspace_id").on(table.workspaceId),
    index("idx_rag_document_chunks_document_id").on(table.documentId),
    index("idx_rag_document_chunks_parent_id").on(table.parentChunkId),
    index("idx_rag_document_chunks_ws_vendor").on(
      table.workspaceId,
      table.restrictedVendorId,
    ),
    index("idx_rag_document_chunks_metadata").using("gin", table.metadata),
    index("idx_rag_document_chunks_embedding")
      .using("hnsw", table.embedding.op("vector_cosine_ops"))
      .with({ m: 16, ef_construction: 64 }),
    workspacePolicy("rag_document_chunks"),
  ],
).enableRLS();

export const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

/**
 * Cryptographic PII Vault for AES-256-GCM encrypted sensitive entity values
 * associated with surrogate tokens in RAG chunks and documents.
 */
export const ragPiiVault = pgTable(
  "rag_pii_vault",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    documentId: t.uuid().notNull(),
    surrogateToken: t.varchar({ length: 128 }).notNull(),
    entityType: t.varchar({ length: 32 }).notNull(),
    encryptedValue: bytea("encrypted_value").notNull(),
    keyFingerprint: t.varchar({ length: 64 }).notNull(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    foreignKey({
      columns: [table.documentId, table.workspaceId],
      foreignColumns: [ragDocuments.id, ragDocuments.workspaceId],
      name: "rag_pii_vault_doc_ws_fkey",
    }).onDelete("cascade"),
    unique("uq_rag_pii_vault_token").on(
      table.workspaceId,
      table.documentId,
      table.surrogateToken,
    ),
    index("idx_rag_pii_vault_doc_ws").on(table.documentId, table.workspaceId),
    index("idx_rag_pii_vault_workspace_id").on(table.workspaceId),
    workspacePolicy("rag_pii_vault"),
  ],
).enableRLS();

export const ragDocumentsRelations = relations(
  ragDocuments,
  ({ one, many }) => ({
    workspace: one(Workspace, {
      fields: [ragDocuments.workspaceId],
      references: [Workspace.id],
    }),
    author: one(UserProfile, {
      fields: [ragDocuments.createdBy],
      references: [UserProfile.id],
    }),
    chunks: many(ragDocumentChunks),
    piiVaultEntries: many(ragPiiVault),
  }),
);

export const ragDocumentChunksRelations = relations(
  ragDocumentChunks,
  ({ one }) => ({
    document: one(ragDocuments, {
      fields: [ragDocumentChunks.documentId],
      references: [ragDocuments.id],
    }),
    workspace: one(Workspace, {
      fields: [ragDocumentChunks.workspaceId],
      references: [Workspace.id],
    }),
  }),
);

export const ragPiiVaultRelations = relations(ragPiiVault, ({ one }) => ({
  document: one(ragDocuments, {
    fields: [ragPiiVault.documentId],
    references: [ragDocuments.id],
  }),
  workspace: one(Workspace, {
    fields: [ragPiiVault.workspaceId],
    references: [Workspace.id],
  }),
}));

/**
 * Append-only WORM cryptographic audit log for RAG operations (search, ingest,
 * delete, guardrail_violation) with per-workspace SHA-256 hash chaining (migration 036).
 */
export const ragAuditLog = pgTable(
  "rag_audit_log",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id)
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    userId: t.uuid().references(() => UserProfile.id),
    operationType: t.varchar({ length: 32 }).notNull(),
    queryText: t.text(),
    promptTemplateHash: t.varchar({ length: 64 }).notNull().default(""),
    retrievedChunkIds: t
      .uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    outputHash: t.varchar({ length: 64 }).notNull().default(""),
    metadata: t.jsonb().notNull().default({}),
    latencyMs: t.integer().notNull().default(0),
    tokenUsage: t
      .jsonb()
      .notNull()
      .default({ prompt: 0, completion: 0, total: 0 }),
    // Assigned by trg_rag_audit_log_chain (BEFORE INSERT) under workspace advisory lock
    seq: t.bigint({ mode: "number" }),
    prevHash: t.text(),
    payloadHash: t.text(),
    chainHash: t.text(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_rag_audit_log_seq").on(table.seq),
    index("idx_rag_audit_log_workspace_seq").on(table.workspaceId, table.seq),
    index("idx_rag_audit_log_workspace_created").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("idx_rag_audit_log_user_id").on(table.userId),
    pgPolicy("rag_audit_log_workspace_select", {
      as: "permissive",
      for: "select",
      to: appUserRole,
      using: sql`workspace_id = (select current_setting('app.workspace_id', true))::uuid`,
    }),
    pgPolicy("rag_audit_log_workspace_insert", {
      as: "permissive",
      for: "insert",
      to: appUserRole,
      withCheck: sql`workspace_id = (select current_setting('app.workspace_id', true))::uuid`,
    }),
  ],
).enableRLS();

export const ragAuditLogRelations = relations(ragAuditLog, ({ one }) => ({
  workspace: one(Workspace, {
    fields: [ragAuditLog.workspaceId],
    references: [Workspace.id],
  }),
  user: one(UserProfile, {
    fields: [ragAuditLog.userId],
    references: [UserProfile.id],
  }),
}));

/**
 * Learned per-workspace / per-supplier spreadsheet header & transformation profiles
 * enabling 0-ms Zero-Template imports on recurring supplier formats (migration 037).
 */
export const ImportTemplateProfile = pgTable(
  "import_template_profile",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    supplierId: t.uuid(),
    targetDomain: t.varchar({ length: 32 }).notNull(),
    profileName: t.varchar({ length: 128 }).notNull(),
    headerFingerprint: t.varchar({ length: 64 }).notNull(),
    sampleHeaders: t.jsonb().notNull().default([]),
    columnMapping: t.jsonb().notNull().default({}),
    transformRules: t.jsonb().notNull().default({}),
    hitCount: t.integer().notNull().default(1),
    createdBy: t.uuid().references(() => UserProfile.id, {
      onDelete: "set null",
    }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdateFn(() => sql`now()`)
      .notNull(),
  }),
  (table) => [
    foreignKey({
      columns: [table.supplierId, table.workspaceId],
      foreignColumns: [Supplier.id, Supplier.workspaceId],
      name: "import_template_profile_supplier_ws_fkey",
    }),
    unique("uq_import_template_profile_fingerprint").on(
      table.workspaceId,
      table.targetDomain,
      table.headerFingerprint,
    ),
    index("idx_import_template_profile_workspace_id").on(table.workspaceId),
    index("idx_import_template_profile_supplier_ws").on(
      table.supplierId,
      table.workspaceId,
    ),
    index("idx_import_template_profile_created_by").on(table.createdBy),
    workspacePolicy("import_template_profile"),
  ],
).enableRLS();

export const importTemplateProfileRelations = relations(
  ImportTemplateProfile,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [ImportTemplateProfile.workspaceId],
      references: [Workspace.id],
    }),
    supplier: one(Supplier, {
      fields: [ImportTemplateProfile.supplierId],
      references: [Supplier.id],
    }),
    author: one(UserProfile, {
      fields: [ImportTemplateProfile.createdBy],
      references: [UserProfile.id],
    }),
  }),
);

/**
 * 1:1 multi-tenant cosine-normalized 1536-dim semantic vector index for catalog products
 * with content_hash delta tracking and HNSW cosine similarity indexing (migration 038).
 */
export const ProductEmbedding = pgTable(
  "product_embedding",
  (t) => ({
    productId: t.uuid().notNull().primaryKey(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    contentHash: t.varchar({ length: 64 }).notNull(),
    searchDocument: t.text().notNull(),
    embeddingModel: t
      .varchar({ length: 64 })
      .notNull()
      .default("gemini-embedding-001:1536"),
    embedding: vector("embedding", { dimensions: 1536 }).notNull(),
    /** Generated full-text tsvector (migration 040); never written by the app. */
    searchTsv: tsvector("search_tsv").generatedAlwaysAs(
      sql.raw(PRODUCT_EMBEDDING_SEARCH_TSV_SQL),
    ),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdateFn(() => sql`now()`)
      .notNull(),
  }),
  (table) => [
    foreignKey({
      columns: [table.productId, table.workspaceId],
      foreignColumns: [Product.id, Product.workspaceId],
      name: "product_embedding_prod_ws_fkey",
    }).onDelete("cascade"),
    index("idx_product_embedding_prod_ws").on(
      table.productId,
      table.workspaceId,
    ),
    index("idx_product_embedding_workspace_id").on(table.workspaceId),
    index("idx_product_embedding_hnsw")
      .using("hnsw", table.embedding.op("vector_cosine_ops"))
      .with({ m: 16, ef_construction: 64 }),
    workspacePolicy("product_embedding"),
  ],
).enableRLS();

export const productEmbeddingRelations = relations(
  ProductEmbedding,
  ({ one }) => ({
    product: one(Product, {
      fields: [ProductEmbedding.productId],
      references: [Product.id],
    }),
    workspace: one(Workspace, {
      fields: [ProductEmbedding.workspaceId],
      references: [Workspace.id],
    }),
  }),
);

export type RagDocumentSelect = typeof ragDocuments.$inferSelect;
export type RagDocumentInsert = typeof ragDocuments.$inferInsert;
export type RagDocumentChunkSelect = typeof ragDocumentChunks.$inferSelect;
export type RagDocumentChunkInsert = typeof ragDocumentChunks.$inferInsert;
export type RagPiiVaultSelect = typeof ragPiiVault.$inferSelect;
export type RagPiiVaultInsert = typeof ragPiiVault.$inferInsert;
export type RagAuditLogSelect = typeof ragAuditLog.$inferSelect;
export type RagAuditLogInsert = typeof ragAuditLog.$inferInsert;
export type ImportTemplateProfileSelect =
  typeof ImportTemplateProfile.$inferSelect;
export type ImportTemplateProfileInsert =
  typeof ImportTemplateProfile.$inferInsert;
export type ProductEmbeddingSelect = typeof ProductEmbedding.$inferSelect;
export type ProductEmbeddingInsert = typeof ProductEmbedding.$inferInsert;

// ╔════════════════════════════════════════════════════════════════╗
// ║ PUBLIC ONBOARDING, COMMERCIAL LEADS & EMAIL OUTBOX (mig. 039) ║
// ╚════════════════════════════════════════════════════════════════╝

export const leadStatusEnum = pgEnum("lead_status", [
  "new",
  "contacted",
  "qualified",
  "converted",
  "archived",
]);

export const leadIntentEnum = pgEnum("lead_intent", [
  "diagnosis",
  "plan_starter",
  "plan_pro",
  "plan_enterprise",
  "workspace_upgrade",
  "general",
]);

export const emailOutboxStatusEnum = pgEnum("email_outbox_status", [
  "queued_no_provider",
  "sent",
  "failed",
]);

/**
 * Commercial inbound inquiries from `/contacto` and in-app Starter -> Pro /
 * Enterprise upgrade requests. RLS enabled with NO `app_user` policy
 * (default-deny for tenant transactions): only `postgres` and `service_role`
 * read or write leads, so the founder reviews them directly in Supabase Studio
 * while tenants can never read external commercial leads.
 */
export const CommercialLead = pgTable(
  "commercial_lead",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    status: leadStatusEnum().notNull().default("new"),
    intent: leadIntentEnum().notNull().default("diagnosis"),
    fullName: t.varchar({ length: 160 }).notNull(),
    email: t.varchar({ length: 256 }).notNull(),
    phone: t.varchar({ length: 40 }),
    companyName: t.varchar({ length: 256 }).notNull(),
    rif: t.varchar({ length: 32 }),
    teamSize: t.varchar({ length: 32 }),
    approxSkus: t.varchar({ length: 32 }),
    currentTools: t.varchar({ length: 128 }),
    message: t.text(),
    sourcePath: t.varchar({ length: 256 }),
    sourceContext: t.varchar({ length: 128 }),
    utmSource: t.varchar({ length: 128 }),
    utmMedium: t.varchar({ length: 128 }),
    utmCampaign: t.varchar({ length: 128 }),
    workspaceId: t.uuid().references(() => Workspace.id, {
      onDelete: "set null",
    }),
    userId: t.uuid().references(() => UserProfile.id, {
      onDelete: "set null",
    }),
    ipHash: t.varchar({ length: 64 }),
    emailDeliveryStatus: emailOutboxStatusEnum()
      .notNull()
      .default("queued_no_provider"),
    ownerNotes: t.text(),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdateFn(() => sql`now()`)
      .notNull(),
  }),
  (table) => [
    index("idx_commercial_lead_status_created").on(
      table.status,
      table.createdAt,
    ),
    index("idx_commercial_lead_workspace_id").on(table.workspaceId),
    index("idx_commercial_lead_user_id").on(table.userId),
    index("idx_commercial_lead_email").on(table.email),
  ],
).enableRLS();

/**
 * Transactional outbound email ledger for Resend REST dispatch + zero-config
 * `queued_no_provider` mode before corporate email DNS/keys are configured.
 * Auth OTP tokens are never stored in `payloadMeta`. RLS enabled with no
 * `app_user` policy (infrastructure table).
 */
export const EmailOutbox = pgTable(
  "email_outbox",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    category: t.varchar({ length: 64 }).notNull(),
    recipientEmail: t.varchar({ length: 256 }).notNull(),
    subject: t.varchar({ length: 256 }).notNull(),
    idempotencyKey: t.varchar({ length: 256 }).notNull(),
    status: emailOutboxStatusEnum().notNull().default("queued_no_provider"),
    providerMessageId: t.varchar({ length: 128 }),
    lastError: t.text(),
    payloadMeta: t.jsonb().notNull().default({}),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    sentAt: t.timestamp({ mode: "date", withTimezone: true }),
  }),
  (table) => [
    unique("uq_email_outbox_idempotency_key").on(table.idempotencyKey),
    index("idx_email_outbox_status_created").on(table.status, table.createdAt),
    index("idx_email_outbox_recipient").on(table.recipientEmail),
  ],
).enableRLS();

export const commercialLeadRelations = relations(CommercialLead, ({ one }) => ({
  workspace: one(Workspace, {
    fields: [CommercialLead.workspaceId],
    references: [Workspace.id],
  }),
  user: one(UserProfile, {
    fields: [CommercialLead.userId],
    references: [UserProfile.id],
  }),
}));

export type CommercialLeadSelect = typeof CommercialLead.$inferSelect;
export type CommercialLeadInsert = typeof CommercialLead.$inferInsert;
export type EmailOutboxSelect = typeof EmailOutbox.$inferSelect;
export type EmailOutboxInsert = typeof EmailOutbox.$inferInsert;

// ╔════════════════════════════════════════════════════════════════════════╗
// ║ UNIVERSAL IDP, DUAL-PATH RAG ITEMS, DURABLE QUEUE & CUSTOMER 360° CRM  ║
// ║ (migrations 040–043)                                                   ║
// ╚════════════════════════════════════════════════════════════════════════╝

export const ragDocumentItems = pgTable(
  "rag_document_items",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    documentId: t.uuid().notNull(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    lineNumber: t.integer().notNull(),
    pageNumber: t.integer(),
    sku: t.varchar({ length: 64 }),
    barcode: t.varchar({ length: 128 }),
    description: t.varchar({ length: 512 }).notNull(),
    descriptionEs: t.varchar({ length: 512 }),
    quantity: t
      .numeric({ precision: 14, scale: 4, mode: "number" })
      .notNull()
      .default(0),
    uom: t.varchar({ length: 32 }),
    bultos: t.integer(),
    unidPerCaja: t.numeric({ precision: 14, scale: 4, mode: "number" }),
    unitPriceOriginal: t.numeric({ precision: 14, scale: 4, mode: "number" }),
    currency: t.varchar({ length: 8 }).notNull().default("USD"),
    exchangeRateToUsd: t
      .numeric({ precision: 18, scale: 6, mode: "number" })
      .notNull()
      .default(1),
    unitPriceUsd: t.numeric({ precision: 14, scale: 4, mode: "number" }),
    lineTotalUsd: t.numeric({ precision: 14, scale: 2, mode: "number" }),
    weightKg: t.numeric({ precision: 14, scale: 4, mode: "number" }),
    volumeCbm: t.numeric({ precision: 14, scale: 4, mode: "number" }),
    hsCode: t.varchar({ length: 32 }),
    confidence: t
      .numeric({ precision: 5, scale: 4, mode: "number" })
      .notNull()
      .default(0.85),
    mathVerified: t.boolean().notNull().default(true),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    foreignKey({
      columns: [table.documentId, table.workspaceId],
      foreignColumns: [ragDocuments.id, ragDocuments.workspaceId],
      name: "rag_document_items_doc_ws_fkey",
    }).onDelete("cascade"),
    index("idx_rag_document_items_doc_ws").on(
      table.documentId,
      table.workspaceId,
    ),
    index("idx_rag_document_items_workspace_id").on(table.workspaceId),
    index("idx_rag_document_items_ws_sku").on(table.workspaceId, table.sku),
    workspacePolicy("rag_document_items"),
  ],
).enableRLS();

export const documentIngestionJob = pgTable(
  "document_ingestion_job",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    documentId: t.uuid(),
    storagePath: t.text().notNull(),
    fileName: t.varchar({ length: 256 }).notNull(),
    mimeType: t.varchar({ length: 128 }).notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" })
      .notNull()
      .default(0),
    fileSha256: t.varchar({ length: 64 }),
    documentType: ragDocumentTypeEnum().notNull().default("general_document"),
    sourceModule: t.varchar({ length: 64 }).notNull().default("documents_hub"),
    sourceEntityId: t.uuid(),
    status: t.varchar({ length: 24 }).notNull().default("queued"),
    stage: t.varchar({ length: 64 }).notNull().default("queued"),
    totalUnits: t.integer().notNull().default(1),
    processedUnits: t.integer().notNull().default(0),
    attemptCount: t.integer().notNull().default(0),
    lockedUntil: t.timestamp({ mode: "date", withTimezone: true }),
    errorMessage: t.text(),
    payload: t.jsonb().notNull().default({}),
    createdBy: t.uuid().references(() => UserProfile.id, {
      onDelete: "set null",
    }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdateFn(() => sql`now()`)
      .notNull(),
  }),
  (table) => [
    foreignKey({
      columns: [table.documentId, table.workspaceId],
      foreignColumns: [ragDocuments.id, ragDocuments.workspaceId],
      name: "document_ingestion_job_doc_ws_fkey",
    }).onDelete("cascade"),
    index("idx_doc_ingestion_job_workspace_id").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("idx_doc_ingestion_job_doc_ws").on(
      table.documentId,
      table.workspaceId,
    ),
    index("idx_doc_ingestion_job_created_by").on(table.createdBy),
    workspacePolicy("document_ingestion_job"),
  ],
).enableRLS();

export const CustomerMarketingProfile = pgTable(
  "customer_marketing_profile",
  (t) => ({
    customerId: t.uuid().notNull().primaryKey(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    emailConsent: t.boolean().notNull().default(false),
    emailConsentedAt: t.timestamp({ mode: "date", withTimezone: true }),
    whatsappConsent: t.boolean().notNull().default(false),
    whatsappConsentedAt: t.timestamp({ mode: "date", withTimezone: true }),
    adsMatchConsent: t.boolean().notNull().default(false),
    adsMatchConsentedAt: t.timestamp({ mode: "date", withTimezone: true }),
    consentSource: t.varchar({ length: 64 }),
    preferredChannel: t.varchar({ length: 32 }),
    acquisitionSource: t.varchar({ length: 64 }),
    commercialNotes: t.text(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdateFn(() => sql`now()`)
      .notNull(),
  }),
  (table) => [
    foreignKey({
      columns: [table.customerId, table.workspaceId],
      foreignColumns: [Customer.id, Customer.workspaceId],
      name: "customer_marketing_profile_cust_ws_fkey",
    }).onDelete("cascade"),
    index("idx_customer_marketing_profile_cust_ws").on(
      table.customerId,
      table.workspaceId,
    ),
    index("idx_customer_marketing_profile_workspace_id").on(table.workspaceId),
    workspacePolicy("customer_marketing_profile"),
  ],
).enableRLS();

export const CustomerConsentEvent = pgTable(
  "customer_consent_event",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    customerId: t.uuid().notNull(),
    channel: t.varchar({ length: 24 }).notNull(),
    previousStatus: t.varchar({ length: 24 }),
    newStatus: t.varchar({ length: 24 }).notNull(),
    source: t.varchar({ length: 64 }).notNull().default("crm_manual"),
    legalBasis: t.varchar({ length: 128 }).notNull().default("explicit_opt_in"),
    actorUserId: t.uuid().references(() => UserProfile.id, {
      onDelete: "set null",
    }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    foreignKey({
      columns: [table.customerId, table.workspaceId],
      foreignColumns: [Customer.id, Customer.workspaceId],
      name: "customer_consent_event_cust_ws_fkey",
    }).onDelete("cascade"),
    index("idx_customer_consent_event_cust_ws").on(
      table.customerId,
      table.workspaceId,
      table.createdAt,
    ),
    index("idx_customer_consent_event_workspace_id").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("idx_customer_consent_event_actor").on(table.actorUserId),
    pgPolicy("customer_consent_event_workspace_select", {
      as: "permissive",
      for: "select",
      to: appUserRole,
      using: sql`workspace_id = (select current_setting('app.workspace_id', true))::uuid`,
    }),
    pgPolicy("customer_consent_event_workspace_insert", {
      as: "permissive",
      for: "insert",
      to: appUserRole,
      withCheck: sql`workspace_id = (select current_setting('app.workspace_id', true))::uuid`,
    }),
  ],
).enableRLS();

export const MarketingSuppression = pgTable(
  "marketing_suppression",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    channel: t.varchar({ length: 24 }).notNull(),
    normalizedDestination: t.varchar({ length: 256 }).notNull(),
    reason: t.varchar({ length: 64 }).notNull().default("manual_suppression"),
    createdBy: t.uuid().references(() => UserProfile.id, {
      onDelete: "set null",
    }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_marketing_suppression_dest").on(
      table.workspaceId,
      table.channel,
      table.normalizedDestination,
    ),
    index("idx_marketing_suppression_workspace_id").on(table.workspaceId),
    index("idx_marketing_suppression_created_by").on(table.createdBy),
    workspacePolicy("marketing_suppression"),
  ],
).enableRLS();

export const CustomerTag = pgTable(
  "customer_tag",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    name: t.varchar({ length: 64 }).notNull(),
    slug: t.varchar({ length: 64 }).notNull(),
    tone: t.varchar({ length: 24 }).notNull().default("neutral"),
    createdBy: t.uuid().references(() => UserProfile.id, {
      onDelete: "set null",
    }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_customer_tag_id_ws").on(table.id, table.workspaceId),
    unique("uq_customer_tag_ws_slug").on(table.workspaceId, table.slug),
    index("idx_customer_tag_workspace_id").on(table.workspaceId),
    index("idx_customer_tag_created_by").on(table.createdBy),
    workspacePolicy("customer_tag"),
  ],
).enableRLS();

export const CustomerTagAssignment = pgTable(
  "customer_tag_assignment",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    customerId: t.uuid().notNull(),
    tagId: t.uuid().notNull(),
    assignedBy: t.uuid().references(() => UserProfile.id, {
      onDelete: "set null",
    }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    unique("uq_customer_tag_assignment").on(
      table.workspaceId,
      table.customerId,
      table.tagId,
    ),
    foreignKey({
      columns: [table.customerId, table.workspaceId],
      foreignColumns: [Customer.id, Customer.workspaceId],
      name: "customer_tag_assignment_cust_ws_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.tagId, table.workspaceId],
      foreignColumns: [CustomerTag.id, CustomerTag.workspaceId],
      name: "customer_tag_assignment_tag_ws_fkey",
    }).onDelete("cascade"),
    index("idx_customer_tag_assignment_cust_ws").on(
      table.customerId,
      table.workspaceId,
    ),
    index("idx_customer_tag_assignment_tag_ws").on(
      table.tagId,
      table.workspaceId,
    ),
    index("idx_customer_tag_assignment_workspace_id").on(table.workspaceId),
    index("idx_customer_tag_assignment_assigned_by").on(table.assignedBy),
    workspacePolicy("customer_tag_assignment"),
  ],
).enableRLS();

export const CustomerIntelligenceSnapshot = pgTable(
  "customer_intelligence_snapshot",
  (t) => ({
    customerId: t.uuid().notNull().primaryKey(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    cohortClass: t.varchar({ length: 24 }).notNull().default("b2c_retail"),
    netLtvUsd: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    aovUsd: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    completedOrdersCount: t.integer().notNull().default(0),
    invoicedCount: t.integer().notNull().default(0),
    firstOrderAt: t.timestamp({ mode: "date", withTimezone: true }),
    lastOrderAt: t.timestamp({ mode: "date", withTimezone: true }),
    daysSinceLastOrder: t.integer(),
    avgInterpurchaseDays: t.numeric({
      precision: 10,
      scale: 2,
      mode: "number",
    }),
    rfmRecency: smallint("rfm_recency").notNull().default(1),
    rfmFrequency: smallint("rfm_frequency").notNull().default(1),
    rfmMonetary: smallint("rfm_monetary").notNull().default(1),
    rfmTier: t.varchar({ length: 32 }).notNull().default("hibernating"),
    creditGate: t
      .varchar({ length: 32 })
      .notNull()
      .default("cash_prepaid_only"),
    topCategoryIds: t
      .uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    topBrandIds: t
      .uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    topProductIds: t
      .uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    computedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
  }),
  (table) => [
    foreignKey({
      columns: [table.customerId, table.workspaceId],
      foreignColumns: [Customer.id, Customer.workspaceId],
      name: "customer_intelligence_snapshot_cust_ws_fkey",
    }).onDelete("cascade"),
    index("idx_customer_intel_snapshot_cust_ws").on(
      table.customerId,
      table.workspaceId,
    ),
    index("idx_customer_intel_snapshot_ws_tier").on(
      table.workspaceId,
      table.cohortClass,
      table.rfmTier,
    ),
    index("idx_customer_intel_snapshot_ws_ltv").on(
      table.workspaceId,
      table.netLtvUsd,
    ),
    workspacePolicy("customer_intelligence_snapshot"),
  ],
).enableRLS();

export const MarketingSegment = pgTable(
  "marketing_segment",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    name: t.varchar({ length: 128 }).notNull(),
    description: t.varchar({ length: 512 }),
    filterDefinition: t.jsonb().notNull().default({}),
    isSystemPreset: t.boolean().notNull().default(false),
    cachedMemberCount: t.integer().notNull().default(0),
    createdBy: t.uuid().references(() => UserProfile.id, {
      onDelete: "set null",
    }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdateFn(() => sql`now()`)
      .notNull(),
  }),
  (table) => [
    unique("uq_marketing_segment_id_ws").on(table.id, table.workspaceId),
    index("idx_marketing_segment_workspace_id").on(
      table.workspaceId,
      table.updatedAt,
    ),
    index("idx_marketing_segment_created_by").on(table.createdBy),
    workspacePolicy("marketing_segment"),
  ],
).enableRLS();

export const MarketingCampaign = pgTable(
  "marketing_campaign",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    code: t.varchar({ length: 32 }).notNull(),
    name: t.varchar({ length: 160 }).notNull(),
    objective: t
      .varchar({ length: 64 })
      .notNull()
      .default("general_commercial"),
    segmentId: t.uuid(),
    targetContainerId: t.uuid().references(() => Container.id, {
      onDelete: "set null",
    }),
    filterSnapshot: t.jsonb().notNull().default({}),
    status: t.varchar({ length: 24 }).notNull().default("active"),
    memberCount: t.integer().notNull().default(0),
    attributedOrdersCount: t.integer().notNull().default(0),
    attributedRevenueUsd: t
      .numeric({ precision: 14, scale: 2, mode: "number" })
      .notNull()
      .default(0),
    notes: t.text(),
    createdBy: t.uuid().references(() => UserProfile.id, {
      onDelete: "set null",
    }),
    createdAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdateFn(() => sql`now()`)
      .notNull(),
  }),
  (table) => [
    unique("uq_marketing_campaign_id_ws").on(table.id, table.workspaceId),
    unique("uq_marketing_campaign_ws_code").on(table.workspaceId, table.code),
    foreignKey({
      columns: [table.segmentId, table.workspaceId],
      foreignColumns: [MarketingSegment.id, MarketingSegment.workspaceId],
      name: "marketing_campaign_segment_ws_fkey",
    }).onDelete("set null"),
    index("idx_marketing_campaign_workspace_id").on(
      table.workspaceId,
      table.createdAt,
    ),
    index("idx_marketing_campaign_segment_ws").on(
      table.segmentId,
      table.workspaceId,
    ),
    index("idx_marketing_campaign_target_container").on(
      table.targetContainerId,
    ),
    index("idx_marketing_campaign_created_by").on(table.createdBy),
    workspacePolicy("marketing_campaign"),
  ],
).enableRLS();

export const MarketingCampaignMember = pgTable(
  "marketing_campaign_member",
  (t) => ({
    id: t.uuid().notNull().primaryKey().defaultRandom(),
    workspaceId: t
      .uuid()
      .notNull()
      .references(() => Workspace.id, { onDelete: "cascade" })
      .default(sql`current_setting('app.workspace_id', true)::uuid`),
    campaignId: t.uuid().notNull(),
    customerId: t.uuid().notNull(),
    actionStatus: t.varchar({ length: 24 }).notNull().default("pending"),
    assignedVendorId: t.uuid().references(() => UserProfile.id, {
      onDelete: "set null",
    }),
    recommendedProductIds: t
      .uuid()
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    convertedQuoteId: t.uuid().references(() => Quote.id, {
      onDelete: "set null",
    }),
    convertedOrderId: t.uuid().references(() => SalesOrder.id, {
      onDelete: "set null",
    }),
    notes: t.text(),
    updatedAt: t
      .timestamp({ mode: "date", withTimezone: true })
      .defaultNow()
      .$onUpdateFn(() => sql`now()`)
      .notNull(),
  }),
  (table) => [
    unique("uq_marketing_campaign_member").on(
      table.workspaceId,
      table.campaignId,
      table.customerId,
    ),
    foreignKey({
      columns: [table.campaignId, table.workspaceId],
      foreignColumns: [MarketingCampaign.id, MarketingCampaign.workspaceId],
      name: "marketing_campaign_member_camp_ws_fkey",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.customerId, table.workspaceId],
      foreignColumns: [Customer.id, Customer.workspaceId],
      name: "marketing_campaign_member_cust_ws_fkey",
    }).onDelete("cascade"),
    index("idx_marketing_campaign_member_camp_ws").on(
      table.campaignId,
      table.workspaceId,
    ),
    index("idx_marketing_campaign_member_cust_ws").on(
      table.customerId,
      table.workspaceId,
    ),
    index("idx_marketing_campaign_member_workspace_id").on(table.workspaceId),
    index("idx_marketing_campaign_member_vendor").on(table.assignedVendorId),
    index("idx_marketing_campaign_member_quote").on(table.convertedQuoteId),
    index("idx_marketing_campaign_member_order").on(table.convertedOrderId),
    workspacePolicy("marketing_campaign_member"),
  ],
).enableRLS();

export const ragDocumentItemsRelations = relations(
  ragDocumentItems,
  ({ one }) => ({
    document: one(ragDocuments, {
      fields: [ragDocumentItems.documentId, ragDocumentItems.workspaceId],
      references: [ragDocuments.id, ragDocuments.workspaceId],
    }),
    workspace: one(Workspace, {
      fields: [ragDocumentItems.workspaceId],
      references: [Workspace.id],
    }),
  }),
);

export const documentIngestionJobRelations = relations(
  documentIngestionJob,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [documentIngestionJob.workspaceId],
      references: [Workspace.id],
    }),
    document: one(ragDocuments, {
      fields: [
        documentIngestionJob.documentId,
        documentIngestionJob.workspaceId,
      ],
      references: [ragDocuments.id, ragDocuments.workspaceId],
    }),
    creator: one(UserProfile, {
      fields: [documentIngestionJob.createdBy],
      references: [UserProfile.id],
    }),
  }),
);

export const customerMarketingProfileRelations = relations(
  CustomerMarketingProfile,
  ({ one }) => ({
    customer: one(Customer, {
      fields: [
        CustomerMarketingProfile.customerId,
        CustomerMarketingProfile.workspaceId,
      ],
      references: [Customer.id, Customer.workspaceId],
    }),
    workspace: one(Workspace, {
      fields: [CustomerMarketingProfile.workspaceId],
      references: [Workspace.id],
    }),
  }),
);

export const customerConsentEventRelations = relations(
  CustomerConsentEvent,
  ({ one }) => ({
    customer: one(Customer, {
      fields: [
        CustomerConsentEvent.customerId,
        CustomerConsentEvent.workspaceId,
      ],
      references: [Customer.id, Customer.workspaceId],
    }),
    workspace: one(Workspace, {
      fields: [CustomerConsentEvent.workspaceId],
      references: [Workspace.id],
    }),
    actor: one(UserProfile, {
      fields: [CustomerConsentEvent.actorUserId],
      references: [UserProfile.id],
    }),
  }),
);

export const marketingSuppressionRelations = relations(
  MarketingSuppression,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [MarketingSuppression.workspaceId],
      references: [Workspace.id],
    }),
    creator: one(UserProfile, {
      fields: [MarketingSuppression.createdBy],
      references: [UserProfile.id],
    }),
  }),
);

export const customerTagRelations = relations(CustomerTag, ({ one, many }) => ({
  workspace: one(Workspace, {
    fields: [CustomerTag.workspaceId],
    references: [Workspace.id],
  }),
  assignments: many(CustomerTagAssignment),
}));

export const customerTagAssignmentRelations = relations(
  CustomerTagAssignment,
  ({ one }) => ({
    customer: one(Customer, {
      fields: [
        CustomerTagAssignment.customerId,
        CustomerTagAssignment.workspaceId,
      ],
      references: [Customer.id, Customer.workspaceId],
    }),
    tag: one(CustomerTag, {
      fields: [CustomerTagAssignment.tagId, CustomerTagAssignment.workspaceId],
      references: [CustomerTag.id, CustomerTag.workspaceId],
    }),
    workspace: one(Workspace, {
      fields: [CustomerTagAssignment.workspaceId],
      references: [Workspace.id],
    }),
    assignedByUser: one(UserProfile, {
      fields: [CustomerTagAssignment.assignedBy],
      references: [UserProfile.id],
    }),
  }),
);

export const customerIntelligenceSnapshotRelations = relations(
  CustomerIntelligenceSnapshot,
  ({ one }) => ({
    customer: one(Customer, {
      fields: [
        CustomerIntelligenceSnapshot.customerId,
        CustomerIntelligenceSnapshot.workspaceId,
      ],
      references: [Customer.id, Customer.workspaceId],
    }),
    workspace: one(Workspace, {
      fields: [CustomerIntelligenceSnapshot.workspaceId],
      references: [Workspace.id],
    }),
  }),
);

export const marketingSegmentRelations = relations(
  MarketingSegment,
  ({ one, many }) => ({
    workspace: one(Workspace, {
      fields: [MarketingSegment.workspaceId],
      references: [Workspace.id],
    }),
    creator: one(UserProfile, {
      fields: [MarketingSegment.createdBy],
      references: [UserProfile.id],
    }),
    campaigns: many(MarketingCampaign),
  }),
);

export const marketingCampaignRelations = relations(
  MarketingCampaign,
  ({ one, many }) => ({
    workspace: one(Workspace, {
      fields: [MarketingCampaign.workspaceId],
      references: [Workspace.id],
    }),
    segment: one(MarketingSegment, {
      fields: [MarketingCampaign.segmentId, MarketingCampaign.workspaceId],
      references: [MarketingSegment.id, MarketingSegment.workspaceId],
    }),
    targetContainer: one(Container, {
      fields: [MarketingCampaign.targetContainerId],
      references: [Container.id],
    }),
    creator: one(UserProfile, {
      fields: [MarketingCampaign.createdBy],
      references: [UserProfile.id],
    }),
    members: many(MarketingCampaignMember),
  }),
);

export const marketingCampaignMemberRelations = relations(
  MarketingCampaignMember,
  ({ one }) => ({
    workspace: one(Workspace, {
      fields: [MarketingCampaignMember.workspaceId],
      references: [Workspace.id],
    }),
    campaign: one(MarketingCampaign, {
      fields: [
        MarketingCampaignMember.campaignId,
        MarketingCampaignMember.workspaceId,
      ],
      references: [MarketingCampaign.id, MarketingCampaign.workspaceId],
    }),
    customer: one(Customer, {
      fields: [
        MarketingCampaignMember.customerId,
        MarketingCampaignMember.workspaceId,
      ],
      references: [Customer.id, Customer.workspaceId],
    }),
    assignedVendor: one(UserProfile, {
      fields: [MarketingCampaignMember.assignedVendorId],
      references: [UserProfile.id],
    }),
    convertedQuote: one(Quote, {
      fields: [MarketingCampaignMember.convertedQuoteId],
      references: [Quote.id],
    }),
    convertedOrder: one(SalesOrder, {
      fields: [MarketingCampaignMember.convertedOrderId],
      references: [SalesOrder.id],
    }),
  }),
);

export type RagDocumentItemSelect = typeof ragDocumentItems.$inferSelect;
export type RagDocumentItemInsert = typeof ragDocumentItems.$inferInsert;
export type DocumentIngestionJobSelect =
  typeof documentIngestionJob.$inferSelect;
export type DocumentIngestionJobInsert =
  typeof documentIngestionJob.$inferInsert;
export type CustomerMarketingProfileSelect =
  typeof CustomerMarketingProfile.$inferSelect;
export type CustomerMarketingProfileInsert =
  typeof CustomerMarketingProfile.$inferInsert;
export type CustomerConsentEventSelect =
  typeof CustomerConsentEvent.$inferSelect;
export type CustomerConsentEventInsert =
  typeof CustomerConsentEvent.$inferInsert;
export type MarketingSegmentSelect = typeof MarketingSegment.$inferSelect;
export type MarketingCampaignSelect = typeof MarketingCampaign.$inferSelect;
export type MarketingCampaignMemberSelect =
  typeof MarketingCampaignMember.$inferSelect;
