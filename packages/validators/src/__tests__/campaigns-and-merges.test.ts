import { describe, expect, it } from "vitest";

import {
  classifyRfmTier,
  computePartitionedRfmScores,
  computeReplenishmentMetrics,
  evaluateCreditMarketingGate,
  normalizeEmailForAdsHash,
  normalizePhoneE164ForAdsHash,
  resolveCustomerCohortClass,
} from "../campaigns";
import { isOwnedStorageUrl } from "../rag";
import { isHelperWorksheetName, unrollMergedSheetRows } from "../xlsx-merges";

describe("xlsx-merges — real-world Chinese & wholesale spreadsheet layouts", () => {
  it("propagates vertical header merges and composes 2-row horizontal group headers", () => {
    const raw = [
      ["GUANGZHOU HARDWARE EXPORT CO., LTD.", "", "", "", "", ""],
      ["PACKING LIST — CONTAINER MSCU8492014", "", "", "", "", ""],
      ["ITEM NO", "DESCRIPTION", "PACKING", "", "PRICE", ""],
      ["", "", "CTNS", "PCS/CTN", "USD", "CNY"],
      ["HW-101", "Hammer Drill 800W", "10", "12", "18.50", "133.20"],
    ];
    const merges = [
      { s: { r: 2, c: 0 }, e: { r: 3, c: 0 } }, // ITEM NO vertical A3:A4
      { s: { r: 2, c: 1 }, e: { r: 3, c: 1 } }, // DESCRIPTION vertical B3:B4
      { s: { r: 2, c: 2 }, e: { r: 2, c: 3 } }, // PACKING horizontal C3:D3
      { s: { r: 2, c: 4 }, e: { r: 2, c: 5 } }, // PRICE horizontal E3:F3
    ];

    const unrolled = unrollMergedSheetRows(raw, merges);
    const headerRow = unrolled.find((r) => r[0] === "ITEM NO");
    expect(headerRow).toEqual([
      "ITEM NO",
      "DESCRIPTION",
      "CTNS",
      "PCS/CTN",
      "PRICE USD",
      "PRICE CNY",
    ]);
  });

  it("detects helper/instruction tabs accurately across ES/EN/ZH", () => {
    expect(isHelperWorksheetName("Instrucciones")).toBe(true);
    expect(isHelperWorksheetName("Valores Válidos")).toBe(true);
    expect(isHelperWorksheetName("填写说明")).toBe(true);
    expect(isHelperWorksheetName("Packing List 01")).toBe(false);
  });
});

describe("storage://workspace-documents canonical URL guard", () => {
  const wsA = "11111111-2222-4333-8444-555555555555";
  const wsB = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

  it("accepts valid workspace-scoped private URIs and blocks cross-tenant or traversal", () => {
    expect(
      isOwnedStorageUrl(
        `storage://workspace-documents/${wsA}/2026/manifest.pdf`,
        wsA,
      ),
    ).toBe(true);
    expect(
      isOwnedStorageUrl(
        `storage://workspace-documents/${wsB}/2026/manifest.pdf`,
        wsA,
      ),
    ).toBe(false);
    expect(
      isOwnedStorageUrl(
        `storage://workspace-documents/${wsA}/../secret.pdf`,
        wsA,
      ),
    ).toBe(false);
  });
});

describe("campaigns — Dual-RFM, Replenishment, Credit Gate & Ads Normalization", () => {
  it("partitions B2B wholesale vs B2C retail quintiles independently", () => {
    const scores = computePartitionedRfmScores([
      {
        customerId: "b2b-1",
        cohortClass: resolveCustomerCohortClass("wholesale"),
        daysSinceLastOrder: 5,
        ordersCount: 14,
        netLtvUsd: 48_000,
      },
      {
        customerId: "b2b-2",
        cohortClass: resolveCustomerCohortClass("distributor"),
        daysSinceLastOrder: 140,
        ordersCount: 12,
        netLtvUsd: 42_000,
      },
      {
        customerId: "b2c-1",
        cohortClass: resolveCustomerCohortClass("retail"),
        daysSinceLastOrder: 3,
        ordersCount: 9,
        netLtvUsd: 420,
      },
      {
        customerId: "b2c-2",
        cohortClass: resolveCustomerCohortClass("retail"),
        daysSinceLastOrder: 180,
        ordersCount: 1,
        netLtvUsd: 35,
      },
    ]);

    expect(scores.get("b2b-1")?.rfmTier).toBe("champions");
    expect(["cant_lose", "at_risk"]).toContain(scores.get("b2b-2")?.rfmTier);
    // Retail loyal buyer with $420 is still a retail Champion, not crushed by $48k B2B!
    expect(scores.get("b2c-1")?.rfmTier).toBe("champions");
    expect(scores.get("b2c-2")?.rfmTier).toBe("hibernating");
  });

  it("computes unit-weighted replenishment cycle accurately", () => {
    const day = 86_400_000;
    const t0 = Date.UTC(2026, 8, 1);
    // Bought 30 units on Day 0, bought 30 units on Day 30 (burn = 2 units/day? No: 30 units over 30 days = 1 unit/day).
    // Last purchase on Day 30 was 20 units -> expected cycle = 20 days. At Day 47 (17 days later -> 85% depleted): due!
    const metrics = computeReplenishmentMetrics(
      [
        { purchasedAtMs: t0, quantity: 30 },
        { purchasedAtMs: t0 + 30 * day, quantity: 20 },
      ],
      t0 + 47 * day,
    );
    expect(metrics).not.toBeNull();
    expect(metrics?.dailyConsumptionUnits).toBe(1);
    expect(metrics?.estimatedCycleDays).toBe(20);
    expect(metrics?.depletionPct).toBe(85);
    expect(metrics?.isDueForReorder).toBe(true);
  });

  it("evaluates credit marketing gates and normalizes email/phone for SHA-256 Ads match", () => {
    expect(
      evaluateCreditMarketingGate({
        overdueBalanceUsd: 120,
        creditLimitUsd: 5000,
        currentBalanceUsd: 120,
        onTimeSettledRatio: 1,
      }),
    ).toBe("blocked_overdue");

    expect(
      evaluateCreditMarketingGate({
        overdueBalanceUsd: 0,
        creditLimitUsd: 5000,
        currentBalanceUsd: 1000,
        onTimeSettledRatio: 0.96,
      }),
    ).toBe("eligible_credit_vip");

    expect(normalizeEmailForAdsHash("  Juan.Perez+promo@GMAIL.com ")).toBe(
      "juanperez@gmail.com",
    );
    expect(normalizePhoneE164ForAdsHash("0414-123-4567")).toBe("+584141234567");
    expect(normalizeRfmEdge()).toBe("new_customer");
  });
});

function normalizeRfmEdge() {
  return classifyRfmTier({
    recencyScore: 5,
    frequencyScore: 1,
    monetaryScore: 2,
    ordersCount: 1,
  });
}
