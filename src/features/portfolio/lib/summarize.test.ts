import { describe, expect, it } from "vitest";
import type { Asset } from "@/services/api/assets";
import type { Portfolio } from "@/services/api/portfolio";
import { summarizePortfolio } from "./summarize";

const assets = ["USDC", "CETES", "USDY"].map((code) => ({ id: code, code, decimals: 7 }) as Asset);
const holding = (code: string, amount: string | null, known = true) => ({ assetId: code, code, amount, decimals: 7, known });
const portfolio = (over: Partial<Portfolio> = {}): Portfolio => ({
  address: "G", network: "mainnet",
  holdings: [holding("USDC", "50"), holding("CETES", "1000"), holding("XLM", "25", false)],
  valuation: { valueDecimals: 7, items: [
    { assetId: "USDC", value: "50", valuationStatus: "ok" }, { assetId: "CETES", value: "60", valuationStatus: "ok" },
    { assetId: "XLM", value: null, valuationStatus: "unavailable" }] },
  lendingPositions: [], openFlows: [], idleFunds: [],
  netWorth: { collateralUsd: "0", debtUsd: "0" },
  ...over,
});

describe("summarizePortfolio", () => {
  it("splits cash from investments, largest first, and leaves XLM out", () => {
    const summary = summarizePortfolio(portfolio(), assets);
    expect(summary).toMatchObject({ invested: 60n, cash: 50n, borrowed: 0n, total: 110n, complete: true });
    expect(summary.rows.map((row) => row.code)).toEqual(["CETES", "USDC"]);
  });
  it("adds collateral and subtracts debt", () => {
    expect(summarizePortfolio(portfolio({ netWorth: { collateralUsd: "100", debtUsd: "40" } }), assets)).toMatchObject({ invested: 160n, borrowed: 40n, total: 170n });
  });
  it("says the total is incomplete when a price, balance or loan is unknown", () => {
    const stale = portfolio();
    stale.valuation.items[1]!.valuationStatus = "stale";
    expect(summarizePortfolio(stale, assets).complete).toBe(false);
    expect(summarizePortfolio(portfolio({ holdings: [holding("USDY", null)] }), assets)).toMatchObject({ complete: false, rows: [{ amount: null, value: null }] });
    expect(summarizePortfolio(portfolio({ netWorth: { collateralUsd: null, debtUsd: null } }), assets)).toMatchObject({ borrowed: null, total: null, complete: false });
  });
  it("never counts investments without any price as worth nothing", () => {
    const unpriced = portfolio();
    unpriced.valuation.items[1]!.value = null;
    expect(summarizePortfolio(unpriced, assets)).toMatchObject({ invested: null, total: null, held: null, cash: 50n });
  });
  it("shows no shares while a price is missing", () => {
    expect(summarizePortfolio(portfolio(), assets).held).toBe(110n);
    expect(summarizePortfolio(portfolio({ holdings: [holding("CETES", "1000"), holding("USDY", "9")] }), assets)).toMatchObject({ invested: 60n, held: null });
  });
  it("hides emptied investments but keeps an empty cash row", () => {
    expect(summarizePortfolio(portfolio({ holdings: [holding("USDC", "0"), holding("CETES", "0")] }), assets).rows.map((r) => r.code)).toEqual(["USDC"]);
  });
});
