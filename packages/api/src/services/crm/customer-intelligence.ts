/**
 * Cendaro — Customer 360° Dossier, Dual-RFM, Replenishment Radar & Audience Engine
 *
 * Architectural & Security Invariants:
 *   • Strictly sequential `await tx.select(...)` on a single `pg.PoolClient`
 *     (zero `Promise.all` over `tx` — compliant with `pg-client-concurrency-guard`).
 *   • Exact Net LTV = closed non-cancelled/non-returned `SalesOrder.total`
 *     MINUS `applied` `CreditNote.subtotalUsd` via `@cendaro/validators` `roundMoney2`.
 *   • Dual-Distribution RFM (`b2b_wholesale` vs `b2c_retail`) so wholesale bulk
 *     tickets never distort retail loyalty quintiles.
 *   • 0% FOB / cost / margin exposure (`Product.costAvg`, `Container.costFob`,
 *     `ContainerItem.unitCost` are NEVER selected).
 *   • Raw AR debt (`Customer.balance`, `AccountReceivable.balance`) is gated
 *     strictly behind `canReadReceivables`; `marketing` only sees `creditGate`.
 *   • Marketing consent writes ONLY to `customer_marketing_profile` + append-only
 *     `customer_consent_event` (zero lock contention on `public.customer`).
 */

import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";

import type { getDb } from "@cendaro/db/client";
import type {
  ComputedCustomerRfmScore,
  CreditMarketingGate,
  CustomerCohortClass,
  CustomerMarketingConsentInput,
  ExportAudienceInput,
  MarketingSegmentFilter,
  ReplenishmentMetrics,
  RfmTier,
} from "@cendaro/validators";
import {
  AccountReceivable,
  Brand,
  Category,
  Container,
  ContainerItem,
  CreditNote,
  Customer,
  CustomerAddress,
  CustomerConsentEvent,
  CustomerIntelligenceSnapshot,
  CustomerMarketingProfile,
  CustomerTag,
  CustomerTagAssignment,
  FiscalDocument,
  InternalInvoice,
  MarketingCampaignMember,
  MarketingSuppression,
  OrderItem,
  Payment,
  Product,
  ProductPrice,
  SalesOrder,
  StockLedger,
  UserProfile,
} from "@cendaro/db/schema";
import {
  addMoney,
  computePartitionedRfmScores,
  computeReplenishmentMetrics,
  evaluateCreditMarketingGate,
  normalizeEmailForAdsHash,
  normalizePhoneE164ForAdsHash,
  resolveCustomerCohortClass,
  roundMoney2,
  subtractMoney,
} from "@cendaro/validators";

type Db = ReturnType<typeof getDb>;

function sha256LowerHex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

function isMissingRelationError(err: unknown): boolean {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code)
      : "";
  return code === "42P01" || code === "42703";
}

// ──────────────────────────────────────────────
// 1. Auditable Consent Ledger (Zero Lock on `public.customer`)
// ──────────────────────────────────────────────

export async function applyCustomerMarketingConsent(
  tx: Db,
  params: {
    workspaceId: string;
    customerId: string;
    actorId: string;
    consent: CustomerMarketingConsentInput;
  },
): Promise<void> {
  const { workspaceId, customerId, actorId, consent } = params;
  const source = consent.consentSource ?? "crm_manual";

  try {
    const [existing] = await tx
      .select()
      .from(CustomerMarketingProfile)
      .where(
        and(
          eq(CustomerMarketingProfile.customerId, customerId),
          eq(CustomerMarketingProfile.workspaceId, workspaceId),
        ),
      )
      .limit(1);

    const now = new Date();
    const nextEmailBool =
      consent.emailConsent ?? existing?.emailConsent ?? false;
    const nextWhatsappBool =
      consent.whatsappConsent ?? existing?.whatsappConsent ?? false;
    const nextAdsBool =
      consent.adsMatchConsent ?? existing?.adsMatchConsent ?? false;
    const nextPref =
      consent.preferredChannel ?? existing?.preferredChannel ?? "whatsapp";

    if (existing) {
      await tx
        .update(CustomerMarketingProfile)
        .set({
          emailConsent: nextEmailBool,
          ...(consent.emailConsent === true ? { emailConsentedAt: now } : {}),
          whatsappConsent: nextWhatsappBool,
          ...(consent.whatsappConsent === true
            ? { whatsappConsentedAt: now }
            : {}),
          adsMatchConsent: nextAdsBool,
          ...(consent.adsMatchConsent === true
            ? { adsMatchConsentedAt: now }
            : {}),
          consentSource: source,
          preferredChannel: nextPref,
          updatedAt: now,
        })
        .where(
          and(
            eq(CustomerMarketingProfile.customerId, customerId),
            eq(CustomerMarketingProfile.workspaceId, workspaceId),
          ),
        );
    } else {
      await tx.insert(CustomerMarketingProfile).values({
        customerId,
        workspaceId,
        emailConsent: nextEmailBool,
        emailConsentedAt: nextEmailBool ? now : null,
        whatsappConsent: nextWhatsappBool,
        whatsappConsentedAt: nextWhatsappBool ? now : null,
        adsMatchConsent: nextAdsBool,
        adsMatchConsentedAt: nextAdsBool ? now : null,
        consentSource: source,
        preferredChannel: nextPref,
      });
    }

    const eventsToInsert: (typeof CustomerConsentEvent.$inferInsert)[] = [];
    if (consent.emailConsent !== undefined) {
      eventsToInsert.push({
        workspaceId,
        customerId,
        channel: "email",
        previousStatus: existing
          ? existing.emailConsent
            ? "opted_in"
            : "opted_out"
          : null,
        newStatus: nextEmailBool ? "opted_in" : "opted_out",
        source,
        legalBasis: consent.emailConsent
          ? "explicit_opt_in"
          : "user_revocation",
        actorUserId: actorId,
      });
    }
    if (consent.whatsappConsent !== undefined) {
      eventsToInsert.push({
        workspaceId,
        customerId,
        channel: "whatsapp",
        previousStatus: existing
          ? existing.whatsappConsent
            ? "opted_in"
            : "opted_out"
          : null,
        newStatus: nextWhatsappBool ? "opted_in" : "opted_out",
        source,
        legalBasis: consent.whatsappConsent
          ? "explicit_opt_in"
          : "user_revocation",
        actorUserId: actorId,
      });
    }
    if (consent.adsMatchConsent !== undefined) {
      eventsToInsert.push({
        workspaceId,
        customerId,
        channel: "ads_match",
        previousStatus: existing
          ? existing.adsMatchConsent
            ? "opted_in"
            : "opted_out"
          : null,
        newStatus: nextAdsBool ? "opted_in" : "opted_out",
        source,
        legalBasis: consent.adsMatchConsent
          ? "explicit_opt_in"
          : "user_revocation",
        actorUserId: actorId,
      });
    }

    if (eventsToInsert.length > 0) {
      await tx.insert(CustomerConsentEvent).values(eventsToInsert);
    }
  } catch (err) {
    if (!isMissingRelationError(err)) {
      throw err;
    }
  }
}

