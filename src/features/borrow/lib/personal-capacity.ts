import type { PortfolioSummary } from "@/features/portfolio/lib/summarize";
import { borrowLimit, collateralWith, valueOf } from "./loan-math";
import type { Offer } from "./offers";

const least = (a: bigint, b: bigint) => (a < b ? a : b);

/** Estimate using the same collateral source, limits and outstanding loan as the borrowing form. */
export function personalCapacity({ market, asset, cash }: Offer, { loans, idleFunds, rows, decimals }: PortfolioSummary): bigint | undefined {
  const templar = market.provider === "templar"; // only Templar has a lending account that can hold loose money
  if (loans === null || (templar && idleFunds === null) || market.availableLiquidity === null) return undefined;
  const holding = (templar ? idleFunds?.find(({ assetId }) => assetId === asset.id) : undefined) ?? rows.find(({ assetId }) => assetId === asset.id);
  const position = loans.find(({ marketId }) => marketId === market.marketId);
  const lenderValue = collateralWith(loans, market.provider);
  if (holding && (holding.amount === null || holding.value === null)) return undefined;
  if (position && (position.collateralValue === null || position.debtValue === null)) return undefined;

  const amount = BigInt(holding?.amount ?? 0);
  let added = BigInt(holding?.value ?? 0);
  if (market.depositRoom !== undefined) added = valueOf(least(amount, BigInt(market.depositRoom)), amount, added);
  if (market.maxDepositValue !== undefined) {
    if (lenderValue === null) return undefined;
    const room = BigInt(market.maxDepositValue) - lenderValue;
    added = room > 0n ? least(added, room) : 0n;
  }
  const collateralValue = added + BigInt(position?.collateralValue ?? 0);
  if (market.minCollateralValue !== undefined && collateralValue < BigInt(market.minCollateralValue)) return 0n;
  return borrowLimit({ collateralValue, debtValue: BigInt(position?.debtValue ?? 0), available: BigInt(market.availableLiquidity), valueDecimals: decimals, debtDecimals: cash.decimals });
}
