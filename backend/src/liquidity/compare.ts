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
  provider: "templar";
  marketId: string;
  maxBorrow: bigint;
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
  private now: () => Date;
  private log: (msg: string, err: unknown) => void;

  constructor(o: {
    config: Config; swap: SwapService; prices?: PriceSource; borrow?: BorrowQuoteSource;
    now: () => Date; log?: (msg: string, err: unknown) => void;
  }) {
    this.config = o.config;
    this.swap = o.swap;
    this.prices = o.prices;
    this.borrow = o.borrow;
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
    const [sellR, borrowR] = await Promise.allSettled([
      sellState === "disabled" ? Promise.resolve(DISABLED) : this.swap.quote(db, { assetId: asset.id, side: "sell", amount: input.amount }),
      borrowState === "disabled" ? Promise.resolve(DISABLED) : this.borrow ? this.borrow.borrowOptions(asset.id, amount) : Promise.resolve(undefined),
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

    if (borrowR.status === "fulfilled" && borrowR.value === DISABLED) {
      routes.push(this.unavailable("borrow", "templar", "route_disabled", "minutes", "medium", borrowState));
    } else if (borrowR.status === "rejected") {
      this.log("borrow options failed", borrowR.reason);
      routes.push(this.unavailable("borrow", "templar", reasonOf(borrowR.reason), "minutes", "medium", borrowState));
    } else if (borrowR.value === undefined) {
      routes.push(this.unavailable("borrow", "templar", "not_configured", "minutes", "medium", borrowState));
    } else if (nav === null) {
      routes.push(this.unavailable("borrow", "templar", "nav_unavailable", "minutes", "medium", borrowState));
    } else if ((borrowR.value as BorrowOption[]).length === 0) {
      routes.push(this.unavailable("borrow", "templar", "no_market", "minutes", "medium", borrowState));
    } else {
      const policyCap = (nav * LTV_NUM) / LTV_DEN;
      for (const o of borrowR.value as BorrowOption[]) {
        let out = policyCap;
        if (o.maxBorrow < out) out = o.maxBorrow;
        if (o.availableLiquidity < out) out = o.availableLiquidity;
        routes.push({
          // Borrowing costs interest over an unknown term: the cost is not a number we can state (APR is in details).
          kind: "borrow", provider: o.provider, available: true, usdcOut: out.toString(), costUsdc: "unknown",
          settlement: "minutes", risk: "medium", state: borrowState,
          details: {
            marketId: o.marketId, aprPct: o.aprPct, liquidationRatio: o.liquidationRatio, ltvPolicyPct: "50",
            maxBorrow: o.maxBorrow.toString(), availableLiquidity: o.availableLiquidity.toString(),
          },
        });
      }
    }

    routes.push({
      ...this.unavailable("redeem", "issuer", "no_verified_redemption_api", "days", "low", asset.capabilities.redeem?.state ?? "unverified"),
      details: { notes: asset.notes },
    });

    return { assetId: asset.id, amount: amount.toString(), navValueUsdc: nav === null ? null : nav.toString(), routes: rankRoutes(routes) };
  }

  private unavailable(kind: RouteOption["kind"], provider: string, reason: string,
    settlement: RouteOption["settlement"], risk: Risk, state: RouteState): RouteOption {
    return { kind, provider, available: false, unavailableReason: reason, usdcOut: "0", costUsdc: "unknown",
      settlement, risk, state, details: {} };
  }
}