// ──────────────────────────────────────────────
// 2. Workspace Customer Intelligence Evaluator & Snapshot Sync
// ──────────────────────────────────────────────

export interface EvaluatedCustomerProfile {
  customerId: string;
  name: string;
  legalName: string | null;
  identification: string | null;
  customerType: string;
  phone: string | null;
  phone2: string | null;
  email: string | null;
  address: string | null;
  assignedVendorId: string | null;
  cohortClass: CustomerCohortClass;
  grossOrdersUsd: number;
  creditNotesUsd: number;
  netLtvUsd: number;
  aovUsd: number;
  completedOrdersCount: number;
  invoicedCount: number;
  firstOrderAt: Date | null;
  lastOrderAt: Date | null;
  daysSinceLastOrder: number | null;
  avgInterpurchaseDays: number | null;
  rfmRecency: number;
  rfmFrequency: number;
  rfmMonetary: number;
  rfmTier: RfmTier;
  creditGate: CreditMarketingGate;
  emailConsent: string;
  whatsappConsent: string;
  adsMatchConsent: string;
  preferredChannel: string;
  isSuppressed: boolean;
  topCategoryIds: string[];
  topBrandIds: string[];
  topProductIds: string[];
  tags: { id: string; name: string; tone: string }[];
  city: string | null;
  state: string | null;
}

