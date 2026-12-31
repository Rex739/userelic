import type { Asset } from "@/services/api/assets";
import type { IdleFunds, LendingFlow, LendingPosition } from "@/services/api/lending";
import type { Holding, Portfolio } from "@/services/api/portfolio";

export const CASH_CODE = "USDC";

export interface HoldingRow extends Holding { asset: Asset; value: bigint | null; isCash: boolean }
export interface PortfolioSummary {
  rows: HoldingRow[];
  /** Null when none of the investments has a price: unknown is not zero. */
  invested: bigint | null;
  cash: bigint;
  /** Null when lending positions could not be read. */
  borrowed: bigint | null;
  /** Null when `invested` or `borrowed` is: leaving out an unknown debt would show too much. */
  total: bigint | null;
  /** What each holding's share is measured against; null while any holding has no price. */
  held: bigint | null;
  /** False when a balance, price or loan is missing, so the totals are a lower or incomplete figure. */
  complete: boolean;
  decimals: number;
  /** Null when loans could not be read. */
  loans: LendingPosition[] | null;
  openFlows: LendingFlow[];
  /** Money in the lending account outside any loan; not part of the totals. Null when it could not be read. */
  idleFunds: IdleFunds[] | null;
}

/** Turns the API's portfolio into what the screens show. XLM and unknown assets are left out: they only pay network costs. */
export function summarizePortfolio(portfolio: Portfolio, assets: Asset[]): PortfolioSummary {
  const values = new Map(portfolio.valuation.items.map((item) => [item.assetId, item]));
  const rows = portfolio.holdings.flatMap((holding): HoldingRow[] => {
    const asset = assets.find(({ id }) => id === holding.assetId);
    const isCash = holding.code === CASH_CODE;
    if (!holding.known || !asset || (holding.amount === "0" && !isCash)) return [];
    const item = values.get(holding.assetId);
    return [{ ...holding, asset, isCash, value: item?.valuationStatus === "ok" && item.value !== null ? BigInt(item.value) : null }];
  }).sort((a, b) => ((b.value ?? -1n) > (a.value ?? -1n) ? 1 : -1));

  const sum = (cash: boolean) => rows.reduce((total, row) => (row.isCash === cash ? total + (row.value ?? 0n) : total), 0n);
  const { collateralUsd, debtUsd } = portfolio.netWorth;
  const investments = rows.filter((row) => !row.isCash);
  const unpriced = investments.length > 0 && investments.every((row) => row.value === null);
  // Deposited collateral is outside the wallet balance but still counts toward invested value.
  const invested = unpriced ? null : sum(false) + BigInt(collateralUsd ?? "0");
  const cash = sum(true);
  const borrowed = debtUsd === null ? null : BigInt(debtUsd);
  return {
    rows, invested, cash, borrowed, total: invested === null || borrowed === null ? null : invested + cash - borrowed,
    // A missing price makes every allocation percentage unreliable.
    held: rows.every((row) => row.value !== null) ? sum(false) + cash : null,
    complete: rows.every((row) => row.value !== null) && borrowed !== null,
    decimals: portfolio.valuation.valueDecimals, loans: portfolio.lendingPositions, openFlows: portfolio.openFlows, idleFunds: portfolio.idleFunds,
  };
}
