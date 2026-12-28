import type { PortfolioSummary } from "@/features/portfolio/lib/summarize";
import { borrowLimit } from "./loan-math";
import type { Offer } from "./offers";

/** Estimate using the same collateral source and outstanding loan as the borrowing form. */
export function personalCapacity(offer: Offer, summary: PortfolioSummary): bigint | undefined {
  if (summary.loans === null || summary.idleFunds === null || offer.market.availableLiquidity === null) return undefined;
  const holding = summary.idleFunds.find(({ assetId }) => assetId === offer.asset.id) ?? summary.rows.find(({ assetId }) => assetId === offer.asset.id);
  const position = summary.loans.find(({ marketId }) => marketId === offer.market.marketId);
  if (holding && (holding.amount === null || holding.value === null)) return undefined;
  if (position && (position.collateralValue === null || position.debtValue === null)) return undefined;
  return borrowLimit({ collateralValue: BigInt(holding?.value ?? 0) + BigInt(position?.collateralValue ?? 0), debtValue: BigInt(position?.debtValue ?? 0), available: BigInt(offer.market.availableLiquidity), valueDecimals: summary.decimals, debtDecimals: offer.cash.decimals });
}