export async function evaluateWorkspaceCustomerProfiles(
  tx: Db,
  params: {
    workspaceId: string;
    vendorId?: string | null;
    nowMs?: number;
  },
): Promise<EvaluatedCustomerProfile[]> {
  const { workspaceId, vendorId, nowMs = Date.now() } = params;

  const customers = await tx
    .select({
      id: Customer.id,
      name: Customer.name,
      legalName: Customer.legalName,
      identification: Customer.identification,
      customerType: Customer.customerType,
      phone: Customer.phone,
      phone2: Customer.phone2,
      email: Customer.email,
      address: Customer.address,
      assignedVendorId: Customer.assignedVendorId,
      creditLimit: Customer.creditLimit,
      balance: Customer.balance,
    })
    .from(Customer)
    .where(
      and(
        eq(Customer.workspaceId, workspaceId),
        vendorId ? eq(Customer.assignedVendorId, vendorId) : undefined,
      ),
    )
    .orderBy(asc(Customer.name));

  if (customers.length === 0) return [];
  const customerIds = customers.map((c) => c.id);

  // Closed orders aggregation (excluding draft, cancelled, returned)
  const orderRows = await tx
    .select({
      id: SalesOrder.id,
      customerId: SalesOrder.customerId,
      total: SalesOrder.total,
      status: SalesOrder.status,
      createdAt: SalesOrder.createdAt,
    })
    .from(SalesOrder)
    .where(
      and(
        eq(SalesOrder.workspaceId, workspaceId),
        inArray(SalesOrder.customerId, customerIds),
        sql`${SalesOrder.status} NOT IN ('draft', 'cancelled', 'returned')`,
      ),
    )
    .orderBy(asc(SalesOrder.createdAt));

  // Applied credit notes deducted from Net LTV
  const creditRows = await tx
    .select({
      customerId: CreditNote.customerId,
      subtotalUsd: CreditNote.subtotalUsd,
      totalUsd: CreditNote.totalUsd,
    })
    .from(CreditNote)
    .where(
      and(
        eq(CreditNote.workspaceId, workspaceId),
        eq(CreditNote.status, "applied"),
        inArray(CreditNote.customerId, customerIds),
      ),
    );

  // Issued internal invoices count
  const invoiceCounts = await tx
    .select({
      customerId: InternalInvoice.customerId,
      cnt: sql<number>`COUNT(*)::int`,
    })
    .from(InternalInvoice)
    .where(
      and(
        eq(InternalInvoice.workspaceId, workspaceId),
        eq(InternalInvoice.status, "issued"),
        inArray(InternalInvoice.customerId, customerIds),
      ),
    )
    .groupBy(InternalInvoice.customerId);

  // Sanitized AR health metrics (converted into `creditGate` — raw debt never returned!)
  const nowDate = new Date(nowMs);
  const arRows = await tx
    .select({
      customerId: AccountReceivable.customerId,
      status: AccountReceivable.status,
      balance: AccountReceivable.balance,
      dueDate: AccountReceivable.dueDate,
    })
    .from(AccountReceivable)
    .where(
      and(
        eq(AccountReceivable.workspaceId, workspaceId),
        inArray(AccountReceivable.customerId, customerIds),
      ),
    );

  // Product / category / brand affinity (0% cost columns selected!)
  const affinityRows = await tx
    .select({
      customerId: SalesOrder.customerId,
      productId: Product.id,
      categoryId: Product.categoryId,
      brandId: Product.brandId,
      qtySum: sql<number>`COALESCE(SUM(${OrderItem.quantity}), 0)::int`,
    })
    .from(OrderItem)
    .innerJoin(
      SalesOrder,
      and(
        eq(OrderItem.orderId, SalesOrder.id),
        eq(SalesOrder.workspaceId, workspaceId),
        sql`${SalesOrder.status} NOT IN ('draft', 'cancelled', 'returned')`,
      ),
    )
    .innerJoin(
      Product,
      and(
        eq(OrderItem.productId, Product.id),
        eq(Product.workspaceId, workspaceId),
      ),
    )
    .where(
      and(
        eq(OrderItem.workspaceId, workspaceId),
        inArray(SalesOrder.customerId, customerIds),
      ),
    )
    .groupBy(
      SalesOrder.customerId,
      Product.id,
      Product.categoryId,
      Product.brandId,
    );

  // Addresses (default city/state for geographic filtering)
  const addressRows = await tx
    .select({
      customerId: CustomerAddress.customerId,
      city: CustomerAddress.city,
      state: CustomerAddress.state,
      isDefault: CustomerAddress.isDefault,
    })
    .from(CustomerAddress)
    .where(
      and(
        eq(CustomerAddress.workspaceId, workspaceId),
        inArray(CustomerAddress.customerId, customerIds),
      ),
    )
    .orderBy(desc(CustomerAddress.isDefault));

  // Optional 042 tables (graceful fallback if migration 042 not yet applied on mock DB)
  let consentRows: (typeof CustomerMarketingProfile.$inferSelect)[] = [];
  let suppressionRows: { normalizedDestination: string }[] = [];
  let tagJoinRows: {
    customerId: string;
    tagId: string;
    tagName: string;
    tagTone: string;
  }[] = [];

  try {
    consentRows = await tx
      .select()
      .from(CustomerMarketingProfile)
      .where(
        and(
          eq(CustomerMarketingProfile.workspaceId, workspaceId),
          inArray(CustomerMarketingProfile.customerId, customerIds),
        ),
      );

    suppressionRows = await tx
      .select({
        normalizedDestination: MarketingSuppression.normalizedDestination,
      })
      .from(MarketingSuppression)
      .where(eq(MarketingSuppression.workspaceId, workspaceId));

    tagJoinRows = await tx
      .select({
        customerId: CustomerTagAssignment.customerId,
        tagId: CustomerTag.id,
        tagName: CustomerTag.name,
        tagTone: CustomerTag.tone,
      })
      .from(CustomerTagAssignment)
      .innerJoin(
        CustomerTag,
        and(
          eq(CustomerTagAssignment.tagId, CustomerTag.id),
          eq(CustomerTag.workspaceId, workspaceId),
        ),
      )
      .where(
        and(
          eq(CustomerTagAssignment.workspaceId, workspaceId),
          inArray(CustomerTagAssignment.customerId, customerIds),
        ),
      );
  } catch (err) {
    if (!isMissingRelationError(err)) throw err;
  }

  // Group in memory
  const ordersByCust = new Map<string, typeof orderRows>();
  for (const o of orderRows) {
    if (!o.customerId) continue;
    const list = ordersByCust.get(o.customerId) ?? [];
    list.push(o);
    ordersByCust.set(o.customerId, list);
  }

  const creditByCust = new Map<string, number>();
  for (const cn of creditRows) {
    if (!cn.customerId) continue;
    const prev = creditByCust.get(cn.customerId) ?? 0;
    const deduction = Number(cn.subtotalUsd);
    creditByCust.set(cn.customerId, addMoney(prev, deduction));
  }

  const invCountByCust = new Map(
    invoiceCounts
      .filter((r): r is { customerId: string; cnt: number } =>
        Boolean(r.customerId),
      )
      .map((r) => [r.customerId, Number(r.cnt)]),
  );

  const arByCust = new Map<
    string,
    { overdueUsd: number; totalCount: number; onTimePaidCount: number }
  >();
  for (const ar of arRows) {
    const stat = arByCust.get(ar.customerId) ?? {
      overdueUsd: 0,
      totalCount: 0,
      onTimePaidCount: 0,
    };
    stat.totalCount++;
    const bal = Number(ar.balance);
    const isOverdue =
      (ar.status === "overdue" ||
        (ar.dueDate instanceof Date &&
          ar.dueDate.getTime() < nowDate.getTime())) &&
      bal > 0.005;
    if (isOverdue) {
      stat.overdueUsd = addMoney(stat.overdueUsd, bal);
    } else if (ar.status === "paid") {
      stat.onTimePaidCount++;
    }
    arByCust.set(ar.customerId, stat);
  }

  const affinityByCust = new Map<
    string,
    {
      products: Map<string, number>;
      categories: Map<string, number>;
      brands: Map<string, number>;
    }
  >();
  for (const af of affinityRows) {
    if (!af.customerId) continue;
    let bucket = affinityByCust.get(af.customerId);
    if (!bucket) {
      bucket = {
        products: new Map(),
        categories: new Map(),
        brands: new Map(),
      };
      affinityByCust.set(af.customerId, bucket);
    }
    const q = Number(af.qtySum);
    bucket.products.set(
      af.productId,
      (bucket.products.get(af.productId) ?? 0) + q,
    );
    if (af.categoryId) {
      bucket.categories.set(
        af.categoryId,
        (bucket.categories.get(af.categoryId) ?? 0) + q,
      );
    }
    if (af.brandId) {
      bucket.brands.set(af.brandId, (bucket.brands.get(af.brandId) ?? 0) + q);
    }
  }

  const geoByCust = new Map<
    string,
    { city: string | null; state: string | null }
  >();
  for (const ad of addressRows) {
    if (!geoByCust.has(ad.customerId)) {
      geoByCust.set(ad.customerId, {
        city: ad.city ?? null,
        state: ad.state ?? null,
      });
    }
  }

  const consentByCust = new Map(consentRows.map((c) => [c.customerId, c]));
  const suppressedSet = new Set(
    suppressionRows.map((s) => s.normalizedDestination.toLowerCase()),
  );
  const tagsByCust = new Map<
    string,
    { id: string; name: string; tone: string }[]
  >();
  for (const t of tagJoinRows) {
    const arr = tagsByCust.get(t.customerId) ?? [];
    arr.push({ id: t.tagId, name: t.tagName, tone: t.tagTone });
    tagsByCust.set(t.customerId, arr);
  }

  const preRfmInputs = customers.map((c) => {
    const custOrders = ordersByCust.get(c.id) ?? [];
    const gross = addMoney(...custOrders.map((o) => Number(o.total)));
    const cnDeduct = creditByCust.get(c.id) ?? 0;
    const netLtvUsd = Math.max(0, subtractMoney(gross, cnDeduct));
    const lastOrd = custOrders[custOrders.length - 1];
    const daysSince = lastOrd
      ? Math.max(
          0,
          Math.floor(
            (nowMs - new Date(lastOrd.createdAt).getTime()) / 86_400_000,
          ),
        )
      : null;

    return {
      customerId: c.id,
      cohortClass: resolveCustomerCohortClass(c.customerType),
      daysSinceLastOrder: daysSince,
      ordersCount: custOrders.length,
      netLtvUsd,
      gross,
      cnDeduct,
      custOrders,
    };
  });

  const rfmScoreMap: Map<string, ComputedCustomerRfmScore> =
    computePartitionedRfmScores(preRfmInputs);

  const topKeys = (m: Map<string, number> | undefined, max = 5): string[] =>
    m
      ? [...m.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, max)
          .map(([k]) => k)
      : [];

  return customers.map((c, idx) => {
    const base = preRfmInputs[idx];
    if (!base) {
      throw new Error("Customer intelligence index mismatch");
    }
    const rfm = rfmScoreMap.get(c.id) ?? {
      customerId: c.id,
      cohortClass: base.cohortClass,
      recencyScore: 1,
      frequencyScore: 1,
      monetaryScore: 1,
      rfmTier: "hibernating" as const,
    };

    const firstOrd = base.custOrders[0] ?? null;
    const lastOrd = base.custOrders[base.custOrders.length - 1] ?? null;
    let avgInterpurchaseDays: number | null = null;
    if (base.custOrders.length >= 2 && firstOrd && lastOrd) {
      const spanDays =
        (new Date(lastOrd.createdAt).getTime() -
          new Date(firstOrd.createdAt).getTime()) /
        86_400_000;
      avgInterpurchaseDays = roundMoney2(
        Math.max(1, spanDays / (base.custOrders.length - 1)),
      );
    }

    const arStat = arByCust.get(c.id);
    const onTimeRatio =
      arStat && arStat.totalCount > 0
        ? arStat.onTimePaidCount / arStat.totalCount
        : 1;
    const creditGate = evaluateCreditMarketingGate({
      overdueBalanceUsd: arStat?.overdueUsd ?? 0,
      creditLimitUsd: Number(c.creditLimit ?? 0),
      currentBalanceUsd: Number(c.balance ?? 0),
      onTimeSettledRatio: onTimeRatio,
    });

    const consent = consentByCust.get(c.id);
    const normEmail = normalizeEmailForAdsHash(c.email);
    const normPhone = normalizePhoneE164ForAdsHash(c.phone);
    const isSuppressed =
      (normEmail ? suppressedSet.has(normEmail.toLowerCase()) : false) ||
      (normPhone ? suppressedSet.has(normPhone.toLowerCase()) : false);

    const aff = affinityByCust.get(c.id);
    const geo = geoByCust.get(c.id);

    return {
      customerId: c.id,
      name: c.name,
      legalName: c.legalName,
      identification: c.identification,
      customerType: c.customerType,
      phone: c.phone,
      phone2: c.phone2 ?? null,
      email: c.email,
      address: c.address,
      assignedVendorId: c.assignedVendorId,
      cohortClass: base.cohortClass,
      grossOrdersUsd: base.gross,
      creditNotesUsd: base.cnDeduct,
      netLtvUsd: base.netLtvUsd,
      aovUsd:
        base.ordersCount > 0
          ? roundMoney2(base.netLtvUsd / base.ordersCount)
          : 0,
      completedOrdersCount: base.ordersCount,
      invoicedCount: invCountByCust.get(c.id) ?? 0,
      firstOrderAt: firstOrd ? new Date(firstOrd.createdAt) : null,
      lastOrderAt: lastOrd ? new Date(lastOrd.createdAt) : null,
      daysSinceLastOrder: base.daysSinceLastOrder,
      avgInterpurchaseDays,
      rfmRecency: rfm.recencyScore,
      rfmFrequency: rfm.frequencyScore,
      rfmMonetary: rfm.monetaryScore,
      rfmTier: rfm.rfmTier,
      creditGate,
      emailConsent: isSuppressed
        ? "suppressed"
        : consent?.emailConsent
          ? "opted_in"
          : "opted_out",
      whatsappConsent: isSuppressed
        ? "suppressed"
        : consent?.whatsappConsent
          ? "opted_in"
          : "opted_out",
      adsMatchConsent: isSuppressed
        ? "suppressed"
        : consent?.adsMatchConsent
          ? "opted_in"
          : "opted_out",
      preferredChannel: consent?.preferredChannel ?? "whatsapp",
      isSuppressed,
      topCategoryIds: topKeys(aff?.categories, 5),
      topBrandIds: topKeys(aff?.brands, 5),
      topProductIds: topKeys(aff?.products, 8),
      tags: tagsByCust.get(c.id) ?? [],
      city: geo?.city ?? null,
      state: geo?.state ?? null,
    };
  });
}

