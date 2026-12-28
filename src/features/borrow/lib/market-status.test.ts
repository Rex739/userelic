import { describe, expect, it } from "vitest";
import type { Offer } from "./offers";
import { marketStatus } from "./market-status";
import { personalCapacity } from "./personal-capacity";
import type { PortfolioSummary } from "@/features/portfolio/lib/summarize";

const offer = { market: { marketId: "one", provider: "templar", borrowingOpen: true, state: "live", availableLiquidity: "10000", borrowBridge: {}, collateralBridge: {} }, asset: { id: "asset" }, cash: { decimals: 2 }, canDeposit: true } as Offer;
const summary = { rows: [], loans: [], idleFunds: [], decimals: 2 } as unknown as PortfolioSummary;

describe("borrowing market status", () => {
  it("distinguishes closed, empty, unknown, and unverified markets", () => {
    expect(marketStatus({ ...offer, market: { ...offer.market, borrowingOpen: false } })).toContain("not open");
    expect(marketStatus({ ...offer, market: { ...offer.market, availableLiquidity: "0" } })).toBe("No market liquidity");
    expect(marketStatus({ ...offer, market: { ...offer.market, availableLiquidity: null } })).toBe("Liquidity unknown");
    expect(marketStatus({ ...offer, market: { ...offer.market, state: "unverified" } })).toBe("Market unverified");
    expect(marketStatus({ ...offer, market: { ...offer.market, state: undefined as never } })).toBe("Verification status unavailable");
    expect(marketStatus(offer)).toBeUndefined();
  });
  it("opens XOXNO when the server does, although it is never marked verified", () => {
    const xoxno = { ...offer, market: { ...offer.market, provider: "xoxno", state: "unverified" } } as Offer;
    expect(marketStatus(xoxno)).toBeUndefined();
    expect(marketStatus({ ...xoxno, market: { ...xoxno.market, borrowingOpen: false } })).toContain("not open");
    expect(marketStatus({ ...xoxno, market: { ...xoxno.market, state: "disabled" } })).toBeDefined();
  });
  it("keeps the XOXNO estimate within its limits and needs no lending account", () => {
    const xoxno = (over: object) => ({ ...offer, market: { ...offer.market, provider: "xoxno", availableLiquidity: "1000000", ...over } }) as Offer;
    const wallet = { ...summary, idleFunds: null, rows: [{ assetId: "asset", amount: "20000", value: "20000" }] } as unknown as PortfolioSummary;
    expect(personalCapacity(xoxno({}), wallet)).toBe(10000n);
    expect(personalCapacity(xoxno({ maxDepositValue: "8000" }), wallet)).toBe(4000n);
    expect(personalCapacity(xoxno({ depositRoom: "5000" }), wallet)).toBe(2500n);
    expect(personalCapacity(xoxno({ minCollateralValue: "30000" }), wallet)).toBe(0n);
    const loan = { provider: "xoxno", marketId: "other", collateralValue: "7000", debtValue: "0" };
    expect(personalCapacity(xoxno({ maxDepositValue: "8000" }), { ...wallet, loans: [loan] } as unknown as PortfolioSummary)).toBe(500n);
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
