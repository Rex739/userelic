import { describe, expect, it } from "vitest";
import type { Offer } from "./offers";
import { marketStatus } from "./market-status";
import { personalCapacity } from "./personal-capacity";
import type { PortfolioSummary } from "@/features/portfolio/lib/summarize";

const offer = { market: { marketId: "one", state: "live", availableLiquidity: "10000", borrowBridge: {}, collateralBridge: {} }, asset: { id: "asset" }, cash: { decimals: 2 }, canDeposit: true } as Offer;
const summary = { rows: [], loans: [], idleFunds: [], decimals: 2 } as unknown as PortfolioSummary;

describe("borrowing market status", () => {
  it("distinguishes closed, empty, unknown, and unverified markets", () => {
    expect(marketStatus(offer, false)).toContain("not open");
    expect(marketStatus({ ...offer, market: { ...offer.market, availableLiquidity: "0" } }, true)).toBe("No market liquidity");
    expect(marketStatus({ ...offer, market: { ...offer.market, availableLiquidity: null } }, true)).toBe("Liquidity unknown");
    expect(marketStatus({ ...offer, market: { ...offer.market, state: "unverified" } }, true)).toBe("Market unverified");
    expect(marketStatus({ ...offer, market: { ...offer.market, state: undefined as never } }, true)).toBe("Verification status unavailable");
    expect(marketStatus(offer, true)).toBeUndefined();
  });
  it("estimates personal capacity separately and preserves unknown data", () => {
    expect(personalCapacity(offer, summary)).toBe(0n);
    expect(personalCapacity(offer, { ...summary, loans: null })).toBeUndefined();
    expect(personalCapacity({ ...offer, market: { ...offer.market, availableLiquidity: null } }, summary)).toBeUndefined();
    const withFunds = { ...summary, idleFunds: [{ assetId: "asset", amount: "20000", value: "20000", decimals: 2 }] };
    expect(personalCapacity(offer, withFunds)).toBe(10000n);
    expect(personalCapacity({ ...offer, market: { ...offer.market, availableLiquidity: "2500" } }, withFunds)).toBe(2500n);
  });
});
