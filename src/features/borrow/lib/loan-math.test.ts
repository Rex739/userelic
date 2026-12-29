import { describe, expect, it } from "vitest";
import { borrowLimit, collateralProblem, collateralWith, fullRepayment, safetyMarginPct, valueOf, withdrawable, yearlyInterest } from "./loan-math";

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
  it("checks a lender's limits on collateral", () => {
    const check = (over = {}) => collateralProblem({ added: 10n, addedValue: usd(100), collateralValue: usd(100), lenderValue: 0n, maxValue: usd(500), minValue: usd(8), room: 1000n, ...over });
    expect(check()).toBeUndefined();
    expect(check({ lenderValue: usd(400) })).toBeUndefined();
    expect(check({ lenderValue: usd(401) })).toBe("over_limit"); // counts every market of the lender
    expect(check({ added: 0n, addedValue: 0n, lenderValue: usd(600) })).toBeUndefined(); // prices rose; nothing is added
    expect(check({ added: 1001n })).toBe("no_room");
    expect(check({ collateralValue: usd(7) })).toBe("too_little");
    expect(check({ lenderValue: usd(9999), maxValue: undefined, minValue: undefined, room: undefined })).toBeUndefined();
  });
  it("adds up collateral per lender, and does not guess a missing price", () => {
    const loans = [{ provider: "xoxno", collateralValue: "5" }, { provider: "xoxno", collateralValue: "7" }, { provider: "templar", collateralValue: null }] as const;
    expect(collateralWith([...loans], "xoxno")).toBe(12n);
    expect(collateralWith([...loans], "templar")).toBeNull();
    expect(collateralWith([], "xoxno")).toBe(0n);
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
