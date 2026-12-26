import { describe, expect, it } from "vitest";
import { borrowLimit, fullRepayment, safetyMarginPct, valueOf, withdrawable, yearlyInterest } from "./loan-math";

const usd = (n: number) => BigInt(n) * 10_000_000n;
const limit = (over = {}) => borrowLimit({ collateralValue: usd(100), debtValue: 0n, available: usd(1000), valueDecimals: 7, debtDecimals: 7, ...over });

describe("loan math", () => {
  it("lends at most half of the collateral's value, less what is owed, and never more than the market has", () => {
    expect(limit()).toBe(usd(50));
    expect(limit({ debtValue: usd(20) })).toBe(usd(30));
    expect(limit({ debtValue: usd(60) })).toBe(0n);
    expect(limit({ available: usd(5) })).toBe(usd(5));
    expect(limit({ debtDecimals: 6 })).toBe(50_000_000n);
  });
  it("prices part of a holding", () => {
    expect(valueOf(25n, 100n, 400n)).toBe(100n);
    expect(valueOf(25n, 0n, 0n)).toBe(0n);
  });
  it("says how far collateral can fall, rounded down", () => {
    expect(safetyMarginPct(usd(100), usd(50), "1.2")).toBe(40);
    expect(safetyMarginPct(usd(100), usd(50), "1.333333")).toBe(33);
    expect(safetyMarginPct(usd(100), usd(90), "1.2")).toBe(0);
    expect(safetyMarginPct(usd(100), 0n, "1.2")).toBeUndefined();
    expect(safetyMarginPct(usd(100), usd(50), null)).toBeUndefined();
  });
  it("works out a year of interest", () => {
    expect(yearlyInterest(usd(200), "8.13")).toBe(162_600_000n);
  });
  it("repays slightly more than the debt", () => {
    expect(fullRepayment(10_000n)).toBe(10_010n);
    expect(fullRepayment(5n)).toBe(6n);
  });
  it("keeps enough collateral for the remaining loan", () => {
    const left = 1000n - withdrawable(1000n, usd(100), usd(20), usd(20))!;
    expect(left).toBe(401n); // 40% of the collateral covers $20 at half its value, rounded up
    expect(withdrawable(1000n, usd(100), usd(50), usd(50))).toBe(0n);
    expect(withdrawable(1000n, usd(100), 0n, 0n)).toBe(1000n);
    expect(withdrawable(1000n, null, usd(20), usd(20))).toBeUndefined();
    expect(withdrawable(1000n, null, null, 0n)).toBe(1000n);
  });
});
