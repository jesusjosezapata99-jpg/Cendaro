import { describe, expect, it, vi } from "vitest";

import {
  computePartitionedRfmScores,
  computeReplenishmentMetrics,
  evaluateCreditMarketingGate,
  normalizeEmailForAdsHash,
  normalizePhoneE164ForAdsHash,
  resolveCustomerCohortClass,
  subtractMoney,
} from "@cendaro/validators";

import type { EvaluatedCustomerProfile } from "../services/crm/customer-intelligence";
import {
  applyCustomerMarketingConsent,
  applySegmentFilterToProfiles,
  buildExportAudienceRows,
} from "../services/crm/customer-intelligence";
import {
  attributeOrderToCampaignIfPresent,
  cancelInternalInvoiceOnReversal,
  ensureInternalInvoiceForOrder,
} from "../services/order-lifecycle";

const WS_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const CUST_A = "33333333-3333-4333-8333-333333333333";
const CUST_B = "44444444-4444-4444-8444-444444444444";
const ORDER_1 = "55555555-5555-4555-8555-555555555555";
const PROD_1 = "66666666-6666-4666-8666-666666666666";
const CAMP_1 = "77777777-7777-4777-8777-777777777777";

function makeProfile(
  overrides: Partial<EvaluatedCustomerProfile> & { customerId: string },
): EvaluatedCustomerProfile {
  return {
    customerId: overrides.customerId,
    name: overrides.name ?? "Inversiones Los Andes C.A.",
    legalName: overrides.legalName ?? "Inversiones Los Andes C.A.",
    identification: overrides.identification ?? "J-31234567-8",
    customerType: overrides.customerType ?? "wholesale",
    phone: overrides.phone ?? "0414-1234567",
    phone2: overrides.phone2 ?? null,
    email: overrides.email ?? "Compras@LosAndes.com.ve",
    address: overrides.address ?? "Zona Industrial La Quizanda, Valencia",
    assignedVendorId: overrides.assignedVendorId ?? null,
    cohortClass: overrides.cohortClass ?? "b2b_wholesale",
    grossOrdersUsd: overrides.grossOrdersUsd ?? 5000,
    creditNotesUsd: overrides.creditNotesUsd ?? 500,
    netLtvUsd: overrides.netLtvUsd ?? 4500,
    aovUsd: overrides.aovUsd ?? 1500,
    completedOrdersCount: overrides.completedOrdersCount ?? 3,
    invoicedCount: overrides.invoicedCount ?? 3,
    firstOrderAt: overrides.firstOrderAt ?? new Date("2026-06-01T12:00:00Z"),
    lastOrderAt: overrides.lastOrderAt ?? new Date("2026-11-20T12:00:00Z"),
    daysSinceLastOrder: overrides.daysSinceLastOrder ?? 8,
    avgInterpurchaseDays: overrides.avgInterpurchaseDays ?? 25,
    rfmRecency: overrides.rfmRecency ?? 5,
    rfmFrequency: overrides.rfmFrequency ?? 5,
    rfmMonetary: overrides.rfmMonetary ?? 5,
    rfmTier: overrides.rfmTier ?? "champions",
    creditGate: overrides.creditGate ?? "eligible_credit_vip",
    emailConsent: overrides.emailConsent ?? "opted_in",
    whatsappConsent: overrides.whatsappConsent ?? "opted_in",
    adsMatchConsent: overrides.adsMatchConsent ?? "opted_in",
    preferredChannel: overrides.preferredChannel ?? "whatsapp",
    isSuppressed: overrides.isSuppressed ?? false,
    topCategoryIds: overrides.topCategoryIds ?? [],
    topBrandIds: overrides.topBrandIds ?? [],
    topProductIds: overrides.topProductIds ?? [PROD_1],
    tags: overrides.tags ?? [],
    city: overrides.city ?? "Valencia",
    state: overrides.state ?? "Carabobo",
  };
}

