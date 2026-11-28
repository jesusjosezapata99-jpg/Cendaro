/**
 * Cendaro — Customer 360°, Dual-RFM, Replenishment & In-ERP Campaigns Contracts
 *
 * Strictly isomorphic (`zod/v4`, zero Node-only imports) so both `@cendaro/api`
 * and `@cendaro/erp` share exact domain types, filter schemas, RFM scoring,
 * unit-weighted replenishment math, credit-health gating, and PII normalization.
 */
import { z } from "zod/v4";

import { CUSTOMER_TYPES } from "./fiscal";
import { roundMoney2 } from "./money";

// ──────────────────────────────────────────────
// Domain Enums & Types
// ──────────────────────────────────────────────

export const CUSTOMER_COHORT_CLASSES = ["b2b_wholesale", "b2c_retail"] as const;

export type CustomerCohortClass = (typeof CUSTOMER_COHORT_CLASSES)[number];

export const customerCohortClassSchema = z.enum(CUSTOMER_COHORT_CLASSES);

export const RFM_TIERS = [
  "champions",
  "loyal",
  "potential_loyalist",
  "new_customer",
  "at_risk",
  "cant_lose",
  "hibernating",
] as const;

export type RfmTier = (typeof RFM_TIERS)[number];

export const rfmTierSchema = z.enum(RFM_TIERS);

export const CREDIT_MARKETING_GATES = [
  "eligible_credit_vip",
  "cash_prepaid_only",
  "blocked_overdue",
] as const;

export type CreditMarketingGate = (typeof CREDIT_MARKETING_GATES)[number];

export const creditMarketingGateSchema = z.enum(CREDIT_MARKETING_GATES);

export const CONSENT_CHANNELS = ["email", "whatsapp", "ads_match"] as const;

export type ConsentChannel = (typeof CONSENT_CHANNELS)[number];

export const consentChannelSchema = z.enum(CONSENT_CHANNELS);

export const CONSENT_STATUSES = [
  "opted_in",
  "opted_out",
  "suppressed",
] as const;

export type ConsentStatus = (typeof CONSENT_STATUSES)[number];

export const consentStatusSchema = z.enum(CONSENT_STATUSES);

export const CAMPAIGN_STATUSES = [
  "draft",
  "active",
  "completed",
  "archived",
] as const;

export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

export const campaignStatusSchema = z.enum(CAMPAIGN_STATUSES);

export const CAMPAIGN_MEMBER_ACTION_STATUSES = [
  "pending",
  "contacted",
  "quoted",
  "converted",
  "skipped",
] as const;

export type CampaignMemberActionStatus =
  (typeof CAMPAIGN_MEMBER_ACTION_STATUSES)[number];

export const campaignMemberActionStatusSchema = z.enum(
  CAMPAIGN_MEMBER_ACTION_STATUSES,
);

export const CAMPAIGN_OBJECTIVES = [
  "replenishment",
  "win_back",
  "container_arrival",
  "vip_upsell",
  "cross_sell",
  "general_commercial",
] as const;

export type CampaignObjective = (typeof CAMPAIGN_OBJECTIVES)[number];

export const campaignObjectiveSchema = z.enum(CAMPAIGN_OBJECTIVES);

// ──────────────────────────────────────────────
// Declarative Segment Filter & Campaign Schemas
// ──────────────────────────────────────────────

export const marketingSegmentFilterSchema = z.object({
  search: z.string().trim().max(128).optional(),
  cohortClass: customerCohortClassSchema.optional(),
  rfmTiers: z.array(rfmTierSchema).max(7).optional(),
  customerTypes: z.array(z.enum(CUSTOMER_TYPES)).max(6).optional(),
  creditGates: z.array(creditMarketingGateSchema).max(3).optional(),
  categoryIds: z.array(z.string().uuid()).max(50).optional(),
  brandIds: z.array(z.string().uuid()).max(50).optional(),
  productIds: z.array(z.string().uuid()).max(50).optional(),
  tagIds: z.array(z.string().uuid()).max(50).optional(),
  states: z.array(z.string().trim().max(64)).max(30).optional(),
  cities: z.array(z.string().trim().max(64)).max(50).optional(),
  minNetLtvUsd: z.number().nonnegative().optional(),
  maxNetLtvUsd: z.number().nonnegative().optional(),
  minOrdersCount: z.number().int().nonnegative().optional(),
  minDaysSinceLastOrder: z.number().int().nonnegative().optional(),
  maxDaysSinceLastOrder: z.number().int().nonnegative().optional(),
  requiredConsentChannel: consentChannelSchema.optional(),
  assignedVendorId: z.string().uuid().optional(),
  excludeBlockedOverdue: z.boolean().default(true),
});

