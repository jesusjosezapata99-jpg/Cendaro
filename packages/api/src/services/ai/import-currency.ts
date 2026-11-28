/**
 * Cendaro — Multi-Currency Import Cost Resolver (`CNY` / `VES` / `EUR` -> `USD`)
 *
 * Prevents foreign-currency supplier sheets (e.g. RMB/CNY factory lists from Yiwu/Guangzhou
 * or Bs./VES local distributor lists) from corrupting `Product.costAvg` and
 * `ContainerItem.unitCost` (which are strictly denominated in USD).
 *
 * Rate conventions in `public.exchange_rate`:
 *   • `rmb_usd`: CNY per 1 USD (e.g. `7.25` => $1 USD = ¥7.25 CNY, so `usd = cny / 7.25`)
 *   • `bcv`:     VES per 1 USD (e.g. `45.50` => $1 USD = Bs. 45.50, so `usd = ves / 45.50`)
 *   • `EUR`:     USD per 1 EUR (default `1.08` unless overridden in Dry-Run)
 */

import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { desc, eq } from "drizzle-orm";

import type { ImportCurrency } from "@cendaro/validators";
import { ExchangeRate } from "@cendaro/db/schema";
import { roundMoney2, roundMoney4 } from "@cendaro/validators";

export interface WorkspaceImportExchangeRates {
  /** CNY per 1 USD (e.g. 7.25) */
  cnyPerUsd: number;
  /** VES per 1 USD (e.g. 45.50) */
  vesPerUsd: number;
  /** USD per 1 EUR (e.g. 1.08) */
  usdPerEur: number;
  updatedAt: string | null;
}

export const DEFAULT_IMPORT_EXCHANGE_RATES: WorkspaceImportExchangeRates = {
  cnyPerUsd: 7.25,
  vesPerUsd: 50.0,
  usdPerEur: 1.08,
  updatedAt: null,
};

/**
 * Loads the most recent active `ExchangeRate` rows for a workspace sequentially on `tx`.
 * Safe inside `runInWorkspaceRlsReadonly` (zero concurrent queries on `PoolClient`).
 */
export async function resolveWorkspaceImportRates(
  tx: NodePgDatabase<Record<string, unknown>>,
  workspaceId: string,
): Promise<WorkspaceImportExchangeRates> {
  try {
    const rows = await tx
      .select({
        rateType: ExchangeRate.rateType,
        rate: ExchangeRate.rate,
        createdAt: ExchangeRate.createdAt,
      })
      .from(ExchangeRate)
      .where(eq(ExchangeRate.workspaceId, workspaceId))
      .orderBy(desc(ExchangeRate.createdAt))
      .limit(25);

    let cnyPerUsd = DEFAULT_IMPORT_EXCHANGE_RATES.cnyPerUsd;
    let vesPerUsd = DEFAULT_IMPORT_EXCHANGE_RATES.vesPerUsd;
    let seenRmb = false;
    let seenBcv = false;
    let latestIso: string | null = null;

    for (const row of rows) {
      const numericRate = Number(row.rate);
      if (!Number.isFinite(numericRate) || numericRate <= 0) continue;
      if (!latestIso && row.createdAt instanceof Date) {
        latestIso = row.createdAt.toISOString();
      }
      if (!seenRmb && row.rateType === "rmb_usd") {
        cnyPerUsd = numericRate;
        seenRmb = true;
      } else if (!seenBcv && row.rateType === "bcv") {
        vesPerUsd = numericRate;
        seenBcv = true;
      }
      if (seenRmb && seenBcv) break;
    }

    return {
      cnyPerUsd,
      vesPerUsd,
      usdPerEur: DEFAULT_IMPORT_EXCHANGE_RATES.usdPerEur,
      updatedAt: latestIso,
    };
  } catch {
    return { ...DEFAULT_IMPORT_EXCHANGE_RATES };
  }
}

/**
 * Computes the USD conversion factor (`multiplierToUsd` such that `usd = roundMoney2(amount * multiplierToUsd)`)
 * and human-readable rate (`displayRate`, e.g. `7.25 CNY/USD`, `45.50 VES/USD`, `1.08 USD/EUR`).
 */
export function resolveCurrencyConversionFactor(
  currency: ImportCurrency,
  rates: WorkspaceImportExchangeRates,
  overrideRate?: number | null,
): {
  currency: ImportCurrency;
  multiplierToUsd: number;
  displayRate: number;
  rateLabel: string;
} {
  if (currency === "USD") {
    return {
      currency: "USD",
      multiplierToUsd: 1,
      displayRate: 1,
      rateLabel: "1.00 USD/USD",
    };
  }

  if (currency === "CNY") {
    const cnyPerUsd =
      overrideRate && Number.isFinite(overrideRate) && overrideRate > 0
        ? overrideRate
        : rates.cnyPerUsd;
    const mult = 1 / cnyPerUsd;
    return {
      currency: "CNY",
      multiplierToUsd: mult,
      displayRate: roundMoney4(cnyPerUsd),
      rateLabel: `${roundMoney4(cnyPerUsd)} CNY por 1 USD`,
    };
  }

  if (currency === "VES") {
    const vesPerUsd =
      overrideRate && Number.isFinite(overrideRate) && overrideRate > 0
        ? overrideRate
        : rates.vesPerUsd;
    const mult = 1 / vesPerUsd;
    return {
      currency: "VES",
      multiplierToUsd: mult,
      displayRate: roundMoney4(vesPerUsd),
      rateLabel: `${roundMoney4(vesPerUsd)} Bs. por 1 USD (BCV)`,
    };
  }

  // EUR: overrideRate is USD per 1 EUR (e.g. 1.08)
  const usdPerEur =
    overrideRate && Number.isFinite(overrideRate) && overrideRate > 0
      ? overrideRate
      : rates.usdPerEur;
  return {
    currency: "EUR",
    multiplierToUsd: usdPerEur,
    displayRate: roundMoney4(usdPerEur),
    rateLabel: `${roundMoney4(usdPerEur)} USD por 1 EUR`,
  };
}

/**
 * Deterministically converts a unit or line amount in `currency` to `USD` via `roundMoney2`.
 */
export function convertImportAmountToUsd(
  amount: number | null | undefined,
  currency: ImportCurrency,
  rates: WorkspaceImportExchangeRates,
  overrideRate?: number | null,
): {
  amountUsd: number | null;
  exchangeRateToUsd: number;
  displayRate: number;
} {
  const factor = resolveCurrencyConversionFactor(currency, rates, overrideRate);
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return {
      amountUsd: null,
      exchangeRateToUsd: Number(factor.multiplierToUsd.toFixed(6)),
      displayRate: factor.displayRate,
    };
  }
  return {
    amountUsd: roundMoney2(amount * factor.multiplierToUsd),
    exchangeRateToUsd: Number(factor.multiplierToUsd.toFixed(6)),
    displayRate: factor.displayRate,
  };
}
