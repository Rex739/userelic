import { parseUnits } from "@/lib/money";

/** Our own limit, enforced by the backend too: a loan may be at most half of what the collateral is worth. */
export const MAX_LTV_PCT = 50n;
const RATIO_DECIMALS = 6;

const rescale = (units: bigint, from: number, to: number) => (to >= from ? units * 10n ** BigInt(to - from) : units / 10n ** BigInt(from - to));

/** Part of a holding's value, for `amount` of its `total`. */
export const valueOf = (amount: bigint, total: bigint, value: bigint) => (total > 0n ? (value * amount) / total : 0n);

/** The most that can still be borrowed, in the loan currency's smallest unit. */
export function borrowLimit({ collateralValue, debtValue, available, valueDecimals, debtDecimals }: {
  collateralValue: bigint; debtValue: bigint; available: bigint; valueDecimals: number; debtDecimals: number;
}): bigint {
  const room = rescale((collateralValue * MAX_LTV_PCT) / 100n - debtValue, valueDecimals, debtDecimals);
  return room <= 0n ? 0n : room < available ? room : available;
}

/** How far the collateral can fall, in whole percent rounded down, before it is sold. Undefined without a loan or ratio. */
export function safetyMarginPct(collateralValue: bigint, debtValue: bigint, liquidationRatio: string | null): number | undefined {
  const ratio = liquidationRatio && parseUnits(liquidationRatio, RATIO_DECIMALS);
  if (!ratio || debtValue <= 0n || collateralValue <= 0n) return undefined;
  const sellBelow = (debtValue * ratio) / 10n ** BigInt(RATIO_DECIMALS);
  return sellBelow >= collateralValue ? 0 : Number(((collateralValue - sellBelow) * 100n) / collateralValue);
}

/** Interest for a year at today's rate. */
export function yearlyInterest(debt: bigint, aprPct: string): bigint {
  return BigInt(Math.round(Number(aprPct) * 10_000)) * debt / 1_000_000n;
}

/** What to send to clear a loan: 0.1% more than today's debt, for interest added while the payment is on its way. */
export const fullRepayment = (debt: bigint) => debt + (debt / 1000n || 1n);

/** Collateral that can be taken back while the rest still covers the loan within our limit. Undefined without a price. */
export function withdrawable(amount: bigint, collateralValue: bigint | null, debtValue: bigint | null, debt: bigint): bigint | undefined {
  if (debt === 0n) return amount;
  if (collateralValue === null || debtValue === null) return undefined;
  if (collateralValue === 0n) return 0n;
  const needed = (debtValue * 100n * amount) / (MAX_LTV_PCT * collateralValue) + 1n;
  return needed >= amount ? 0n : amount - needed;
}
