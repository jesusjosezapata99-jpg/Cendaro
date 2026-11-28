/**
 * Cendaro — Sales Router
 *
 * Customers, orders, order items.
 * PRD §14-17: sales channels, order flow, customer management.
 */
import { TRPCError } from "@trpc/server";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  lte,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod/v4";

import type { getDb } from "@cendaro/db/client";
import {
  AuditLog,
  Customer,
  CustomerAddress,
  customerTypeEnum,
  DeliveryNote,
  DeliveryNoteItem,
  InternalInvoice,
  InternalInvoiceItem,
  OrderItem,
  orderStatusEnum,
  Payment,
  paymentMethodEnum,
  Product,
  salesChannelEnum,
  SalesOrder,
} from "@cendaro/db/schema";
import {
  addMoney,
  can,
  createCustomerSchema,
  customerMarketingConsentInputSchema,
  fiscalPersonKey,
  isFiscalInvoiceReady,
  lineTotal,
  MONEY_EPSILON,
  normalizeFiscalId,
  orderTotals,
  PAYMENT_TERMS,
  recordCustomerConsentInputSchema,
  subtractMoney,
  updateCustomerSchema,
} from "@cendaro/validators";

import type { WorkspaceMembership } from "../trpc";
import {
  applyCustomerMarketingConsent,
  getCustomer360Dossier,
} from "../services/crm/customer-intelligence";
import {
  applyStockLifecycle,
  assertOrderTransition,
  attributeOrderToCampaignIfPresent,
  cancelInternalInvoiceOnReversal,
  createCommercialOrder,
  ensureInternalInvoiceForOrder,
  isRevertingStatus,
  settleReceivableOnReversal,
} from "../services/order-lifecycle";
import { isOrderPricingWithinPolicy } from "../services/pricing-policy";
import {
  createTRPCRouter,
  wsPermissionProcedure,
  wsReadPermissionProcedure,
} from "../trpc";
import { logAudit } from "./audit";
import { isUniqueViolation } from "./db-errors";
import {
  addPaymentInputSchema,
  createClosureInputSchema,
  executeAddPayment,
  executeComputeDailyClosureTotals,
  executeCreateClosure,
  executeListClosures,
  executeListPayments,
  executeOpenShift,
  executeReviewClosure,
  executeValidatePayment,
  openShiftInputSchema,
} from "./payments";
import { escapeLike } from "./search";
import {
  assertVendorCustomer,
  createdByVendor,
  vendorScopeId,
} from "./vendor-scope";

type SalesDb = ReturnType<typeof getDb>;

/**
 * Finds a workspace customer that is the same person as this identification
 * (same document, or a natural person's cédula ⇄ personal RIF), using the
 * person_key column whose unique index (migration 014) also closes the race.
 */
async function findCustomerByFiscalId(
  db: SalesDb,
  workspaceId: string,
  identification: string,
  excludeId?: string,
): Promise<
  { id: string; name: string; identification: string | null } | undefined
> {
  const [existing] = await db
    .select({
      id: Customer.id,
      name: Customer.name,
      identification: Customer.identification,
    })
    .from(Customer)
    .where(
      and(
        eq(Customer.workspaceId, workspaceId),
        eq(Customer.personKey, fiscalPersonKey(identification)),
        excludeId ? ne(Customer.id, excludeId) : undefined,
      ),
    )
    .limit(1);
  return existing;
}

/** True when an update sets a credit limit or term different from the stored one. */
function changesCredit(
  input: { creditLimit?: number; creditDays?: number },
  current: { creditLimit: number | null; creditDays: number | null },
): boolean {
  const limitChanged =
    input.creditLimit !== undefined &&
    input.creditLimit !== (current.creditLimit ?? 0);
  const daysChanged =
    input.creditDays !== undefined &&
    input.creditDays !== (current.creditDays ?? 0);
  return limitChanged || daysChanged;
}

function blankToNull(value: string | undefined): string | null {
  return value === undefined || value === "" ? null : value;
}

function duplicateCustomerError(identification: string, name?: string) {
  return new TRPCError({
    code: "CONFLICT",
    message: name
      ? `Ya existe un cliente registrado con ${identification}: ${name}. Búscalo en la lista de clientes.`
      : `Ya existe un cliente registrado con ${identification}. Búscalo en la lista de clientes.`,
  });
}

interface SalesWriteContext {
  db: SalesDb;
  user: { id: string };
  workspace: WorkspaceMembership;
}

type SalesOrderRow = typeof SalesOrder.$inferSelect;

/**
 * SENIAT: an invoice issued to a registered buyer must carry their name, a
 * valid RIF / cédula / passport and domicilio fiscal. Orders without a
 * customer are sold to "Consumidor Final" and skip this check.
 */
async function assertInvoiceReadyBuyer(
  ctx: SalesWriteContext,
  customerId: string,
): Promise<{
  name: string;
  identification: string | null;
  address: string | null;
}> {
  const [buyer] = await ctx.db
    .select({
      name: Customer.name,
      identification: Customer.identification,
      address: Customer.address,
    })
    .from(Customer)
    .where(
      and(
        eq(Customer.id, customerId),
        eq(Customer.workspaceId, ctx.workspace.workspaceId),
      ),
    )
    .limit(1);
  if (!buyer || !isFiscalInvoiceReady(buyer)) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "El cliente no tiene los datos fiscales que exige el SENIAT (documento válido y domicilio fiscal). Actualiza la ficha del cliente antes de facturar.",
    });
  }
  return buyer;
}

/**
 * A POS sale: cart lines plus the payments that cover them. Amounts are in
 * USD; `amountBs` only records what the cashier received in bolívares.
 */
export const posCheckoutInputSchema = z.object({
  idempotencyKey: z.string().uuid().optional(),
  customerId: z.string().uuid().optional(),
  campaignId: z.string().uuid().optional(),
  marketingConsent: customerMarketingConsentInputSchema.optional(),
  notes: z.string().trim().max(500).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        quantity: z.number().int().positive(),
        unitPrice: z.number().nonnegative(),
        discount: z.number().nonnegative().default(0),
      }),
    )
    .min(1, "El ticket está vacío")
    .max(200),
  payments: z
    .array(
      z.object({
        method: z.enum(paymentMethodEnum.enumValues),
        amount: z.number().positive(),
        currency: z.enum(["USD", "VES"]),
        amountBs: z.number().nonnegative().optional(),
        reference: z.string().trim().max(128).optional(),
        bankName: z.string().trim().max(128).optional(),
      }),
    )
    .min(1, "Registra al menos un pago")
    .max(20),
});
export type PosCheckoutInput = z.infer<typeof posCheckoutInputSchema>;

type PosPaymentInput = PosCheckoutInput["payments"][number];