export function applySegmentFilterToProfiles(
  profiles: readonly EvaluatedCustomerProfile[],
  filter?: MarketingSegmentFilter,
): EvaluatedCustomerProfile[] {
  if (!filter) return [...profiles];
  const q = filter.search?.trim().toLowerCase() ?? "";

  return profiles.filter((p) => {
    if (filter.excludeBlockedOverdue && p.creditGate === "blocked_overdue") {
      return false;
    }
    if (filter.cohortClass && p.cohortClass !== filter.cohortClass) {
      return false;
    }
    if (
      filter.rfmTiers &&
      filter.rfmTiers.length > 0 &&
      !filter.rfmTiers.includes(p.rfmTier)
    ) {
      return false;
    }
    if (
      filter.customerTypes &&
      filter.customerTypes.length > 0 &&
      !filter.customerTypes.includes(
        p.customerType as (typeof filter.customerTypes)[number],
      )
    ) {
      return false;
    }
    if (
      filter.creditGates &&
      filter.creditGates.length > 0 &&
      !filter.creditGates.includes(p.creditGate)
    ) {
      return false;
    }
    if (
      filter.minNetLtvUsd !== undefined &&
      p.netLtvUsd < filter.minNetLtvUsd
    ) {
      return false;
    }
    if (
      filter.maxNetLtvUsd !== undefined &&
      p.netLtvUsd > filter.maxNetLtvUsd
    ) {
      return false;
    }
    if (
      filter.minOrdersCount !== undefined &&
      p.completedOrdersCount < filter.minOrdersCount
    ) {
      return false;
    }
    if (
      filter.minDaysSinceLastOrder !== undefined &&
      (p.daysSinceLastOrder === null ||
        p.daysSinceLastOrder < filter.minDaysSinceLastOrder)
    ) {
      return false;
    }
    if (
      filter.maxDaysSinceLastOrder !== undefined &&
      (p.daysSinceLastOrder === null ||
        p.daysSinceLastOrder > filter.maxDaysSinceLastOrder)
    ) {
      return false;
    }
    if (
      filter.categoryIds &&
      filter.categoryIds.length > 0 &&
      !filter.categoryIds.some((id) => p.topCategoryIds.includes(id))
    ) {
      return false;
    }
    if (
      filter.brandIds &&
      filter.brandIds.length > 0 &&
      !filter.brandIds.some((id) => p.topBrandIds.includes(id))
    ) {
      return false;
    }
    if (
      filter.productIds &&
      filter.productIds.length > 0 &&
      !filter.productIds.some((id) => p.topProductIds.includes(id))
    ) {
      return false;
    }
    if (
      filter.tagIds &&
      filter.tagIds.length > 0 &&
      !filter.tagIds.some((tid) => p.tags.some((t) => t.id === tid))
    ) {
      return false;
    }
    if (
      filter.assignedVendorId &&
      p.assignedVendorId !== filter.assignedVendorId
    ) {
      return false;
    }
    if (filter.requiredConsentChannel) {
      if (p.isSuppressed) return false;
      if (
        filter.requiredConsentChannel === "email" &&
        p.emailConsent !== "opted_in"
      ) {
        return false;
      }
      if (
        filter.requiredConsentChannel === "whatsapp" &&
        p.whatsappConsent !== "opted_in"
      ) {
        return false;
      }
      if (
        filter.requiredConsentChannel === "ads_match" &&
        p.adsMatchConsent !== "opted_in"
      ) {
        return false;
      }
    }
    if (q) {
      const hay =
        `${p.name} ${p.legalName ?? ""} ${p.identification ?? ""} ${p.email ?? ""} ${p.phone ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export async function refreshWorkspaceCustomerSnapshots(
  tx: Db,
  workspaceId: string,
): Promise<{ updated: number }> {
  const evaluated = await evaluateWorkspaceCustomerProfiles(tx, {
    workspaceId,
  });
  if (evaluated.length === 0) return { updated: 0 };

  const BATCH = 250;
  for (let i = 0; i < evaluated.length; i += BATCH) {
    const slice = evaluated.slice(i, i + BATCH);
    await tx
      .insert(CustomerIntelligenceSnapshot)
      .values(
        slice.map((p) => ({
          customerId: p.customerId,
          workspaceId,
          cohortClass: p.cohortClass,
          netLtvUsd: p.netLtvUsd,
          aovUsd: p.aovUsd,
          completedOrdersCount: p.completedOrdersCount,
          invoicedCount: p.invoicedCount,
          firstOrderAt: p.firstOrderAt,
          lastOrderAt: p.lastOrderAt,
          daysSinceLastOrder: p.daysSinceLastOrder,
          avgInterpurchaseDays: p.avgInterpurchaseDays,
          rfmRecency: p.rfmRecency,
          rfmFrequency: p.rfmFrequency,
          rfmMonetary: p.rfmMonetary,
          rfmTier: p.rfmTier,
          creditGate: p.creditGate,
          topCategoryIds: p.topCategoryIds,
          topBrandIds: p.topBrandIds,
          topProductIds: p.topProductIds,
          computedAt: new Date(),
        })),
      )
      .onConflictDoUpdate({
        target: CustomerIntelligenceSnapshot.customerId,
        set: {
          cohortClass: sql`excluded.cohort_class`,
          netLtvUsd: sql`excluded.net_ltv_usd`,
          aovUsd: sql`excluded.aov_usd`,
          completedOrdersCount: sql`excluded.completed_orders_count`,
          invoicedCount: sql`excluded.invoiced_count`,
          firstOrderAt: sql`excluded.first_order_at`,
          lastOrderAt: sql`excluded.last_order_at`,
          daysSinceLastOrder: sql`excluded.days_since_last_order`,
          avgInterpurchaseDays: sql`excluded.avg_interpurchase_days`,
          rfmRecency: sql`excluded.rfm_recency`,
          rfmFrequency: sql`excluded.rfm_frequency`,
          rfmMonetary: sql`excluded.rfm_monetary`,
          rfmTier: sql`excluded.rfm_tier`,
          creditGate: sql`excluded.credit_gate`,
          topCategoryIds: sql`excluded.top_category_ids`,
          topBrandIds: sql`excluded.top_brand_ids`,
          topProductIds: sql`excluded.top_product_ids`,
          computedAt: sql`now()`,
        },
      });
  }

  return { updated: evaluated.length };
}

// ──────────────────────────────────────────────
// 3. Stock-Aware Unit-Weighted Replenishment Radar
// ──────────────────────────────────────────────

export interface ReplenishmentRadarOpportunity {
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  customerType: string;
  rfmTier: RfmTier;
  creditGate: CreditMarketingGate;
  productId: string;
  sku: string;
  productName: string;
  categoryId: string | null;
  purchaseCount: number;
  lastQuantity: number;
  recommendedQuantity: number;
  suggestedUnitPriceUsd: number;
  inStockUnits: number;
  stockStatus: "ready_in_stock" | "low_stock" | "out_of_stock";
  metrics: ReplenishmentMetrics;
}

export async function computeWorkspaceReplenishmentRadar(
  tx: Db,
  params: {
    workspaceId: string;
    vendorId?: string | null;
    limit?: number;
    includeOutOfStock?: boolean;
    nowMs?: number;
  },
): Promise<ReplenishmentRadarOpportunity[]> {
  const {
    workspaceId,
    vendorId,
    limit = 60,
    includeOutOfStock = false,
    nowMs = Date.now(),
  } = params;

  const profiles = await evaluateWorkspaceCustomerProfiles(tx, {
    workspaceId,
    vendorId,
    nowMs,
  });
  const profileById = new Map(profiles.map((p) => [p.customerId, p]));
  const eligibleIds = profiles
    .filter(
      (p) => p.creditGate !== "blocked_overdue" && p.completedOrdersCount >= 2,
    )
    .map((p) => p.customerId);

  if (eligibleIds.length === 0) return [];

  const lineHistory = await tx
    .select({
      customerId: SalesOrder.customerId,
      productId: OrderItem.productId,
      quantity: OrderItem.quantity,
      unitPrice: OrderItem.unitPrice,
      orderedAt: SalesOrder.createdAt,
      sku: Product.sku,
      productName: Product.name,
      categoryId: Product.categoryId,
    })
    .from(OrderItem)
    .innerJoin(
      SalesOrder,
      and(
        eq(OrderItem.orderId, SalesOrder.id),
        eq(SalesOrder.workspaceId, workspaceId),
        sql`${SalesOrder.status} NOT IN ('draft', 'cancelled', 'returned')`,
      ),
    )
    .innerJoin(
      Product,
      and(
        eq(OrderItem.productId, Product.id),
        eq(Product.workspaceId, workspaceId),
        eq(Product.status, "active"),
      ),
    )
    .where(
      and(
        eq(OrderItem.workspaceId, workspaceId),
        inArray(SalesOrder.customerId, eligibleIds),
      ),
    )
    .orderBy(asc(SalesOrder.createdAt));

  if (lineHistory.length === 0) return [];

  const productIds = [...new Set(lineHistory.map((l) => l.productId))];
  const stockRows = await tx
    .select({
      productId: StockLedger.productId,
      totalQty: sql<number>`COALESCE(SUM(${StockLedger.quantity}), 0)::int`,
    })
    .from(StockLedger)
    .where(
      and(
        eq(StockLedger.workspaceId, workspaceId),
        inArray(StockLedger.productId, productIds),
      ),
    )
    .groupBy(StockLedger.productId);
  const stockByProduct = new Map(
    stockRows.map((s) => [s.productId, Number(s.totalQty)]),
  );

  const priceRows = await tx
    .select({
      productId: ProductPrice.productId,
      priceType: ProductPrice.priceType,
      amountUsd: ProductPrice.amountUsd,
    })
    .from(ProductPrice)
    .where(
      and(
        eq(ProductPrice.workspaceId, workspaceId),
        inArray(ProductPrice.productId, productIds),
      ),
    );
  const priceByProduct = new Map<
    string,
    { store?: number; wholesale?: number }
  >();
  for (const pr of priceRows) {
    const entry = priceByProduct.get(pr.productId) ?? {};
    if (pr.priceType === "store") entry.store = Number(pr.amountUsd);
    if (pr.priceType === "wholesale") entry.wholesale = Number(pr.amountUsd);
    priceByProduct.set(pr.productId, entry);
  }

  // Group by customerId + productId
  const pairMap = new Map<
    string,
    {
      customerId: string;
      productId: string;
      sku: string;
      productName: string;
      categoryId: string | null;
      lastUnitPrice: number;
      points: { purchasedAtMs: number; quantity: number }[];
    }
  >();

  for (const row of lineHistory) {
    if (!row.customerId) continue;
    const key = `${row.customerId}:${row.productId}`;
    let entry = pairMap.get(key);
    if (!entry) {
      entry = {
        customerId: row.customerId,
        productId: row.productId,
        sku: row.sku,
        productName: row.productName,
        categoryId: row.categoryId,
        lastUnitPrice: Number(row.unitPrice),
        points: [],
      };
      pairMap.set(key, entry);
    }
    entry.lastUnitPrice = Number(row.unitPrice);
    entry.points.push({
      purchasedAtMs: new Date(row.orderedAt).getTime(),
      quantity: Number(row.quantity),
    });
  }

  const opportunities: ReplenishmentRadarOpportunity[] = [];
  for (const pair of pairMap.values()) {
    if (pair.points.length < 2) continue;
    const metrics = computeReplenishmentMetrics(pair.points, nowMs);
    if (!metrics?.isDueForReorder) continue;

    const inStock = stockByProduct.get(pair.productId) ?? 0;
    if (!includeOutOfStock && inStock <= 0) continue;

    const prof = profileById.get(pair.customerId);
    if (!prof) continue;

    const lastQty = pair.points[pair.points.length - 1]?.quantity ?? 1;
    const pEntry = priceByProduct.get(pair.productId);
    const suggestedPrice =
      prof.cohortClass === "b2b_wholesale"
        ? (pEntry?.wholesale ?? pEntry?.store ?? pair.lastUnitPrice)
        : (pEntry?.store ?? pEntry?.wholesale ?? pair.lastUnitPrice);

    opportunities.push({
      customerId: pair.customerId,
      customerName: prof.name,
      customerPhone: prof.phone,
      customerType: prof.customerType,
      rfmTier: prof.rfmTier,
      creditGate: prof.creditGate,
      productId: pair.productId,
      sku: pair.sku,
      productName: pair.productName,
      categoryId: pair.categoryId,
      purchaseCount: pair.points.length,
      lastQuantity: lastQty,
      recommendedQuantity: Math.max(1, Math.round(lastQty)),
      suggestedUnitPriceUsd: roundMoney2(Math.max(0.01, suggestedPrice)),
      inStockUnits: inStock,
      stockStatus:
        inStock <= 0
          ? "out_of_stock"
          : inStock <= 5
            ? "low_stock"
            : "ready_in_stock",
      metrics,
    });
  }

  return opportunities
    .sort((a, b) => b.metrics.depletionPct - a.metrics.depletionPct)
    .slice(0, limit);
}

// ──────────────────────────────────────────────
// 4. Container-Arrival Buyer Matcher (0% Cost / FOB Exposure)
// ──────────────────────────────────────────────

export async function matchBuyersForContainerArrival(
  tx: Db,
  params: {
    workspaceId: string;
    containerId: string;
    vendorId?: string | null;
    limit?: number;
  },
) {
  const { workspaceId, containerId, vendorId, limit = 50 } = params;

  const [container] = await tx
    .select({
      id: Container.id,
      containerNumber: Container.containerNumber,
      status: Container.status,
      arrivalDate: Container.arrivalDate,
    })
    .from(Container)
    .where(
      and(
        eq(Container.id, containerId),
        eq(Container.workspaceId, workspaceId),
      ),
    )
    .limit(1);

  if (!container) return null;

  // Never select `ContainerItem.unitCost` or `Container.costFob`!
  const items = await tx
    .select({
      id: ContainerItem.id,
      productId: ContainerItem.productId,
      translatedName: ContainerItem.translatedName,
      originalName: ContainerItem.originalName,
      skuHint: ContainerItem.skuHint,
      quantityExpected: ContainerItem.quantityExpected,
      categoryId: Product.categoryId,
      brandId: Product.brandId,
      productSku: Product.sku,
      productName: Product.name,
    })
    .from(ContainerItem)
    .leftJoin(
      Product,
      and(
        eq(ContainerItem.productId, Product.id),
        eq(Product.workspaceId, workspaceId),
      ),
    )
    .where(
      and(
        eq(ContainerItem.containerId, containerId),
        eq(ContainerItem.workspaceId, workspaceId),
      ),
    );

  const matchedProductIds = new Set(
    items.map((i) => i.productId).filter((id): id is string => Boolean(id)),
  );
  const matchedCategoryIds = new Set(
    items.map((i) => i.categoryId).filter((id): id is string => Boolean(id)),
  );
  const matchedBrandIds = new Set(
    items.map((i) => i.brandId).filter((id): id is string => Boolean(id)),
  );

  const profiles = await evaluateWorkspaceCustomerProfiles(tx, {
    workspaceId,
    vendorId,
  });

  const ranked = profiles
    .filter(
      (p) => p.creditGate !== "blocked_overdue" && p.completedOrdersCount > 0,
    )
    .map((p) => {
      const exactProducts = p.topProductIds.filter((pid) =>
        matchedProductIds.has(pid),
      );
      const catHits = p.topCategoryIds.filter((cid) =>
        matchedCategoryIds.has(cid),
      );
      const brandHits = p.topBrandIds.filter((bid) => matchedBrandIds.has(bid));
      const affinityScore =
        exactProducts.length * 5 + catHits.length * 2 + brandHits.length * 2;
      return {
        customerId: p.customerId,
        name: p.name,
        customerType: p.customerType,
        phone: p.phone,
        email: p.email,
        rfmTier: p.rfmTier,
        creditGate: p.creditGate,
        netLtvUsd: p.netLtvUsd,
        completedOrdersCount: p.completedOrdersCount,
        daysSinceLastOrder: p.daysSinceLastOrder,
        exactProductMatches: exactProducts.length,
        categoryMatches: catHits.length,
        affinityScore,
        recommendedProductIds: exactProducts.slice(0, 5),
      };
    })
    .filter((m) => m.affinityScore > 0)
    .sort(
      (a, b) => b.affinityScore - a.affinityScore || b.netLtvUsd - a.netLtvUsd,
    )
    .slice(0, limit);

  return {
    container: {
      id: container.id,
      containerNumber: container.containerNumber,
      status: container.status,
      arrivalDate: container.arrivalDate,
      matchedSkuCount: matchedProductIds.size,
      totalLineCount: items.length,
    },
    buyers: ranked,
  };
}

// ──────────────────────────────────────────────
// 5. Full Customer 360° Dossier (`sales.customer360ById`)
// ──────────────────────────────────────────────

export async function getCustomer360Dossier(
  tx: Db,
  params: {
    workspaceId: string;
    customerId: string;
    vendorId?: string | null;
    canReadReceivables: boolean;
    canReadOrders: boolean;
    canReadPayments: boolean;
  },
) {
  const {
    workspaceId,
    customerId,
    vendorId,
    canReadReceivables,
    canReadOrders,
    canReadPayments,
  } = params;

  const [customer] = await tx
    .select()
    .from(Customer)
    .where(
      and(
        eq(Customer.id, customerId),
        eq(Customer.workspaceId, workspaceId),
        vendorId ? eq(Customer.assignedVendorId, vendorId) : undefined,
      ),
    )
    .limit(1);

  if (!customer) return null;

  const addresses = await tx
    .select()
    .from(CustomerAddress)
    .where(
      and(
        eq(CustomerAddress.customerId, customer.id),
        eq(CustomerAddress.workspaceId, workspaceId),
      ),
    )
    .orderBy(desc(CustomerAddress.isDefault), desc(CustomerAddress.createdAt));

  let assignedVendorName: string | null = null;
  if (customer.assignedVendorId) {
    const [vendorUser] = await tx
      .select({ fullName: UserProfile.fullName, email: UserProfile.email })
      .from(UserProfile)
      .where(eq(UserProfile.id, customer.assignedVendorId))
      .limit(1);
    assignedVendorName = vendorUser?.fullName ?? vendorUser?.email ?? null;
  }

  const allProfiles = await evaluateWorkspaceCustomerProfiles(tx, {
    workspaceId,
    vendorId,
  });
  const intelligence =
    allProfiles.find((p) => p.customerId === customer.id) ?? null;

  let consentEvents: (typeof CustomerConsentEvent.$inferSelect)[] = [];
  let campaignHistory: {
    id: string;
    campaignId: string;
    actionStatus: string;
    updatedAt: Date;
  }[] = [];
  try {
    consentEvents = await tx
      .select()
      .from(CustomerConsentEvent)
      .where(
        and(
          eq(CustomerConsentEvent.customerId, customer.id),
          eq(CustomerConsentEvent.workspaceId, workspaceId),
        ),
      )
      .orderBy(desc(CustomerConsentEvent.createdAt))
      .limit(20);

    campaignHistory = await tx
      .select({
        id: MarketingCampaignMember.id,
        campaignId: MarketingCampaignMember.campaignId,
        actionStatus: MarketingCampaignMember.actionStatus,
        updatedAt: MarketingCampaignMember.updatedAt,
      })
      .from(MarketingCampaignMember)
      .where(
        and(
          eq(MarketingCampaignMember.customerId, customer.id),
          eq(MarketingCampaignMember.workspaceId, workspaceId),
        ),
      )
      .orderBy(desc(MarketingCampaignMember.updatedAt))
      .limit(15);
  } catch (err) {
    if (!isMissingRelationError(err)) throw err;
  }

  // Invoices (Internal + Fiscal SENIAT)
  const invoices = canReadOrders
    ? await tx
        .select({
          id: InternalInvoice.id,
          invoiceNumber: InternalInvoice.invoiceNumber,
          orderId: InternalInvoice.orderId,
          status: InternalInvoice.status,
          subtotal: InternalInvoice.subtotal,
          discount: InternalInvoice.discount,
          tax: InternalInvoice.tax,
          total: InternalInvoice.total,
          issuedAt: InternalInvoice.issuedAt,
          fiscalNumber: FiscalDocument.fiscalInvoiceNumber,
          controlNumber: FiscalDocument.controlNumber,
        })
        .from(InternalInvoice)
        .leftJoin(
          FiscalDocument,
          and(
            eq(FiscalDocument.internalInvoiceId, InternalInvoice.id),
            eq(FiscalDocument.workspaceId, workspaceId),
          ),
        )
        .where(
          and(
            eq(InternalInvoice.workspaceId, workspaceId),
            eq(InternalInvoice.customerId, customer.id),
          ),
        )
        .orderBy(desc(InternalInvoice.issuedAt))
        .limit(50)
    : [];

  // Recent Orders
  const recentOrders = canReadOrders
    ? await tx
        .select({
          id: SalesOrder.id,
          orderNumber: SalesOrder.orderNumber,
          channel: SalesOrder.channel,
          status: SalesOrder.status,
          total: SalesOrder.total,
          totalPaid: SalesOrder.totalPaid,
          campaignId: SalesOrder.campaignId,
          createdAt: SalesOrder.createdAt,
        })
        .from(SalesOrder)
        .where(
          and(
            eq(SalesOrder.workspaceId, workspaceId),
            eq(SalesOrder.customerId, customer.id),
          ),
        )
        .orderBy(desc(SalesOrder.createdAt))
        .limit(50)
    : [];

  // Purchased Products & Replenishment Metrics (0% cost columns!)
  const itemLines = canReadOrders
    ? await tx
        .select({
          productId: Product.id,
          sku: Product.sku,
          name: Product.name,
          brandName: Brand.name,
          categoryName: Category.name,
          quantity: OrderItem.quantity,
          unitPrice: OrderItem.unitPrice,
          lineTotal: OrderItem.lineTotal,
          orderedAt: SalesOrder.createdAt,
        })
        .from(OrderItem)
        .innerJoin(
          SalesOrder,
          and(
            eq(OrderItem.orderId, SalesOrder.id),
            eq(SalesOrder.workspaceId, workspaceId),
            eq(SalesOrder.customerId, customer.id),
            sql`${SalesOrder.status} NOT IN ('draft', 'cancelled', 'returned')`,
          ),
        )
        .innerJoin(
          Product,
          and(
            eq(OrderItem.productId, Product.id),
            eq(Product.workspaceId, workspaceId),
          ),
        )
        .leftJoin(
          Brand,
          and(
            eq(Product.brandId, Brand.id),
            eq(Brand.workspaceId, workspaceId),
          ),
        )
        .leftJoin(
          Category,
          and(
            eq(Product.categoryId, Category.id),
            eq(Category.workspaceId, workspaceId),
          ),
        )
        .orderBy(asc(SalesOrder.createdAt))
    : [];

  const boughtProdIds = [...new Set(itemLines.map((l) => l.productId))];
  const stockMap = new Map<string, number>();
  if (boughtProdIds.length > 0) {
    const stocks = await tx
      .select({
        productId: StockLedger.productId,
        qty: sql<number>`COALESCE(SUM(${StockLedger.quantity}), 0)::int`,
      })
      .from(StockLedger)
      .where(
        and(
          eq(StockLedger.workspaceId, workspaceId),
          inArray(StockLedger.productId, boughtProdIds),
        ),
      )
      .groupBy(StockLedger.productId);
    for (const s of stocks) stockMap.set(s.productId, Number(s.qty));
  }

  const prodAggMap = new Map<
    string,
    {
      productId: string;
      sku: string;
      name: string;
      brandName: string | null;
      categoryName: string | null;
      totalUnits: number;
      totalRevenueUsd: number;
      ordersCount: number;
      lastUnitPriceUsd: number;
      lastPurchasedAt: Date;
      points: { purchasedAtMs: number; quantity: number }[];
    }
  >();

  for (const l of itemLines) {
    let agg = prodAggMap.get(l.productId);
    const dt = new Date(l.orderedAt);
    if (!agg) {
      agg = {
        productId: l.productId,
        sku: l.sku,
        name: l.name,
        brandName: l.brandName ?? null,
        categoryName: l.categoryName ?? null,
        totalUnits: 0,
        totalRevenueUsd: 0,
        ordersCount: 0,
        lastUnitPriceUsd: Number(l.unitPrice),
        lastPurchasedAt: dt,
        points: [],
      };
      prodAggMap.set(l.productId, agg);
    }
    agg.totalUnits += Number(l.quantity);
    agg.totalRevenueUsd = addMoney(agg.totalRevenueUsd, Number(l.lineTotal));
    agg.ordersCount += 1;
    agg.lastUnitPriceUsd = roundMoney2(Number(l.unitPrice));
    agg.lastPurchasedAt = dt;
    agg.points.push({
      purchasedAtMs: dt.getTime(),
      quantity: Number(l.quantity),
    });
  }

  const purchasedProducts = [...prodAggMap.values()]
    .map((p) => ({
      productId: p.productId,
      sku: p.sku,
      name: p.name,
      brandName: p.brandName,
      categoryName: p.categoryName,
      totalUnits: p.totalUnits,
      totalRevenueUsd: p.totalRevenueUsd,
      ordersCount: p.ordersCount,
      lastUnitPriceUsd: p.lastUnitPriceUsd,
      lastPurchasedAt: p.lastPurchasedAt,
      inStockUnits: stockMap.get(p.productId) ?? 0,
      replenishment: computeReplenishmentMetrics(p.points),
    }))
    .sort((a, b) => b.totalRevenueUsd - a.totalRevenueUsd);

  // Recent Payments (joined via customer's orders)
  const orderIdsForPay = recentOrders.map((o) => o.id);
  const recentPayments =
    canReadPayments && orderIdsForPay.length > 0
      ? await tx
          .select({
            id: Payment.id,
            orderId: Payment.orderId,
            method: Payment.method,
            amount: Payment.amount,
            reference: Payment.reference,
            isValidated: Payment.isValidated,
            createdAt: Payment.createdAt,
          })
          .from(Payment)
          .where(
            and(
              eq(Payment.workspaceId, workspaceId),
              inArray(Payment.orderId, orderIdsForPay),
            ),
          )
          .orderBy(desc(Payment.createdAt))
          .limit(30)
      : [];

  // Receivables detail ONLY when caller has `receivables.read`!
  let receivablesSummary: {
    currentBalanceUsd: number;
    overdueUsd: number;
    openCount: number;
  } | null = null;
  if (canReadReceivables) {
    const arList = await tx
      .select({
        status: AccountReceivable.status,
        balance: AccountReceivable.balance,
        dueDate: AccountReceivable.dueDate,
      })
      .from(AccountReceivable)
      .where(
        and(
          eq(AccountReceivable.workspaceId, workspaceId),
          eq(AccountReceivable.customerId, customer.id),
          ne(AccountReceivable.status, "paid"),
          ne(AccountReceivable.status, "written_off"),
        ),
      );
    const nowMs = Date.now();
    let overdueUsd = 0;
    for (const ar of arList) {
      const b = Number(ar.balance);
      if (
        b > 0.005 &&
        (ar.status === "overdue" || new Date(ar.dueDate).getTime() < nowMs)
      ) {
        overdueUsd = addMoney(overdueUsd, b);
      }
    }
    receivablesSummary = {
      currentBalanceUsd: roundMoney2(Number(customer.balance ?? 0)),
      overdueUsd,
      openCount: arList.length,
    };
  }

  const { balance: _rawBalance, ...safeCustomer } = customer;

  return {
    customer: {
      ...safeCustomer,
      ...(canReadReceivables ? { balance: customer.balance } : {}),
      assignedVendorName,
      addresses,
    },
    intelligence,
    receivablesSummary,
    consentEvents,
    campaignHistory,
    invoices,
    purchasedProducts,
    recentOrders,
    recentPayments,
  };
}

// ──────────────────────────────────────────────
// 6. Export Audience Builder (Internal Follow-Up List + Hashed SHA-256 Ads Match)
// ──────────────────────────────────────────────

export async function buildExportAudienceRows(
  tx: Db,
  params: {
    workspaceId: string;
    input: ExportAudienceInput;
    vendorId?: string | null;
  },
) {
  const { workspaceId, input, vendorId } = params;
  const allProfiles = await evaluateWorkspaceCustomerProfiles(tx, {
    workspaceId,
    vendorId,
  });

  let targetProfiles = applySegmentFilterToProfiles(
    allProfiles,
    input.segmentFilter,
  );

  if (input.campaignId) {
    const members = await tx
      .select({ customerId: MarketingCampaignMember.customerId })
      .from(MarketingCampaignMember)
      .where(
        and(
          eq(MarketingCampaignMember.workspaceId, workspaceId),
          eq(MarketingCampaignMember.campaignId, input.campaignId),
        ),
      );
    const memberSet = new Set(members.map((m) => m.customerId));
    targetProfiles = targetProfiles.filter((p) => memberSet.has(p.customerId));
  }

  // Always exclude suppressed contacts
  const unsuppressed = targetProfiles.filter(
    (p) => !p.isSuppressed && p.creditGate !== "blocked_overdue",
  );

  if (input.mode === "hashed_ads_audience") {
    // Google Ads Customer Match / Meta Custom Audiences:
    // Strictly requires `ads_match` opt-in OR explicit non-opted-out commercial consent,
    // and emits ONLY SHA-256 hex digests — ZERO cleartext names, emails, phones, or RIFs!
    const consented = unsuppressed.filter(
      (p) => p.adsMatchConsent === "opted_in" || p.emailConsent === "opted_in",
    );

    const hashedRows = consented
      .map((p) => {
        const normEmail = normalizeEmailForAdsHash(p.email);
        const normPhone = normalizePhoneE164ForAdsHash(p.phone);
        if (!normEmail && !normPhone) return null;
        return {
          email_sha256: normEmail ? sha256LowerHex(normEmail) : "",
          phone_sha256: normPhone ? sha256LowerHex(normPhone) : "",
          country_code: "VE",
          cohort: p.cohortClass,
          rfm_tier: p.rfmTier,
          ltv_usd: p.netLtvUsd,
        };
      })
      .filter((r): r is NonNullable<typeof r> => r !== null);

    return {
      mode: "hashed_ads_audience" as const,
      count: hashedRows.length,
      hashedRows,
      internalRows: [],
    };
  }

  // Internal Sales Call / Follow-Up Sheet (0% FOB/cost, 0% raw AR debt!)
  const internalRows = unsuppressed.map((p) => ({
    customerId: p.customerId,
    nombre: p.name,
    tipoCliente: p.customerType,
    cohorte: p.cohortClass,
    segmentoRfm: p.rfmTier,
    comprasCerradas: p.completedOrdersCount,
    ltvNetoUsd: p.netLtvUsd,
    ticketPromedioUsd: p.aovUsd,
    diasSinComprar: p.daysSinceLastOrder ?? "",
    estadoPoliticaComercial: p.creditGate,
    canalPreferido: p.preferredChannel,
    telefono: p.phone ?? "",
    correo: p.email ?? "",
    ciudad: p.city ?? "",
    estado: p.state ?? "",
  }));

  return {
    mode: "internal_sales_list" as const,
    count: internalRows.length,
    hashedRows: [],
    internalRows,
  };
}