export type MarketingSegmentFilter = z.infer<
  typeof marketingSegmentFilterSchema
>;

export const saveMarketingSegmentInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2).max(128),
  description: z.string().trim().max(512).optional(),
  filterDefinition: marketingSegmentFilterSchema,
});

export type SaveMarketingSegmentInput = z.infer<
  typeof saveMarketingSegmentInputSchema
>;

export const createMarketingCampaignInputSchema = z.object({
  name: z.string().trim().min(2).max(160),
  code: z
    .string()
    .trim()
    .min(3)
    .max(32)
    .regex(/^[A-Z0-9_-]+$/i, "Usa solo letras, números, guiones o piso")
    .optional(),
  objective: campaignObjectiveSchema.default("general_commercial"),
  segmentId: z.string().uuid().optional(),
  targetContainerId: z.string().uuid().optional(),
  adHocFilter: marketingSegmentFilterSchema.optional(),
  explicitCustomerIds: z.array(z.string().uuid()).max(2000).optional(),
  notes: z.string().trim().max(2000).optional(),
});

export type CreateMarketingCampaignInput = z.infer<
  typeof createMarketingCampaignInputSchema
>;

export const recordCustomerConsentInputSchema = z.object({
  customerId: z.string().uuid(),
  channel: consentChannelSchema,
  status: z.enum(["opted_in", "opted_out"]),
  source: z
    .enum(["pos_checkout", "sales_order", "crm_manual"])
    .default("crm_manual"),
  legalBasis: z.string().trim().max(128).default("explicit_opt_in"),
});

export type RecordCustomerConsentInput = z.infer<
  typeof recordCustomerConsentInputSchema
>;

export const exportAudienceInputSchema = z.object({
  mode: z.enum(["internal_sales_list", "hashed_ads_audience"]),
  campaignId: z.string().uuid().optional(),
  segmentFilter: marketingSegmentFilterSchema.optional(),
});

export type ExportAudienceInput = z.infer<typeof exportAudienceInputSchema>;

// ──────────────────────────────────────────────
// Pure Commercial Intelligence Algorithms
// ──────────────────────────────────────────────

export function resolveCustomerCohortClass(
  customerType: string | null | undefined,
): CustomerCohortClass {
  if (
    customerType === "wholesale" ||
    customerType === "distributor" ||
    customerType === "vip" ||
    customerType === "vendor_client"
  ) {
    return "b2b_wholesale";
  }
  return "b2c_retail";
}

export function classifyRfmTier(params: {
  recencyScore: number;
  frequencyScore: number;
  monetaryScore: number;
  ordersCount: number;
}): RfmTier {
  const {
    recencyScore: r,
    frequencyScore: f,
    monetaryScore: m,
    ordersCount,
  } = params;
  if (ordersCount <= 0) {
    return "hibernating";
  }
  if (r >= 4 && f >= 4 && m >= 4 && ordersCount >= 2) {
    return "champions";
  }
  if (r <= 2 && f >= 4 && m >= 4 && ordersCount >= 3) {
    return "cant_lose";
  }
  if (r <= 2 && (f >= 3 || m >= 3) && ordersCount >= 2) {
    return "at_risk";
  }
  if (r >= 4 && ordersCount === 1) {
    return "new_customer";
  }
  if (r >= 3 && f >= 3 && m >= 3 && ordersCount >= 2) {
    return "loyal";
  }
  if (r >= 3 && (f >= 2 || m >= 2)) {
    return "potential_loyalist";
  }
  return "hibernating";
}

export interface RawCustomerRfmInput {
  customerId: string;
  cohortClass: CustomerCohortClass;
  daysSinceLastOrder: number | null;
  ordersCount: number;
  netLtvUsd: number;
}