/** A payment as stored: `amount` is what the sale kept, `received` what was handed over. */
interface RecordedPosPayment extends PosPaymentInput {
  received: number;
}

/**
 * Change (vuelto) can only come out of cash. It is taken from the cash
 * payments, last one first, so each stored payment amount — and the order's
 * totalPaid — is the money the sale actually kept, which is what cash closure
 * and the sales reconciliation report count. A cash payment consumed entirely
 * by the change is not stored.
 */
function settleChange(
  payments: PosPaymentInput[],
  overpaid: number,
): RecordedPosPayment[] {
  const recorded = payments.map((p) => ({ ...p, received: p.amount }));
  let change = Math.max(0, overpaid);
  if (change <= MONEY_EPSILON) return recorded;

  const cashReceived = addMoney(
    ...recorded.filter((p) => p.method === "cash").map((p) => p.amount),
  );
  if (change > cashReceived + MONEY_EPSILON) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Solo se puede dar vuelto de pagos en efectivo: ajusta los montos de tarjeta, transferencia, pago móvil o Zelle al total de la venta",
    });
  }

  const settled = [...recorded];
  for (let i = settled.length - 1; i >= 0 && change > 0; i--) {
    const payment = settled[i];
    if (payment?.method !== "cash") continue;
    const taken = Math.min(payment.amount, change);
    settled[i] = { ...payment, amount: payment.amount - taken };
    change -= taken;
  }
  return settled.filter((p) => p.amount > MONEY_EPSILON);
}

function paymentNote(p: RecordedPosPayment): string {
  if (p.currency === "VES" && p.amountBs !== undefined) {
    return `Pago POS (Bs ${p.amountBs.toFixed(2)})`;
  }
  const change = p.received - p.amount;
  return change > MONEY_EPSILON
    ? `Pago POS (recibido $${p.received.toFixed(2)}, vuelto $${change.toFixed(2)})`
    : `Pago POS ($${p.amount.toFixed(2)})`;
}

export const listOrdersInputSchema = z.object({
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).default(0),
  cursor: z.number().int().min(0).nullish(),
  customerId: z.string().uuid().optional(),
  search: z.string().max(256).optional(),
  status: z.enum(orderStatusEnum.enumValues).optional(),
  statuses: z.array(z.enum(orderStatusEnum.enumValues)).optional(),
  channel: z.enum(salesChannelEnum.enumValues).optional(),
  channels: z.array(z.enum(salesChannelEnum.enumValues)).optional(),
  dateFrom: z.string().datetime().or(z.date()).optional(),
  dateTo: z.string().datetime().or(z.date()).optional(),
  sort: z
    .enum([
      "createdAt:asc",
      "createdAt:desc",
      "total:asc",
      "total:desc",
      "orderNumber:asc",
      "orderNumber:desc",
    ])
    .optional(),
});
export type ListOrdersInput = z.infer<typeof listOrdersInputSchema>;

