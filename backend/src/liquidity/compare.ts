import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import type { RouteState } from "../db/schema.ts";
import { parseAmount } from "../amounts.ts";
import { registry } from "../registry/service.ts";
import { usdcAssetId } from "../registry/seed.ts";
import type { SwapService } from "../swap/service.ts";
import { ValuationService } from "../valuation/service.ts";
import type { PriceSource } from "../valuation/service.ts";

export type Risk = "low" | "medium" | "high";
export interface RouteOption {
  kind: "sell" | "borrow" | "redeem";
  provider: string;
  available: boolean;
  unavailableReason?: string;
  usdcOut: string; // USDC base units (7 decimals)
  costUsdc: string; // USDC base units, or "unknown"
  settlement: "instant" | "minutes" | "days";
  risk: Risk;
  state: RouteState;
  details: object;
}

export interface BorrowOption {
  provider: "templar" | "xoxno";
  marketId: string;
  /** The lender's own limit, when it is a figure of its own. Our 50% rule always applies as well. */
  maxBorrow?: bigint;
  /** USD with 7 decimals: what a loan needs at least, and the most collateral that counts. */
  minCollateralValue?: bigint;
  maxCollateralValue?: bigint;
  aprPct: string;
  liquidationRatio: string;
  availableLiquidity: bigint;
}
export interface BorrowQuoteSource {
  borrowOptions(assetId: string, amount: bigint): Promise<BorrowOption[]>;
}

export interface CompareView {
  assetId: string;
  amount: string;
  navValueUsdc: string | null;
  routes: RouteOption[];
}

const STATE_RANK: Record<RouteState, number> = { live: 0, unverified: 1, disabled: 2 };
const RISK_RANK: Record<Risk, number> = { low: 0, medium: 1, high: 2 };
const LTV_NUM = 1n; // 50% LTV UI policy
const LTV_DEN = 2n;

export function rankRoutes(routes: RouteOption[]): RouteOption[] {
  return [...routes].sort((a, b) => {
    if (a.available !== b.available) return a.available ? -1 : 1;
    if (a.state !== b.state) return STATE_RANK[a.state] - STATE_RANK[b.state];
    const ao = BigInt(a.usdcOut), bo = BigInt(b.usdcOut);
    if (ao !== bo) return ao > bo ? -1 : 1;
    return RISK_RANK[a.risk] - RISK_RANK[b.risk];
  });
}

const reasonOf = (err: unknown) => {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "provider_unavailable";
};

export class LiquidityService {
  private config: Config;
  private swap: SwapService;
  private prices: PriceSource | undefined;
  private borrow: BorrowQuoteSource | undefined;
  private xoxno: BorrowQuoteSource | undefined;
  private now: () => Date;
  private log: (msg: string, err: unknown) => void;

  constructor(o: {
    config: Config; swap: SwapService; prices?: PriceSource;
    /** Loans at Templar and at XOXNO. Leave one out while loans cannot be taken there. */
    borrow?: BorrowQuoteSource; xoxno?: BorrowQuoteSource;
    now: () => Date; log?: (msg: string, err: unknown) => void;
  }) {
    this.config = o.config;
    this.swap = o.swap;
    this.prices = o.prices;
    this.borrow = o.borrow;
    this.xoxno = o.xoxno;
    this.now = o.now;
    this.log = o.log ?? (() => {});
  }