describe("Customer 360°, Dual-RFM, Replenishment Radar & Campaigns Suite", () => {
  it("partitions B2B wholesale vs B2C retail RFM quintiles independently so bulk tickets never crush retail loyalty", () => {
    expect(resolveCustomerCohortClass("wholesale")).toBe("b2b_wholesale");
    expect(resolveCustomerCohortClass("distributor")).toBe("b2b_wholesale");
    expect(resolveCustomerCohortClass("retail")).toBe("b2c_retail");
    expect(resolveCustomerCohortClass("marketplace")).toBe("b2c_retail");

    const scores = computePartitionedRfmScores([
      // B2B Wholesale cohort ($15k - $85k)
      {
        customerId: "b2b-top",
        cohortClass: "b2b_wholesale",
        daysSinceLastOrder: 4,
        ordersCount: 12,
        netLtvUsd: 85_000,
      },
      {
        customerId: "b2b-low",
        cohortClass: "b2b_wholesale",
        daysSinceLastOrder: 195,
        ordersCount: 1,
        netLtvUsd: 2_500,
      },
      // B2C Retail cohort ($30 - $420)
      {
        customerId: "b2c-champion",
        cohortClass: "b2c_retail",
        daysSinceLastOrder: 3,
        ordersCount: 9,
        netLtvUsd: 420,
      },
      {
        customerId: "b2c-mid-1",
        cohortClass: "b2c_retail",
        daysSinceLastOrder: 25,
        ordersCount: 3,
        netLtvUsd: 110,
      },
      {
        customerId: "b2c-mid-2",
        cohortClass: "b2c_retail",
        daysSinceLastOrder: 45,
        ordersCount: 2,
        netLtvUsd: 65,
      },
      {
        customerId: "b2c-dormant",
        cohortClass: "b2c_retail",
        daysSinceLastOrder: 210,
        ordersCount: 1,
        netLtvUsd: 30,
      },
    ]);

    const retailChamp = scores.get("b2c-champion");
    expect(retailChamp?.monetaryScore).toBe(5);
    expect(retailChamp?.frequencyScore).toBe(5);
    expect(retailChamp?.recencyScore).toBe(5);
    expect(retailChamp?.rfmTier).toBe("champions");

    const dormantB2b = scores.get("b2b-low");
    expect(dormantB2b?.recencyScore).toBe(1);
    expect(dormantB2b?.rfmTier).toBe("hibernating");
  });

  it("deducts applied credit notes from Net LTV and filters out blocked_overdue and unconsented profiles", () => {
    const netLtv = Math.max(0, subtractMoney(5_000, 500));
    expect(netLtv).toBe(4_500);

    const vip = makeProfile({
      customerId: CUST_A,
      netLtvUsd: netLtv,
      creditGate: "eligible_credit_vip",
      whatsappConsent: "opted_in",
    });
    const overdue = makeProfile({
      customerId: CUST_B,
      name: "Comercial Morosa C.A.",
      creditGate: "blocked_overdue",
      whatsappConsent: "opted_in",
    });
    const suppressed = makeProfile({
      customerId: "88888888-8888-4888-8888-888888888888",
      isSuppressed: true,
      whatsappConsent: "suppressed",
    });

    const filtered = applySegmentFilterToProfiles([vip, overdue, suppressed], {
      excludeBlockedOverdue: true,
      requiredConsentChannel: "whatsapp",
    });

    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.customerId).toBe(CUST_A);
  });

  it("computes unit-weighted consumption velocity and flags >=80% depletion for reorder", () => {
    const dayMs = 86_400_000;
    const t0 = Date.UTC(2026, 8, 1);
    // Bought 30 units at t0, consumed over 30 days (1 unit/day), then bought 20 units at t0 + 30d.
    // 18 days after the 20-unit purchase => 90% depleted!
    const metrics = computeReplenishmentMetrics(
      [
        { purchasedAtMs: t0, quantity: 30 },
        { purchasedAtMs: t0 + 30 * dayMs, quantity: 20 },
      ],
      t0 + 48 * dayMs,
    );

    expect(metrics).not.toBeNull();
    expect(metrics?.dailyConsumptionUnits).toBeCloseTo(1, 3);
    expect(metrics?.estimatedCycleDays).toBe(20);
    expect(metrics?.depletionPct).toBe(90);
    expect(metrics?.isDueForReorder).toBe(true);

    // Single purchase cannot infer burn velocity
    expect(
      computeReplenishmentMetrics(
        [{ purchasedAtMs: t0, quantity: 10 }],
        t0 + 15 * dayMs,
      ),
    ).toBeNull();
  });

  it("evaluates credit health into sanitized marketing gates without leaking AR debt", () => {
    expect(
      evaluateCreditMarketingGate({
        overdueBalanceUsd: 120.5,
        creditLimitUsd: 5000,
        currentBalanceUsd: 120.5,
        onTimeSettledRatio: 0.95,
      }),
    ).toBe("blocked_overdue");

    expect(
      evaluateCreditMarketingGate({
        overdueBalanceUsd: 0,
        creditLimitUsd: 5000,
        currentBalanceUsd: 1000,
        onTimeSettledRatio: 0.95,
      }),
    ).toBe("eligible_credit_vip");

    expect(
      evaluateCreditMarketingGate({
        overdueBalanceUsd: 0,
        creditLimitUsd: 0,
        currentBalanceUsd: 0,
        onTimeSettledRatio: 1,
      }),
    ).toBe("cash_prepaid_only");
  });

  it("idempotently issues InternalInvoice on order close, cancels on reversal, and attributes closed-loop campaign ROI", async () => {
    const insertedInvoices: Record<string, unknown>[] = [];
    const insertedInvoiceItems: Record<string, unknown>[] = [];
    const updatedInvoices: Record<string, unknown>[] = [];
    const updatedCampaigns: Record<string, unknown>[] = [];
    let existingInvoice: { id: string; invoiceNumber: string } | null = null;

    const mockDb = {
      select: vi.fn().mockImplementation((shape?: Record<string, unknown>) => ({
        from: () => ({
          where: () => {
            if (shape && "total" in shape) {
              return Promise.resolve([{ total: 240.5 }, { total: 159.5 }]);
            }
            return {
              limit: () =>
                Promise.resolve(existingInvoice ? [existingInvoice] : []),
            };
          },
        }),
      })),
      insert: vi.fn().mockImplementation(() => ({
        values: (vals: unknown) => {
          if (Array.isArray(vals)) {
            insertedInvoiceItems.push(...(vals as Record<string, unknown>[]));
            return Promise.resolve();
          }
          insertedInvoices.push(vals as Record<string, unknown>);
          return {
            returning: () => {
              existingInvoice = {
                id: "99999999-9999-4999-8999-999999999999",
                invoiceNumber: "FAC-000145",
              };
              return Promise.resolve([existingInvoice]);
            },
          };
        },
      })),
      update: vi.fn().mockImplementation(() => ({
        set: (patch: Record<string, unknown>) => ({
          where: () => {
            if ("attributedRevenueUsd" in patch) {
              updatedCampaigns.push(patch);
            } else if ("status" in patch) {
              updatedInvoices.push(patch);
            }
            return Promise.resolve();
          },
        }),
      })),
    };

    const ctx = {
      db: mockDb as unknown as Parameters<
        typeof ensureInternalInvoiceForOrder
      >[0]["db"],
      user: { id: USER_ID },
      workspace: {
        workspaceId: WS_ID,
        memberId: "00000000-0000-4000-8000-000000000001",
        role: "admin" as const,
        plan: "enterprise" as const,
      },
    };

    const first = await ensureInternalInvoiceForOrder(
      ctx,
      {
        id: ORDER_1,
        orderNumber: "ORD-000145",
        customerId: CUST_A,
        subtotal: 240.5,
        discount: 0,
        total: 240.5,
      },
      [{ productId: PROD_1, quantity: 2, unitPrice: 120.25, discount: 0 }],
    );
    expect(first?.invoiceNumber).toBe("FAC-000145");
    expect(insertedInvoices).toHaveLength(1);
    expect(insertedInvoiceItems).toHaveLength(1);

    // Duplicate call returns existing invoice without inserting a second row
    const second = await ensureInternalInvoiceForOrder(ctx, {
      id: ORDER_1,
      orderNumber: "ORD-000145",
      customerId: CUST_A,
      subtotal: 240.5,
      discount: 0,
      total: 240.5,
    });
    expect(second?.id).toBe(first?.id);
    expect(insertedInvoices).toHaveLength(1);

    // Campaign attribution recomputes exact USD sum
    await attributeOrderToCampaignIfPresent(ctx, {
      id: ORDER_1,
      customerId: CUST_A,
      campaignId: CAMP_1,
    });
    expect(updatedCampaigns[0]?.attributedOrdersCount).toBe(2);
    expect(updatedCampaigns[0]?.attributedRevenueUsd).toBe(400);

    // Reversal cancels issued internal invoice
    await cancelInternalInvoiceOnReversal(ctx, ORDER_1);
    expect(updatedInvoices[0]?.status).toBe("cancelled");
  });

  it("records boolean profile consent + WORM consent events and exports SHA-256 hashed audiences with 0% cleartext PII, FOB cost, or AR debt", async () => {
    expect(normalizeEmailForAdsHash("  Ventas.Test+promo@Gmail.COM ")).toBe(
      "ventastest@gmail.com",
    );
    expect(normalizePhoneE164ForAdsHash("0414-123-4567")).toBe("+584141234567");

    const insertedProfiles: Record<string, unknown>[] = [];
    const insertedConsentEvents: Record<string, unknown>[][] = [];

    const consentMockDb = {
      select: vi.fn().mockImplementation(() => ({
        from: () => ({
          where: () => ({
            limit: () => Promise.resolve([]),
          }),
        }),
      })),
      insert: vi.fn().mockImplementation(() => ({
        values: (vals: unknown) => {
          if (Array.isArray(vals)) {
            insertedConsentEvents.push(vals as Record<string, unknown>[]);
          } else {
            insertedProfiles.push(vals as Record<string, unknown>);
          }
          return Promise.resolve();
        },
      })),
    };

    await applyCustomerMarketingConsent(
      consentMockDb as unknown as Parameters<
        typeof applyCustomerMarketingConsent
      >[0],
      {
        workspaceId: WS_ID,
        customerId: CUST_A,
        actorId: USER_ID,
        consent: {
          whatsappConsent: true,
          adsMatchConsent: true,
          consentSource: "pos_checkout",
        },
      },
    );

    expect(insertedProfiles[0]?.whatsappConsent).toBe(true);
    expect(insertedProfiles[0]?.adsMatchConsent).toBe(true);
    expect(insertedConsentEvents[0]).toHaveLength(2);
    expect(insertedConsentEvents[0]?.[0]?.actorUserId).toBe(USER_ID);
    expect(insertedConsentEvents[0]?.[0]?.newStatus).toBe("opted_in");

    // Export audience verification over mock DB returning 1 opted-in customer + 1 opted-out customer
    let selectCall = 0;
    const exportMockDb = {
      select: vi.fn().mockImplementation(() => ({
        from: () => ({
          innerJoin: function () {
            return this;
          },
          where: () => {
            selectCall++;
            if (selectCall === 1) {
              // Customers
              return {
                orderBy: () =>
                  Promise.resolve([
                    {
                      id: CUST_A,
                      name: "Repuestos Oriente C.A.",
                      legalName: "Repuestos Oriente C.A.",
                      identification: "J-40112233-4",
                      customerType: "wholesale",
                      phone: "0412-5556677",
                      phone2: null,
                      email: "gerencia@repuestosoriente.com",
                      address: "Puerto La Cruz",
                      assignedVendorId: null,
                      creditLimit: 5000,
                      balance: 850,
                    },
                    {
                      id: CUST_B,
                      name: "Cliente Sin OptIn",
                      legalName: null,
                      identification: "V-18222333",
                      customerType: "retail",
                      phone: "0416-9998877",
                      phone2: null,
                      email: "privado@correo.com",
                      address: "Caracas",
                      assignedVendorId: null,
                      creditLimit: 0,
                      balance: 0,
                    },
                  ]),
              };
            }
            if (selectCall === 2) {
              // Orders
              return {
                orderBy: () =>
                  Promise.resolve([
                    {
                      id: ORDER_1,
                      customerId: CUST_A,
                      total: 1250,
                      status: "invoiced",
                      createdAt: new Date("2026-11-15T10:00:00Z"),
                    },
                  ]),
              };
            }
            if (selectCall === 4) {
              // Invoice counts groupBy
              return {
                groupBy: () =>
                  Promise.resolve([{ customerId: CUST_A, cnt: 1 }]),
              };
            }
            if (selectCall === 6) {
              // Affinity groupBy
              return {
                groupBy: () => Promise.resolve([]),
              };
            }
            if (selectCall === 7) {
              // Addresses orderBy
              return {
                orderBy: () => Promise.resolve([]),
              };
            }
            if (selectCall === 8) {
              // Consent rows (only CUST_A opted into adsMatch)
              return Promise.resolve([
                {
                  customerId: CUST_A,
                  workspaceId: WS_ID,
                  emailConsent: true,
                  whatsappConsent: true,
                  adsMatchConsent: true,
                  preferredChannel: "whatsapp",
                },
              ]);
            }
            return Promise.resolve([]);
          },
        }),
      })),
    };

    const hashedExport = await buildExportAudienceRows(
      exportMockDb as unknown as Parameters<typeof buildExportAudienceRows>[0],
      {
        workspaceId: WS_ID,
        input: { mode: "hashed_ads_audience" },
      },
    );

    expect(hashedExport.count).toBe(1);
    const row = hashedExport.hashedRows[0];
    expect(row?.email_sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(row?.phone_sha256).toMatch(/^[a-f0-9]{64}$/);
    const serializedHashed = JSON.stringify(hashedExport);
    expect(serializedHashed).not.toContain("gerencia@repuestosoriente.com");
    expect(serializedHashed).not.toContain("5556677");
    expect(serializedHashed).not.toContain("J-40112233-4");
    expect(serializedHashed).not.toContain("privado@correo.com");

    // Reset counter and check internal_sales_list omits raw AR `balance` & FOB costs
    selectCall = 0;
    const internalExport = await buildExportAudienceRows(
      exportMockDb as unknown as Parameters<typeof buildExportAudienceRows>[0],
      {
        workspaceId: WS_ID,
        input: { mode: "internal_sales_list" },
      },
    );
    expect(internalExport.internalRows.length).toBeGreaterThanOrEqual(1);
    const firstInternal = internalExport.internalRows[0] as Record<
      string,
      unknown
    >;
    expect(firstInternal).not.toHaveProperty("balance");
    expect(firstInternal).not.toHaveProperty("costFob");
    expect(firstInternal).not.toHaveProperty("costAvg");
  });
});