export const salesRouter = createTRPCRouter({
  // ─── Customers (PRD §17) ─────────────────────

  listCustomers: wsReadPermissionProcedure("customers", "read")
    .input(
      z.object({
        limit: z.number().int().min(1).max(100).default(25),
        offset: z.number().int().min(0).default(0),
        /** Offset supplied by useInfiniteQuery; takes precedence over `offset`. */
        cursor: z.number().int().min(0).nullish(),
        customerType: z.enum(customerTypeEnum.enumValues).optional(),
        /** Name, legal name, phone or RIF/cédula (with or without dashes). */
        search: z.string().trim().max(64).optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const conditions = [eq(Customer.workspaceId, ctx.workspace.workspaceId)];
      const vendorId = vendorScopeId(ctx);
      if (vendorId) {
        conditions.push(eq(Customer.assignedVendorId, vendorId));
      }
      if (input.customerType) {
        conditions.push(eq(Customer.customerType, input.customerType));
      }
      if (input.search) {
        const pattern = `%${escapeLike(input.search)}%`;
        const compactId = input.search.toUpperCase().replace(/[^A-Z0-9]/g, "");
        const searchCondition = or(
          ilike(Customer.name, pattern),
          ilike(Customer.legalName, pattern),
          ilike(Customer.phone, pattern),
          ilike(Customer.email, pattern),
          ilike(Customer.identification, pattern),
          compactId
            ? sql`upper(regexp_replace(${Customer.identification}, '[^A-Za-z0-9]', '', 'g')) LIKE ${`%${compactId}%`}`
            : undefined,
        );
        if (searchCondition) conditions.push(searchCondition);
      }
      return ctx.db
        .select({
          id: Customer.id,
          name: Customer.name,
          legalName: Customer.legalName,
          identification: Customer.identification,
          address: Customer.address,
          customerType: Customer.customerType,
          phone: Customer.phone,
          phone2: Customer.phone2,
          email: Customer.email,
          notes: Customer.notes,
          assignedVendorId: Customer.assignedVendorId,
          creditLimit: Customer.creditLimit,
          createdAt: Customer.createdAt,
        })
        .from(Customer)
        .where(and(...conditions))
        .orderBy(Customer.name, Customer.id)
        .limit(input.limit)
        .offset(input.cursor ?? input.offset);
    }),

  /** Directory totals, computed over every customer the caller can see. */
  customerStats: wsReadPermissionProcedure("customers", "read").query(
    async ({ ctx }) => {
      const vendorId = vendorScopeId(ctx);
      const rows = await ctx.db
        .select({
          customerType: Customer.customerType,
          count: sql<number>`count(*)::int`,
          withCredit: sql<number>`count(*) filter (where ${Customer.creditLimit} > 0)::int`,
          creditTotal: sql<number>`coalesce(sum(${Customer.creditLimit}), 0)::float8`,
        })
        .from(Customer)
        .where(
          and(
            eq(Customer.workspaceId, ctx.workspace.workspaceId),
            vendorId ? eq(Customer.assignedVendorId, vendorId) : undefined,
          ),
        )
        .groupBy(Customer.customerType);

      const byType: Partial<
        Record<(typeof rows)[number]["customerType"], number>
      > = {};
      let total = 0;
      let withCredit = 0;
      let creditTotal = 0;
      for (const row of rows) {
        byType[row.customerType] = Number(row.count);
        total += Number(row.count);
        withCredit += Number(row.withCredit);
        creditTotal += Number(row.creditTotal);
      }
      return { total, withCredit, creditTotal, byType };
    },
  ),

  customerById: wsReadPermissionProcedure("customers", "read")
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const vendorId = vendorScopeId(ctx);
      const [customer] = await ctx.db
        .select()
        .from(Customer)
        .where(
          and(
            eq(Customer.id, input.id),
            eq(Customer.workspaceId, ctx.workspace.workspaceId),
            vendorId ? eq(Customer.assignedVendorId, vendorId) : undefined,
          ),
        )
        .limit(1);
      if (!customer) return null;

      const addresses = await ctx.db
        .select()
        .from(CustomerAddress)
        .where(
          and(
            eq(CustomerAddress.customerId, customer.id),
            eq(CustomerAddress.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .orderBy(
          desc(CustomerAddress.isDefault),
          desc(CustomerAddress.createdAt),
        );

      return { ...customer, addresses };
    }),

  /**
   * Complete post-sale Customer 360° dossier: Net LTV, Dual-RFM, `creditGate`,
   * issued invoices, purchased products with replenishment velocity, orders,
   * payments, and WORM marketing consent audit trail.
   */
  customer360ById: wsReadPermissionProcedure("customers", "read")
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const role = ctx.workspace.role;
      return getCustomer360Dossier(ctx.db, {
        workspaceId: ctx.workspace.workspaceId,
        customerId: input.id,
        vendorId: vendorScopeId(ctx),
        canReadReceivables: can(role, "receivables", "read"),
        canReadOrders: can(role, "orders", "read"),
        canReadPayments: can(role, "payments", "read"),
      });
    }),

  recordCustomerConsent: wsPermissionProcedure("customers", "update")
    .input(recordCustomerConsentInputSchema)
    .mutation(async ({ ctx, input }) => {
      const vendorId = vendorScopeId(ctx);
      const [cust] = await ctx.db
        .select({ id: Customer.id })
        .from(Customer)
        .where(
          and(
            eq(Customer.id, input.customerId),
            eq(Customer.workspaceId, ctx.workspace.workspaceId),
            vendorId ? eq(Customer.assignedVendorId, vendorId) : undefined,
          ),
        )
        .limit(1);
      if (!cust) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Cliente no encontrado",
        });
      }
      const optedIn = input.status === "opted_in";
      await applyCustomerMarketingConsent(ctx.db, {
        workspaceId: ctx.workspace.workspaceId,
        customerId: input.customerId,
        actorId: ctx.user.id,
        consent: {
          ...(input.channel === "email" ? { emailConsent: optedIn } : {}),
          ...(input.channel === "whatsapp" ? { whatsappConsent: optedIn } : {}),
          ...(input.channel === "ads_match"
            ? { adsMatchConsent: optedIn }
            : {}),
          consentSource: input.source,
        },
      });
      return { ok: true };
    }),

  addCustomerAddress: wsPermissionProcedure("customers", "update")
    .input(
      z.object({
        customerId: z.string().uuid(),
        label: z.string().min(1).max(64).default("Sucursal"),
        addressLine: z.string().min(3).max(512),
        city: z.string().max(128).optional(),
        state: z.string().max(128).optional(),
        isDefault: z.boolean().default(false),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [customer] = await ctx.db
        .select({ id: Customer.id })
        .from(Customer)
        .where(
          and(
            eq(Customer.id, input.customerId),
            eq(Customer.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1);

      if (!customer) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Cliente no encontrado en este workspace",
        });
      }

      const [addr] = await ctx.db
        .insert(CustomerAddress)
        .values({
          workspaceId: ctx.workspace.workspaceId,
          customerId: input.customerId,
          label: input.label,
          addressLine: input.addressLine,
          city: input.city,
          state: input.state,
          isDefault: input.isDefault,
        })
        .returning();

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: "customer.address_add",
        entity: "customer_address",
        entityId: addr?.id,
        newValue: {
          customerId: input.customerId,
          label: input.label,
          city: input.city,
        },
      });

      return addr;
    }),

  /**
   * Registers a buyer with the data SENIAT requires on an invoice (name or
   * razón social, RIF / cédula / passport, domicilio fiscal — see
   * @cendaro/validators fiscal.ts). The identification is stored in
   * canonical form and is unique per workspace.
   */
  createCustomer: wsPermissionProcedure("customers", "create")
    .input(createCustomerSchema)
    .mutation(async ({ ctx, input }) => {
      const fiscalId = normalizeFiscalId(input.idType, input.identification);
      if (!fiscalId.ok) {
        // Unreachable after schema validation; kept as a server-side guard.
        throw new TRPCError({ code: "BAD_REQUEST", message: fiscalId.message });
      }

      const grantsCredit =
        (input.creditLimit ?? 0) > 0 || (input.creditDays ?? 0) > 0;
      if (grantsCredit && !can(ctx.workspace.role, "customers", "approve")) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Solo la gerencia puede otorgar crédito a un cliente",
        });
      }

      const existing = await findCustomerByFiscalId(
        ctx.db,
        ctx.workspace.workspaceId,
        fiscalId.value,
      );
      if (existing) {
        throw duplicateCustomerError(
          existing.identification ?? fiscalId.value,
          existing.name,
        );
      }

      let created: typeof Customer.$inferSelect | undefined;
      try {
        [created] = await ctx.db
          .insert(Customer)
          .values({
            workspaceId: ctx.workspace.workspaceId,
            name: input.name,
            // Blank optional fields (already trimmed) are stored as NULL.
            legalName: input.legalName === "" ? undefined : input.legalName,
            identification: fiscalId.value,
            address: input.address,
            customerType: input.customerType,
            phone: input.phone === "" ? undefined : input.phone,
            phone2: input.phone2 === "" ? undefined : input.phone2,
            email: input.email === "" ? undefined : input.email,
            notes: input.notes === "" ? undefined : input.notes,
            ...(input.assignedVendorId !== undefined
              ? { assignedVendorId: input.assignedVendorId }
              : {}),
            creditLimit: input.creditLimit,
            creditDays: input.creditDays,
          })
          .returning();
      } catch (error) {
        // uq_customer_workspace_person_key (migration 014) closes the race
        // between the lookup above and the insert, including a cédula and
        // its personal RIF registered at the same moment.
        if (isUniqueViolation(error)) {
          throw duplicateCustomerError(fiscalId.value);
        }
        throw error;
      }

      if (created && input.marketingConsent) {
        await applyCustomerMarketingConsent(ctx.db, {
          workspaceId: ctx.workspace.workspaceId,
          customerId: created.id,
          actorId: ctx.user.id,
          consent: input.marketingConsent,
        });
      }

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: "customer.create",
        entity: "customer",
        entityId: created?.id,
        newValue: {
          name: input.name,
          identification: fiscalId.value,
          type: input.customerType,
        },
      });
      return created;
    }),

  /**
   * Corrects a customer's data. The payload must meet the same SENIAT buyer
   * requirements as `createCustomer`, which is how legacy or seed customers
   * with incomplete fiscal data become invoice-ready.
   */
  updateCustomer: wsPermissionProcedure("customers", "update")
    .input(updateCustomerSchema)
    .mutation(async ({ ctx, input }) => {
      const fiscalId = normalizeFiscalId(input.idType, input.identification);
      if (!fiscalId.ok) {
        // Unreachable after schema validation; kept as a server-side guard.
        throw new TRPCError({ code: "BAD_REQUEST", message: fiscalId.message });
      }

      const [current] = await ctx.db
        .select()
        .from(Customer)
        .where(
          and(
            eq(Customer.id, input.id),
            eq(Customer.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1);
      if (!current) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Cliente no encontrado",
        });
      }

      if (
        changesCredit(input, current) &&
        !can(ctx.workspace.role, "customers", "approve")
      ) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Solo la gerencia puede otorgar crédito a un cliente",
        });
      }

      // An unchanged document cannot collide (person_key is unique per
      // workspace), so only a new one is looked up for a friendly message;
      // the unique index still rejects a concurrent duplicate below.
      if (fiscalId.value !== current.identification) {
        const existing = await findCustomerByFiscalId(
          ctx.db,
          ctx.workspace.workspaceId,
          fiscalId.value,
          current.id,
        );
        if (existing) {
          throw duplicateCustomerError(
            existing.identification ?? fiscalId.value,
            existing.name,
          );
        }
      }

      const changes = {
        name: input.name,
        // Blank optional fields (already trimmed) clear the stored value.
        legalName: blankToNull(input.legalName),
        identification: fiscalId.value,
        address: input.address,
        customerType: input.customerType,
        phone: blankToNull(input.phone),
        ...(input.phone2 !== undefined
          ? { phone2: blankToNull(input.phone2) }
          : {}),
        email: blankToNull(input.email),
        ...(input.notes !== undefined
          ? { notes: blankToNull(input.notes) }
          : {}),
        ...(input.assignedVendorId !== undefined
          ? { assignedVendorId: input.assignedVendorId }
          : {}),
        creditLimit: input.creditLimit ?? current.creditLimit,
        creditDays: input.creditDays ?? current.creditDays,
      };

      let updated: typeof Customer.$inferSelect | undefined;
      try {
        [updated] = await ctx.db
          .update(Customer)
          .set(changes)
          .where(
            and(
              eq(Customer.id, current.id),
              eq(Customer.workspaceId, ctx.workspace.workspaceId),
            ),
          )
          .returning();
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw duplicateCustomerError(fiscalId.value);
        }
        throw error;
      }

      if (input.marketingConsent) {
        await applyCustomerMarketingConsent(ctx.db, {
          workspaceId: ctx.workspace.workspaceId,
          customerId: current.id,
          actorId: ctx.user.id,
          consent: input.marketingConsent,
        });
      }

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: "customer.update",
        entity: "customer",
        entityId: current.id,
        oldValue: {
          name: current.name,
          identification: current.identification,
          address: current.address,
          type: current.customerType,
          creditLimit: current.creditLimit,
          creditDays: current.creditDays,
        },
        newValue: {
          name: changes.name,
          identification: changes.identification,
          address: changes.address,
          type: changes.customerType,
          creditLimit: changes.creditLimit,
          creditDays: changes.creditDays,
        },
      });
      return updated;
    }),

  // ─── Orders (PRD §14-16) ─────────────────────

  listOrders: wsReadPermissionProcedure("orders", "read")
    .input(listOrdersInputSchema)
    .query(async ({ ctx, input }) => {
      const conditions = [
        eq(SalesOrder.workspaceId, ctx.workspace.workspaceId),
      ];
      const vendorId = vendorScopeId(ctx);
      if (vendorId) {
        conditions.push(eq(SalesOrder.createdBy, vendorId));
      }
      if (input.customerId) {
        conditions.push(eq(SalesOrder.customerId, input.customerId));
      }

      // Status filters (multi-status takes precedence, fallback to single status)
      if (input.statuses && input.statuses.length > 0) {
        conditions.push(inArray(SalesOrder.status, input.statuses));
      } else if (input.status) {
        conditions.push(eq(SalesOrder.status, input.status));
      }

      // Channel filters (multi-channel takes precedence, fallback to single channel)
      if (input.channels && input.channels.length > 0) {
        conditions.push(inArray(SalesOrder.channel, input.channels));
      } else if (input.channel) {
        conditions.push(eq(SalesOrder.channel, input.channel));
      }

      // Date range filters
      if (input.dateFrom) {
        const fromDate =
          typeof input.dateFrom === "string"
            ? new Date(input.dateFrom)
            : input.dateFrom;
        conditions.push(gte(SalesOrder.createdAt, fromDate));
      }
      if (input.dateTo) {
        const toDate =
          typeof input.dateTo === "string"
            ? new Date(input.dateTo)
            : input.dateTo;
        conditions.push(lte(SalesOrder.createdAt, toDate));
      }

      // Search filter (orderNumber, customer name, notes)
      if (input.search) {
        const escaped = input.search
          .replace(/\\/g, "\\\\")
          .replace(/%/g, "\\%")
          .replace(/_/g, "\\_");
        const orCond = or(
          ilike(SalesOrder.orderNumber, `%${escaped}%`),
          ilike(Customer.name, `%${escaped}%`),
          ilike(SalesOrder.notes, `%${escaped}%`),
        );
        if (orCond) conditions.push(orCond);
      }

      // Sorting
      let orderByClause = desc(SalesOrder.createdAt);
      if (input.sort) {
        switch (input.sort) {
          case "createdAt:asc":
            orderByClause = asc(SalesOrder.createdAt);
            break;
          case "createdAt:desc":
            orderByClause = desc(SalesOrder.createdAt);
            break;
          case "total:asc":
            orderByClause = asc(SalesOrder.total);
            break;
          case "total:desc":
            orderByClause = desc(SalesOrder.total);
            break;
          case "orderNumber:asc":
            orderByClause = asc(SalesOrder.orderNumber);
            break;
          case "orderNumber:desc":
            orderByClause = desc(SalesOrder.orderNumber);
            break;
        }
      }

      const where = and(...conditions);

      return ctx.db
        .select({
          id: SalesOrder.id,
          orderNumber: SalesOrder.orderNumber,
          customerId: SalesOrder.customerId,
          customerName: Customer.name,
          channel: SalesOrder.channel,
          status: SalesOrder.status,
          subtotal: SalesOrder.subtotal,
          discount: SalesOrder.discount,
          total: SalesOrder.total,
          totalPaid: SalesOrder.totalPaid,
          campaignId: SalesOrder.campaignId,
          createdAt: SalesOrder.createdAt,
        })
        .from(SalesOrder)
        .leftJoin(Customer, eq(SalesOrder.customerId, Customer.id))
        .where(where)
        .orderBy(orderByClause)
        .limit(input.limit)
        .offset(input.cursor ?? input.offset);
    }),

  orderById: wsReadPermissionProcedure("orders", "read")
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ ctx, input }) => {
      const vendorId = vendorScopeId(ctx);
      const [order] = await ctx.db
        .select()
        .from(SalesOrder)
        .where(
          and(
            eq(SalesOrder.id, input.id),
            eq(SalesOrder.workspaceId, ctx.workspace.workspaceId),
            vendorId ? eq(SalesOrder.createdBy, vendorId) : undefined,
          ),
        )
        .limit(1);

      if (!order) return null;

      const items = await ctx.db
        .select({
          id: OrderItem.id,
          workspaceId: OrderItem.workspaceId,
          orderId: OrderItem.orderId,
          productId: OrderItem.productId,
          productName: Product.name,
          sku: Product.sku,
          quantity: OrderItem.quantity,
          unitPrice: OrderItem.unitPrice,
          discount: OrderItem.discount,
          lineTotal: OrderItem.lineTotal,
        })
        .from(OrderItem)
        .leftJoin(Product, eq(OrderItem.productId, Product.id))
        .where(
          and(
            eq(OrderItem.orderId, input.id),
            eq(OrderItem.workspaceId, ctx.workspace.workspaceId),
          ),
        );

      const payments = await ctx.db
        .select()
        .from(Payment)
        .where(
          and(
            eq(Payment.orderId, input.id),
            eq(Payment.workspaceId, ctx.workspace.workspaceId),
          ),
        );

      const customerRows = order.customerId
        ? await ctx.db
            .select({
              id: Customer.id,
              name: Customer.name,
              legalName: Customer.legalName,
              identification: Customer.identification,
              phone: Customer.phone,
              email: Customer.email,
              address: Customer.address,
              customerType: Customer.customerType,
            })
            .from(Customer)
            .where(
              and(
                eq(Customer.id, order.customerId),
                eq(Customer.workspaceId, ctx.workspace.workspaceId),
              ),
            )
            .limit(1)
        : [];

      return {
        ...order,
        customer: customerRows[0] ?? null,
        items,
        payments,
      };
    }),

  createOrder: wsPermissionProcedure("orders", "create")
    .input(
      z.object({
        customerId: z.string().uuid().optional(),
        channel: z.enum(salesChannelEnum.enumValues),
        campaignId: z.string().uuid().optional(),
        notes: z.string().optional(),
        paymentTerms: z.enum(PAYMENT_TERMS).default("cash"),
        items: z
          .array(
            z.object({
              productId: z.string().uuid(),
              quantity: z.number().int().positive(),
              unitPrice: z.number().positive(),
              discount: z.number().nonnegative().default(0),
            }),
          )
          .min(1)
          .max(200),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await assertVendorCustomer(ctx, input.customerId);
      const order = await createCommercialOrder(ctx, input);

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: "order.create",
        entity: "sales_order",
        entityId: order.id,
        newValue: {
          orderNumber: order.orderNumber,
          channel: input.channel,
          status: order.status,
          paymentTerms: input.paymentTerms,
          total: order.total,
        },
      });

      return order;
    }),

  updateOrderStatus: wsPermissionProcedure("orders", "update")
    .input(
      z.object({
        id: z.string().uuid(),
        status: z.enum(orderStatusEnum.enumValues),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      // Fetch the current order before updating
      const [currentOrder] = await ctx.db
        .select()
        .from(SalesOrder)
        .where(
          and(
            eq(SalesOrder.id, input.id),
            eq(SalesOrder.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .limit(1)
        .for("update");

      if (!currentOrder) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Order not found in this workspace",
        });
      }

      assertOrderTransition(currentOrder.status, input.status);

      if (input.status === "invoiced" && currentOrder.customerId) {
        await assertInvoiceReadyBuyer(ctx, currentOrder.customerId);
      }

      if (isRevertingStatus(input.status)) {
        await settleReceivableOnReversal(ctx, currentOrder);
        await cancelInternalInvoiceOnReversal(ctx, currentOrder.id);
      }

      const [updated] = await ctx.db
        .update(SalesOrder)
        .set({ status: input.status })
        .where(
          and(
            eq(SalesOrder.id, input.id),
            eq(SalesOrder.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .returning();

      const { isClosing } = await applyStockLifecycle(
        ctx,
        currentOrder,
        input.status,
      );

      let issuedInvoice: { id: string; invoiceNumber: string } | null = null;
      if (input.status === "invoiced") {
        issuedInvoice = await ensureInternalInvoiceForOrder(
          ctx,
          updated ?? currentOrder,
        );
      }

      if (
        input.status === "invoiced" ||
        input.status === "delivered" ||
        isRevertingStatus(input.status)
      ) {
        await attributeOrderToCampaignIfPresent(ctx, {
          id: currentOrder.id,
          customerId: currentOrder.customerId,
          campaignId: currentOrder.campaignId,
        });
      }

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: `order.status_${input.status}`,
        entity: "sales_order",
        entityId: input.id,
        newValue: {
          status: input.status,
          ...(issuedInvoice
            ? { invoiceNumber: issuedInvoice.invoiceNumber }
            : {}),
          stockDeducted:
            isClosing ||
            (currentOrder.stockDeducted && !isRevertingStatus(input.status)),
        },
      });

      return updated;
    }),

  /**
   * Completes a POS sale in one transaction (every wsPermissionProcedure
   * mutation runs inside one): the order and its lines, every payment, the
   * transition to "invoiced" with its stock deduction, automatic InternalInvoice
   * issuance, optional consent capture, and the audit trail.
   */
  checkoutPos: wsPermissionProcedure("pos", "create")
    .input(posCheckoutInputSchema)
    .mutation(async ({ ctx, input }) => {
      if (input.idempotencyKey) {
        await ctx.db.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos_checkout:${ctx.workspace.workspaceId}:${input.idempotencyKey}`}, 0))`,
        );
        const [previous] = await ctx.db
          .select({
            entityId: AuditLog.entityId,
            newValue: AuditLog.newValue,
          })
          .from(AuditLog)
          .where(
            and(
              eq(AuditLog.workspaceId, ctx.workspace.workspaceId),
              eq(AuditLog.action, "order.pos_checkout"),
              eq(AuditLog.entity, "sales_order"),
              sql`${AuditLog.newValue} ->> 'idempotencyKey' = ${input.idempotencyKey}`,
            ),
          )
          .limit(1);
        if (previous?.entityId && previous.newValue) {
          const cached = previous.newValue as Record<string, unknown>;
          const cachedOrderNumber =
            typeof cached.orderNumber === "string" ? cached.orderNumber : "";
          const cachedStatus: SalesOrderRow["status"] =
            typeof cached.status === "string"
              ? (cached.status as SalesOrderRow["status"])
              : "invoiced";
          return {
            id: previous.entityId,
            orderNumber: cachedOrderNumber,
            invoiceNumber:
              typeof cached.invoiceNumber === "string"
                ? cached.invoiceNumber
                : null,
            status: cachedStatus,
            total: Number(cached.total ?? 0),
            totalPaid: Number(cached.totalPaid ?? 0),
            received: Number(cached.received ?? 0),
            change: Number(cached.change ?? 0),
          };
        }
      }

      await assertVendorCustomer(ctx, input.customerId);
      const buyer = input.customerId
        ? await assertInvoiceReadyBuyer(ctx, input.customerId)
        : undefined;

      const withinPolicy = await isOrderPricingWithinPolicy(
        ctx,
        "store",
        input.items,
      );
      if (!withinPolicy) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message:
            "Hay un precio por debajo del mínimo permitido: corrígelo o crea un pedido para que lo apruebe gerencia",
        });
      }

      const { subtotal, discount, total } = orderTotals(input.items);
      const received = addMoney(...input.payments.map((p) => p.amount));
      if (received < total - MONEY_EPSILON) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `Los pagos ($${received.toFixed(2)}) no cubren el total de la venta ($${total.toFixed(2)})`,
        });
      }
      const recorded = settleChange(
        input.payments,
        subtractMoney(received, total),
      );
      const totalPaid = addMoney(...recorded.map((p) => p.amount));

      const [order] = await ctx.db
        .insert(SalesOrder)
        .values({
          workspaceId: ctx.workspace.workspaceId,
          // Empty: trg_order_number assigns the next number from its sequence,
          // so concurrent checkouts never collide on uq_order_number.
          orderNumber: "",
          customerId: input.customerId,
          channel: "store",
          subtotal,
          discount,
          total,
          totalPaid,
          ...(input.campaignId ? { campaignId: input.campaignId } : {}),
          notes: input.notes ?? "POS Mostrador",
          createdBy: ctx.user.id,
        })
        .returning();
      if (!order) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "No se pudo registrar la venta",
        });
      }

      await ctx.db.insert(OrderItem).values(
        input.items.map((item) => ({
          workspaceId: ctx.workspace.workspaceId,
          orderId: order.id,
          productId: item.productId,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          discount: item.discount,
          lineTotal: lineTotal(item),
        })),
      );

      // A zero-total sale (fully discounted) keeps no money: nothing to store.
      if (recorded.length > 0) {
        const references = recorded.flatMap(
          (p) => blankToNull(p.reference) ?? [],
        );
        if (new Set(references).size !== references.length) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Dos pagos de la venta tienen la misma referencia",
          });
        }
        // The sale closes here and totalPaid already counts these payments, so
        // there is nothing left to validate later; the cash closure reconciles them.
        await ctx.db.insert(Payment).values(
          recorded.map((p) => ({
            workspaceId: ctx.workspace.workspaceId,
            orderId: order.id,
            method: p.method,
            amount: p.amount,
            isValidated: true,
            validatedBy: ctx.user.id,
            reference: blankToNull(p.reference),
            bankName: blankToNull(p.bankName),
            payerName: buyer?.name ?? "Consumidor Final",
            payerIdDoc: buyer?.identification ?? null,
            notes: paymentNote(p),
          })),
        );
      }

      const [invoiced] = await ctx.db
        .update(SalesOrder)
        .set({ status: "invoiced" })
        .where(
          and(
            eq(SalesOrder.id, order.id),
            eq(SalesOrder.workspaceId, ctx.workspace.workspaceId),
          ),
        )
        .returning();
      await applyStockLifecycle(ctx, order, "invoiced", input.items);

      const effectiveOrderNumber = invoiced?.orderNumber ?? order.orderNumber;
      const effectiveStatus = invoiced?.status ?? "invoiced";

      // Automatically issue InternalInvoice + InternalInvoiceItem rows for POS sales
      const issuedPosInvoice = await ensureInternalInvoiceForOrder(
        ctx,
        {
          id: order.id,
          orderNumber: effectiveOrderNumber,
          customerId: input.customerId ?? null,
          subtotal,
          discount,
          total,
          notes: input.notes ?? "POS Mostrador",
        },
        input.items,
      );

      if (input.campaignId) {
        await attributeOrderToCampaignIfPresent(ctx, {
          id: order.id,
          customerId: input.customerId ?? null,
          campaignId: input.campaignId,
        });
      }

      if (input.customerId && input.marketingConsent) {
        await applyCustomerMarketingConsent(ctx.db, {
          workspaceId: ctx.workspace.workspaceId,
          customerId: input.customerId,
          actorId: ctx.user.id,
          consent: {
            ...input.marketingConsent,
            consentSource: "pos_checkout",
          },
        });
      }

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: "order.pos_checkout",
        entity: "sales_order",
        entityId: order.id,
        newValue: {
          idempotencyKey: input.idempotencyKey ?? null,
          orderNumber: effectiveOrderNumber,
          invoiceNumber: issuedPosInvoice?.invoiceNumber ?? null,
          status: effectiveStatus,
          customerId: input.customerId ?? null,
          total,
          totalPaid,
          received,
          change: Math.max(0, received - total),
          payments: recorded.map((p) => ({
            method: p.method,
            amount: p.amount,
            received: p.received,
          })),
        },
      });

      if (issuedPosInvoice) {
        const invNum = issuedPosInvoice.invoiceNumber;
        ctx.afterCommit.push(async (poolDb) => {
          try {
            const { ingestRawDocument } = await import("../services/rag");
            await ingestRawDocument(
              {
                db: poolDb,
                workspace: { workspaceId: ctx.workspace.workspaceId },
                user: { id: ctx.user.id },
              },
              {
                documentType: "commercial_invoice",
                documentNumber: invNum,
                title: `Factura POS ${invNum} (${buyer?.name ?? "Consumidor Final"})`,
                rawText: `Factura Interna POS: ${invNum}\nPedido: ${effectiveOrderNumber}\nCliente: ${buyer?.name ?? "Consumidor Final"}\nTotal USD: $${total.toFixed(2)}\nArtículos: ${input.items.length}`,
              },
            );
          } catch {
            // Non-blocking RAG auto-indexing
          }
        });
      }

      return {
        id: order.id,
        orderNumber: effectiveOrderNumber,
        invoiceNumber: issuedPosInvoice?.invoiceNumber ?? null,
        status: effectiveStatus,
        total,
        totalPaid,
        received,
        change: Math.max(0, received - total),
      };
    }),

  // ─── Payments (PRD §19 — Delegated to payments.ts F6.1) ──────────────

  listPayments: wsReadPermissionProcedure("payments", "read")
    .input(
      z.object({
        limit: z.number().int().min(1).max(100).default(50),
        onlyPending: z.boolean().optional(),
      }),
    )
    .query(({ ctx, input }) =>
      executeListPayments(ctx.db, ctx.workspace.workspaceId, input),
    ),

  addPayment: wsPermissionProcedure("payments", "create")
    .input(addPaymentInputSchema)
    .mutation(({ ctx, input }) =>
      executeAddPayment(
        ctx.db,
        ctx.user,
        ctx.workspace.workspaceId,
        ctx.workspace.role,
        input,
      ),
    ),

  validatePayment: wsPermissionProcedure("payments", "approve")
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ ctx, input }) =>
      executeValidatePayment(
        ctx.db,
        ctx.user,
        ctx.workspace.workspaceId,
        input.id,
      ),
    ),

  // ─── Cash Closure (PRD §19.6 — Delegated to payments.ts F6.2) ────────

  listClosures: wsReadPermissionProcedure("cash_closure", "read").query(
    ({ ctx }) => executeListClosures(ctx.db, ctx.workspace.workspaceId),
  ),

  openShift: wsPermissionProcedure("cash_closure", "create")
    .input(openShiftInputSchema)
    .mutation(({ ctx, input }) =>
      executeOpenShift(ctx.db, ctx.user, ctx.workspace.workspaceId, input),
    ),

  dailyClosurePreview: wsReadPermissionProcedure("cash_closure", "read")
    .input(z.object({ closureDate: z.string().date() }))
    .query(({ ctx, input }) =>
      executeComputeDailyClosureTotals(
        ctx.db,
        ctx.workspace.workspaceId,
        input.closureDate,
      ),
    ),

  createClosure: wsPermissionProcedure("cash_closure", "create")
    .input(createClosureInputSchema)
    .mutation(({ ctx, input }) =>
      executeCreateClosure(ctx.db, ctx.user, ctx.workspace.workspaceId, input),
    ),

  reviewClosure: wsPermissionProcedure("cash_closure", "approve")
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ ctx, input }) =>
      executeReviewClosure(
        ctx.db,
        ctx.user,
        ctx.workspace.workspaceId,
        input.id,
      ),
    ),

  // ─── Delivery Notes & Internal Invoices (F5.5) ──────────────────────

  listDeliveryNotes: wsReadPermissionProcedure("orders", "read")
    .input(
      z.object({
        limit: z.number().int().min(1).max(100).default(50),
        orderId: z.string().uuid().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const vendorId = vendorScopeId(ctx);
      const conditions = [
        eq(DeliveryNote.workspaceId, ctx.workspace.workspaceId),
      ];
      if (vendorId) {
        conditions.push(createdByVendor(DeliveryNote.orderId, vendorId));
      }
      if (input.orderId) {
        conditions.push(eq(DeliveryNote.orderId, input.orderId));
      }

      const notes = await ctx.db
        .select()
        .from(DeliveryNote)
        .where(and(...conditions))
        .orderBy(desc(DeliveryNote.createdAt))
        .limit(input.limit);

      if (notes.length === 0) return [];

      const noteIds = notes.map((n) => n.id);
      const items = await ctx.db
        .select({
          id: DeliveryNoteItem.id,
          deliveryNoteId: DeliveryNoteItem.deliveryNoteId,
          productId: DeliveryNoteItem.productId,
          productName: Product.name,
          sku: Product.sku,
          quantityDispatched: DeliveryNoteItem.quantityDispatched,
          quantityDelivered: DeliveryNoteItem.quantityDelivered,
          notes: DeliveryNoteItem.notes,
        })
        .from(DeliveryNoteItem)
        .leftJoin(Product, eq(DeliveryNoteItem.productId, Product.id))
        .where(
          and(
            eq(DeliveryNoteItem.workspaceId, ctx.workspace.workspaceId),
            inArray(DeliveryNoteItem.deliveryNoteId, noteIds),
          ),
        );

      return notes.map((note) => ({
        ...note,
        items: items.filter((i) => i.deliveryNoteId === note.id),
      }));
    }),

  createDeliveryNote: wsPermissionProcedure("orders", "create")
    .input(
      z.object({
        orderId: z.string().uuid(),
        deliveryAddress: z.string().max(500).optional(),
        recipientName: z.string().max(256).optional(),
        recipientIdDoc: z.string().max(32).optional(),
        notes: z.string().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [order] = await ctx.db
        .select()
        .from(SalesOrder)
        .where(
          and(
            eq(SalesOrder.id, input.orderId),
            eq(SalesOrder.workspaceId, ctx.workspace.workspaceId),
            vendorScopeId(ctx)
              ? eq(SalesOrder.createdBy, ctx.user.id)
              : undefined,
          ),
        )
        .limit(1);

      if (!order) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Pedido no encontrado",
        });
      }

      const orderItems = await ctx.db
        .select()
        .from(OrderItem)
        .where(
          and(
            eq(OrderItem.orderId, order.id),
            eq(OrderItem.workspaceId, ctx.workspace.workspaceId),
          ),
        );

      let recipientName = input.recipientName;
      let recipientIdDoc = input.recipientIdDoc;
      let deliveryAddress = input.deliveryAddress;

      if (
        order.customerId &&
        (!recipientName || !recipientIdDoc || !deliveryAddress)
      ) {
        const [customer] = await ctx.db
          .select({
            name: Customer.name,
            identification: Customer.identification,
            address: Customer.address,
          })
          .from(Customer)
          .where(
            and(
              eq(Customer.id, order.customerId),
              eq(Customer.workspaceId, ctx.workspace.workspaceId),
            ),
          )
          .limit(1);
        if (customer) {
          recipientName = recipientName ?? customer.name;
          recipientIdDoc =
            recipientIdDoc ?? customer.identification ?? undefined;
          deliveryAddress = deliveryAddress ?? customer.address ?? undefined;
        }
      }

      const [note] = await ctx.db
        .insert(DeliveryNote)
        .values({
          workspaceId: ctx.workspace.workspaceId,
          // Trigger trg_delivery_note_number assigns sequential number
          noteNumber: "",
          orderId: order.id,
          status: "issued",
          deliveryAddress,
          recipientName,
          recipientIdDoc,
          dispatchedAt: new Date(),
          notes: input.notes,
          createdBy: ctx.user.id,
        })
        .returning();

      const effectiveNoteNumber =
        note?.noteNumber && note.noteNumber.length > 0
          ? note.noteNumber
          : `NE-${Date.now().toString(36).toUpperCase()}`;

      if (note && orderItems.length > 0) {
        await ctx.db.insert(DeliveryNoteItem).values(
          orderItems.map((item) => ({
            workspaceId: ctx.workspace.workspaceId,
            deliveryNoteId: note.id,
            productId: item.productId,
            quantityDispatched: item.quantity,
            quantityDelivered: item.quantity,
          })),
        );
      }

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: "delivery_note.create",
        entity: "delivery_note",
        entityId: note?.id,
        newValue: {
          noteNumber: effectiveNoteNumber,
          orderId: order.id,
          itemsCount: orderItems.length,
        },
      });

      if (note) {
        const capturedNoteNum = effectiveNoteNumber;
        const capturedRecipient = recipientName ?? "Cliente";
        const capturedRif = recipientIdDoc ?? "";
        const capturedAddr = deliveryAddress ?? "";
        const capturedItemsCount = orderItems.length;
        ctx.afterCommit.push(async (poolDb) => {
          try {
            const { ingestRawDocument } = await import("../services/rag");
            await ingestRawDocument(
              {
                db: poolDb,
                workspace: { workspaceId: ctx.workspace.workspaceId },
                user: { id: ctx.user.id },
              },
              {
                documentType: "delivery_note",
                documentNumber: capturedNoteNum,
                title: `Nota de Entrega ${capturedNoteNum} — ${capturedRecipient}`,
                rawText: `Nota de Entrega: ${capturedNoteNum}\nPedido: ${order.orderNumber}\nDestinatario: ${capturedRecipient}${capturedRif ? ` | RIF: ${capturedRif}` : ""}\nDirección: ${capturedAddr}\nLíneas despachadas: ${capturedItemsCount}`,
              },
            );
          } catch {
            // Non-blocking RAG auto-indexing
          }
        });
      }

      return note ? { ...note, noteNumber: effectiveNoteNumber } : note;
    }),

  listInternalInvoices: wsReadPermissionProcedure("orders", "read")
    .input(
      z.object({
        limit: z.number().int().min(1).max(100).default(50),
        orderId: z.string().uuid().optional(),
        customerId: z.string().uuid().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const vendorId = vendorScopeId(ctx);
      const conditions = [
        eq(InternalInvoice.workspaceId, ctx.workspace.workspaceId),
      ];
      if (vendorId) {
        conditions.push(createdByVendor(InternalInvoice.orderId, vendorId));
      }
      if (input.orderId) {
        conditions.push(eq(InternalInvoice.orderId, input.orderId));
      }
      if (input.customerId) {
        conditions.push(eq(InternalInvoice.customerId, input.customerId));
      }

      const invoices = await ctx.db
        .select()
        .from(InternalInvoice)
        .where(and(...conditions))
        .orderBy(desc(InternalInvoice.createdAt))
        .limit(input.limit);

      if (invoices.length === 0) return [];

      const invoiceIds = invoices.map((inv) => inv.id);
      const items = await ctx.db
        .select({
          id: InternalInvoiceItem.id,
          invoiceId: InternalInvoiceItem.invoiceId,
          productId: InternalInvoiceItem.productId,
          productName: Product.name,
          sku: Product.sku,
          quantity: InternalInvoiceItem.quantity,
          unitPrice: InternalInvoiceItem.unitPrice,
          discount: InternalInvoiceItem.discount,
          lineTotal: InternalInvoiceItem.lineTotal,
        })
        .from(InternalInvoiceItem)
        .leftJoin(Product, eq(InternalInvoiceItem.productId, Product.id))
        .where(
          and(
            eq(InternalInvoiceItem.workspaceId, ctx.workspace.workspaceId),
            inArray(InternalInvoiceItem.invoiceId, invoiceIds),
          ),
        );

      return invoices.map((inv) => ({
        ...inv,
        items: items.filter((i) => i.invoiceId === inv.id),
      }));
    }),

  createInternalInvoice: wsPermissionProcedure("orders", "create")
    .input(
      z.object({
        orderId: z.string().uuid(),
        tax: z.number().nonnegative().default(0),
        notes: z.string().max(500).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [order] = await ctx.db
        .select()
        .from(SalesOrder)
        .where(
          and(
            eq(SalesOrder.id, input.orderId),
            eq(SalesOrder.workspaceId, ctx.workspace.workspaceId),
            vendorScopeId(ctx)
              ? eq(SalesOrder.createdBy, ctx.user.id)
              : undefined,
          ),
        )
        .limit(1);

      if (!order) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Pedido no encontrado",
        });
      }

      if (order.customerId) {
        await assertInvoiceReadyBuyer(ctx, order.customerId);
      }

      const orderItems = await ctx.db
        .select()
        .from(OrderItem)
        .where(
          and(
            eq(OrderItem.orderId, order.id),
            eq(OrderItem.workspaceId, ctx.workspace.workspaceId),
          ),
        );

      const total = addMoney(Number(order.total), input.tax);

      const [invoice] = await ctx.db
        .insert(InternalInvoice)
        .values({
          workspaceId: ctx.workspace.workspaceId,
          // Trigger trg_invoice_number assigns sequential number
          invoiceNumber: "",
          orderId: order.id,
          customerId: order.customerId,
          status: "issued",
          subtotal: order.subtotal,
          discount: order.discount ?? 0,
          tax: input.tax,
          total,
          issuedAt: new Date(),
          notes: input.notes,
          createdBy: ctx.user.id,
        })
        .returning();

      const effectiveInvoiceNumber =
        invoice?.invoiceNumber && invoice.invoiceNumber.length > 0
          ? invoice.invoiceNumber
          : `FAC-${Date.now().toString(36).toUpperCase()}`;

      if (invoice && orderItems.length > 0) {
        await ctx.db.insert(InternalInvoiceItem).values(
          orderItems.map((item) => ({
            workspaceId: ctx.workspace.workspaceId,
            invoiceId: invoice.id,
            productId: item.productId,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            discount: item.discount ?? 0,
            lineTotal: item.lineTotal,
          })),
        );
      }

      await logAudit(ctx.db, ctx.user, {
        workspaceId: ctx.workspace.workspaceId,
        action: "internal_invoice.create",
        entity: "internal_invoice",
        entityId: invoice?.id,
        newValue: {
          invoiceNumber: effectiveInvoiceNumber,
          orderId: order.id,
          total,
          itemsCount: orderItems.length,
        },
      });

      if (invoice) {
        const invNum = effectiveInvoiceNumber;
        const invTotal = total;
        const invItemsCount = orderItems.length;
        ctx.afterCommit.push(async (poolDb) => {
          try {
            const { ingestRawDocument } = await import("../services/rag");
            await ingestRawDocument(
              {
                db: poolDb,
                workspace: { workspaceId: ctx.workspace.workspaceId },
                user: { id: ctx.user.id },
              },
              {
                documentType: "commercial_invoice",
                documentNumber: invNum,
                title: `Factura Interna ${invNum} (Pedido ${order.orderNumber})`,
                rawText: `Factura Interna: ${invNum}\nPedido: ${order.orderNumber}\nSubtotal USD: $${Number(order.subtotal).toFixed(2)} | Total USD: $${Number(invTotal).toFixed(2)}\nLíneas facturadas: ${invItemsCount}`,
              },
            );
          } catch {
            // Non-blocking RAG auto-indexing
          }
        });
      }

      return invoice
        ? { ...invoice, invoiceNumber: effectiveInvoiceNumber }
        : invoice;
    }),
});