  async compare(db: Db, input: { assetId: string; amount: string }): Promise<CompareView> {
    const amount = parseAmount(input.amount);
    const asset = await registry.get(db, input.assetId);
    const valuation = await new ValuationService(this.prices, this.now, usdcAssetId(this.config), (e) => this.log("valuation failed", e))
      .value([{ assetId: asset.id, amount, decimals: asset.decimals }]);
    const item = valuation.items[0];
    const nav = item && item.valuationStatus === "ok" && item.value !== null ? BigInt(item.value) : null;

    const sellState = asset.capabilities.sell?.state ?? "unverified";
    const borrowState = asset.capabilities.borrow_templar?.state ?? "unverified";
    // A disabled route is never offered, and its provider is not called.
    const DISABLED = Symbol("disabled");
    const [sellR, templarR, xoxnoR] = await Promise.allSettled([
      sellState === "disabled" ? Promise.resolve(DISABLED) : this.swap.quote(db, { assetId: asset.id, side: "sell", amount: input.amount }),
      borrowState === "disabled" ? Promise.resolve(DISABLED) : this.borrow ? this.borrow.borrowOptions(asset.id, amount) : Promise.resolve(undefined),
      this.xoxno ? this.xoxno.borrowOptions(asset.id, amount) : Promise.resolve([]),
    ]);

    const routes: RouteOption[] = [];

    if (sellR.status === "fulfilled" && sellR.value === DISABLED) {
      routes.push(this.unavailable("sell", "soroswap", "route_disabled", "instant", "medium", sellState));
    } else if (sellR.status === "fulfilled") {
      const q = sellR.value as Awaited<ReturnType<SwapService["quote"]>>;
      const out = BigInt(q.amountOut);
      routes.push({
        kind: "sell", provider: "soroswap", available: true, usdcOut: out.toString(),
        costUsdc: nav === null ? "unknown" : (nav - out).toString(),
        settlement: "instant", risk: q.risk.level, state: sellState,
        details: { quoteId: q.quoteId, minOut: q.minOut, priceImpactPct: q.priceImpactPct, expiresAt: q.expiresAt, route: q.route, risk: q.risk },
      });
    } else {
      this.log("sell quote failed", sellR.reason);
      routes.push(this.unavailable("sell", "soroswap", reasonOf(sellR.reason), "instant", "medium", sellState));
    }

    const unavailableLoan = (provider: string, reason: string, state: RouteState) =>
      [this.unavailable("borrow", provider, reason, provider === "xoxno" ? "instant" : "minutes", "medium", state)];
    const loans = (provider: BorrowOption["provider"], result: PromiseSettledResult<BorrowOption[] | undefined>, state: RouteState): RouteOption[] => {
      if (result.status === "rejected") {
        this.log(`${provider} borrow options failed`, result.reason);
        return unavailableLoan(provider, reasonOf(result.reason), state);
      }
      if (result.value === undefined) return unavailableLoan(provider, "not_configured", state);
      if (!result.value.length) return unavailableLoan(provider, "no_market", state);
      if (nav === null) return unavailableLoan(provider, "nav_unavailable", state);
      return result.value.flatMap((o) => this.loan(o, nav, state) ?? unavailableLoan(provider, "below_minimum_collateral", state));
    };
    const templar = templarR.status === "fulfilled" && templarR.value === DISABLED
      ? unavailableLoan("templar", "route_disabled", borrowState)
      : loans("templar", templarR as PromiseSettledResult<BorrowOption[] | undefined>, borrowState);
    const xoxno = loans("xoxno", xoxnoR, "unverified");
    const offered = [...templar, ...xoxno].filter((r) => r.available);
    // With no loan to offer, one route says why. XOXNO's reason comes first unless it simply has no market for this asset.
    routes.push(...(offered.length ? offered : xoxno[0]!.unavailableReason === "no_market" ? templar : xoxno));

    routes.push({
      ...this.unavailable("redeem", "issuer", "no_verified_redemption_api", "days", "low", asset.capabilities.redeem?.state ?? "unverified"),
      details: { notes: asset.notes },
    });

    return { assetId: asset.id, amount: amount.toString(), navValueUsdc: nav === null ? null : nav.toString(), routes: rankRoutes(routes) };
  }

  /** Undefined when the holding is worth less than the lender's minimum. */
  private loan(o: BorrowOption, nav: bigint, state: RouteState): RouteOption | undefined {
    if (o.minCollateralValue !== undefined && nav < o.minCollateralValue) return undefined;
    const least = (...v: (bigint | undefined)[]) => v.reduce<bigint>((a, b) => (b !== undefined && b < a ? b : a), nav);
    const out = least((least(o.maxCollateralValue) * LTV_NUM) / LTV_DEN, o.maxBorrow, o.availableLiquidity);
    return {
      // Borrowing costs interest over an unknown term: the cost is not a number we can state (APR is in details).
      kind: "borrow", provider: o.provider, available: true, usdcOut: out.toString(), costUsdc: "unknown",
      settlement: o.provider === "xoxno" ? "instant" : "minutes", risk: "medium", state,
      details: {
        marketId: o.marketId, aprPct: o.aprPct, liquidationRatio: o.liquidationRatio, ltvPolicyPct: "50", availableLiquidity: o.availableLiquidity.toString(),
        ...(o.maxBorrow !== undefined ? { maxBorrow: o.maxBorrow.toString() } : {}),
        ...(o.maxCollateralValue !== undefined ? { maxCollateralValue: o.maxCollateralValue.toString() } : {}),
      },
    };
  }

  private unavailable(kind: RouteOption["kind"], provider: string, reason: string,
    settlement: RouteOption["settlement"], risk: Risk, state: RouteState): RouteOption {
    return { kind, provider, available: false, unavailableReason: reason, usdcOut: "0", costUsdc: "unknown",
      settlement, risk, state, details: {} };
  }
}