export interface ComputedCustomerRfmScore {
  customerId: string;
  cohortClass: CustomerCohortClass;
  recencyScore: number;
  frequencyScore: number;
  monetaryScore: number;
  rfmTier: RfmTier;
}

function computeAscendingQuintiles(
  sortedValues: readonly number[],
  value: number,
): number {
  if (sortedValues.length === 0) return 1;
  if (value <= 0) return 1;
  let rank = 0;
  for (const v of sortedValues) {
    if (v <= value) rank++;
    else break;
  }
  const pct = rank / sortedValues.length;
  if (pct > 0.8) return 5;
  if (pct > 0.6) return 4;
  if (pct > 0.4) return 3;
  if (pct > 0.2) return 2;
  return 1;
}

function computeRecencyQuintile(
  sortedDaysAsc: readonly number[],
  days: number | null,
): number {
  if (days === null || !Number.isFinite(days) || sortedDaysAsc.length === 0) {
    return 1;
  }
  // Hard commercial recency guardrails so small cohorts never label 4+ month
  // inactive accounts as "recent" (r >= 3):
  if (days > 180) return 1;

  // Smaller daysSinceLastOrder = MORE recent = HIGHER score (5)
  let rank = 0;
  for (const d of sortedDaysAsc) {
    if (d < days) rank++;
    else break;
  }
  const pct = rank / sortedDaysAsc.length;
  let quantileScore = 1;
  if (pct < 0.2) quantileScore = 5;
  else if (pct < 0.4) quantileScore = 4;
  else if (pct < 0.6) quantileScore = 3;
  else if (pct < 0.8) quantileScore = 2;

  if (days > 90) {
    return Math.min(quantileScore, 2);
  }
  if (days > 60) {
    return Math.min(quantileScore, 3);
  }
  return quantileScore;
}

/**
 * Computes Dual-Distribution RFM scores partitioned independently between
 * `b2b_wholesale` and `b2c_retail` so wholesale order sizes never distort
 * retail loyalty quintiles.
 */
export function computePartitionedRfmScores(
  inputs: readonly RawCustomerRfmInput[],
): Map<string, ComputedCustomerRfmScore> {
  const out = new Map<string, ComputedCustomerRfmScore>();
  const cohorts: CustomerCohortClass[] = ["b2b_wholesale", "b2c_retail"];

  for (const cohort of cohorts) {
    const group = inputs.filter((i) => i.cohortClass === cohort);
    if (group.length === 0) continue;

    const activeGroup = group.filter(
      (g) => g.ordersCount > 0 && g.daysSinceLastOrder !== null,
    );
    const sortedDays = activeGroup
      .map((g) => g.daysSinceLastOrder ?? 9999)
      .sort((a, b) => a - b);
    const sortedFreq = activeGroup
      .map((g) => g.ordersCount)
      .sort((a, b) => a - b);
    const sortedMon = activeGroup.map((g) => g.netLtvUsd).sort((a, b) => a - b);

    for (const row of group) {
      if (row.ordersCount <= 0 || row.daysSinceLastOrder === null) {
        out.set(row.customerId, {
          customerId: row.customerId,
          cohortClass: cohort,
          recencyScore: 1,
          frequencyScore: 1,
          monetaryScore: 1,
          rfmTier: "hibernating",
        });
        continue;
      }
      const r = computeRecencyQuintile(sortedDays, row.daysSinceLastOrder);
      const f = computeAscendingQuintiles(sortedFreq, row.ordersCount);
      const m = computeAscendingQuintiles(sortedMon, row.netLtvUsd);
      out.set(row.customerId, {
        customerId: row.customerId,
        cohortClass: cohort,
        recencyScore: r,
        frequencyScore: f,
        monetaryScore: m,
        rfmTier: classifyRfmTier({
          recencyScore: r,
          frequencyScore: f,
          monetaryScore: m,
          ordersCount: row.ordersCount,
        }),
      });
    }
  }

  return out;
}

export interface ReplenishmentPurchasePoint {
  purchasedAtMs: number;
  quantity: number;
}

export interface ReplenishmentMetrics {
  dailyConsumptionUnits: number;
  estimatedCycleDays: number;
  daysSinceLastPurchase: number;
  depletionPct: number;
  isDueForReorder: boolean;
}

