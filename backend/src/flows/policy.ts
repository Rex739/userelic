/* Our own loan limits, applied to every lender before anything is signed. */
import { badRequest } from "../errors.ts";
import { USDC_REGISTRY_ID } from "../providers/templar.ts";
import { VALUE_DECIMALS, ValuationService } from "../valuation/service.ts";
import type { Holding, PriceSource } from "../valuation/service.ts";

/** Borrowing is refused above this loan-to-value against the collateral's NAV (basis points). */
export const MAX_LTV_BPS = 5_000n;

/** USD value (VALUE_DECIMALS) of collateral at its NAV. A missing or stale NAV refuses the action (fail safe). */
export async function collateralValue(prices: PriceSource, now: () => Date, holdings: Holding[]): Promise<bigint> {
  const { items } = await new ValuationService(prices, now, USDC_REGISTRY_ID).value(holdings);
  return items.reduce((total, item) => {
    if (item.valuationStatus !== "ok" || item.value === null)
      throw badRequest("nav_unavailable", "no fresh NAV for the collateral; borrowing is refused until one is available",
        { assetId: item.assetId, valuationStatus: item.valuationStatus });
    return total + BigInt(item.value);
  }, 0n);
}

/** `owed` (all debt after the loan) may be at most MAX_LTV_BPS of the collateral's value. */
export function assertLtv(value: bigint, owed: bigint, debtDecimals: number): void {
  const debtValue = (owed * 10n ** BigInt(VALUE_DECIMALS) + 10n ** BigInt(debtDecimals) - 1n) / 10n ** BigInt(debtDecimals); // round up
  if (debtValue * 10_000n > value * MAX_LTV_BPS)
    throw badRequest("ltv_above_policy", "the borrow would exceed 50% loan-to-value of the collateral's NAV", {
      maxLtvPct: "50", collateralValue: value.toString(), debtAfter: debtValue.toString(), valueDecimals: VALUE_DECIMALS,
    });
}
