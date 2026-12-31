import { parseUnits } from "@/lib/money";
import type { Lender, LendingPosition } from "@/services/api/lending";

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

/** Value of all collateral with one lender. Null when part of it has no price. */
export const collateralWith = (loans: Pick<LendingPosition, "provider" | "collateralValue">[], lender: Lender) =>
  loans.filter(({ provider }) => provider === lender).reduce<bigint | null>((sum, { collateralValue }) => (sum === null || collateralValue === null ? null : sum + BigInt(collateralValue)), 0n);

/** Why this much collateral is not accepted, if it is not. Values are USD with `valueDecimals`; a limit left out does not apply. */
export function collateralProblem({ added, collateralValue, lenderValue, addedValue, maxValue, minValue, room }: {
  /** Being added, in the asset's smallest unit, and its value. */
  added: bigint; addedValue: bigint;
  /** Behind this loan afterwards, and already with this lender over all its markets. */
  collateralValue: bigint; lenderValue: bigint;
  maxValue: bigint | undefined; minValue: bigint | undefined; room: bigint | undefined;
}): "over_limit" | "no_room" | "too_little" | undefined {
  if (added > 0n && maxValue !== undefined && lenderValue + addedValue > maxValue) return "over_limit";
  if (room !== undefined && added > room) return "no_room";
  return minValue !== undefined && collateralValue < minValue ? "too_little" : undefined;
}

/** What to send to clear a loan: 0.1% more than today's debt, for interest added while the payment is on its way. */
export const fullRepayment = (debt: bigint) => debt + (debt / 1000n || 1n);

/** Collateral that can be taken back while the rest still covers the loan within our limit. Undefined without a price. */
export function withdrawable(amount: bigint, collateralValue: bigint | null, debtValue: bigint | null, debt: bigint): bigint | undefined {
  if (debt === 0n) return amount;
  if (collateralValue === null || debtValue === null) return undefined;
  if (collateralValue === 0n) return 0n;
  // Integer division rounds down. Reserve one extra unit to keep the remaining collateral above the limit.
  const needed = (debtValue * 100n * amount) / (MAX_LTV_PCT * collateralValue) + 1n;
  return needed >= amount ? 0n : amount - needed;
}