/**
 * Unit-weighted consumption velocity model:
 * Given >= 2 chronological purchases of a SKU by a customer, estimates daily
 * unit burn rate from prior intervals and calculates what % of the LAST
 * purchase quantity has already been consumed as of `nowMs`.
 */
export function computeReplenishmentMetrics(
  purchases: readonly ReplenishmentPurchasePoint[],
  nowMs: number = Date.now(),
): ReplenishmentMetrics | null {
  if (purchases.length < 2) return null;
  const sorted = [...purchases].sort(
    (a, b) => a.purchasedAtMs - b.purchasedAtMs,
  );
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (!first || !last) return null;

  const spanDays = (last.purchasedAtMs - first.purchasedAtMs) / 86_400_000;
  if (spanDays < 1) return null;

  let consumedUnitsPriorToLast = 0;
  for (let i = 0; i < sorted.length - 1; i++) {
    consumedUnitsPriorToLast += Math.max(0, sorted[i]?.quantity ?? 0);
  }
  if (consumedUnitsPriorToLast <= 0 || last.quantity <= 0) return null;

  const dailyRate = consumedUnitsPriorToLast / spanDays;
  if (dailyRate <= 0) return null;

  const estimatedCycleDays = Math.max(1, last.quantity / dailyRate);
  const daysSinceLastPurchase = Math.max(
    0,
    (nowMs - last.purchasedAtMs) / 86_400_000,
  );
  const depletionPct = Math.min(
    250,
    roundMoney2((daysSinceLastPurchase / estimatedCycleDays) * 100),
  );

  return {
    dailyConsumptionUnits: Math.round(dailyRate * 1000) / 1000,
    estimatedCycleDays: roundMoney2(estimatedCycleDays),
    daysSinceLastPurchase: roundMoney2(daysSinceLastPurchase),
    depletionPct,
    isDueForReorder: depletionPct >= 80,
  };
}

/**
 * Evaluates ERP credit health into a sanitized marketing policy gate without
 * exposing raw AR balances or overdue amounts to non-finance roles.
 */
export function evaluateCreditMarketingGate(params: {
  overdueBalanceUsd: number;
  creditLimitUsd: number;
  currentBalanceUsd: number;
  onTimeSettledRatio: number;
}): CreditMarketingGate {
  if (params.overdueBalanceUsd > 0.005) {
    return "blocked_overdue";
  }
  const availableHeadroom = params.creditLimitUsd - params.currentBalanceUsd;
  if (
    params.creditLimitUsd > 0 &&
    availableHeadroom >= 25 &&
    params.onTimeSettledRatio >= 0.9
  ) {
    return "eligible_credit_vip";
  }
  return "cash_prepaid_only";
}

/**
 * Canonical normalization required by Google Ads Customer Match & Meta Custom Audiences
 * prior to SHA-256 hashing.
 */
export function normalizeEmailForAdsHash(
  rawEmail: string | null | undefined,
): string | null {
  if (!rawEmail) return null;
  const trimmed = rawEmail.trim().toLowerCase();
  if (!trimmed.includes("@") || trimmed.length < 5) return null;
  const [local, domain] = trimmed.split("@");
  if (!local || !domain) return null;
  if (domain === "gmail.com" || domain === "googlemail.com") {
    const noPlus = (local.split("+")[0] ?? local).replace(/\./g, "");
    return `${noPlus}@gmail.com`;
  }
  return `${local}@${domain}`;
}

export function normalizePhoneE164ForAdsHash(
  rawPhone: string | null | undefined,
  defaultCountryDialCode = "58",
): string | null {
  if (!rawPhone) return null;
  let digits = rawPhone.replace(/\D+/g, "");
  if (digits.length < 7) return null;
  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  } else if (digits.startsWith("0") && digits.length === 11) {
    // Venezuelan local mobile/landline e.g. 04141234567 -> 584141234567
    digits = `${defaultCountryDialCode}${digits.slice(1)}`;
  } else if (digits.length === 10 && defaultCountryDialCode === "58") {
    digits = `${defaultCountryDialCode}${digits}`;
  }
  if (digits.length < 10 || digits.length > 15) return null;
  return `+${digits}`;
}
