import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { quotes } from "../db/schema.ts";
import { parseAmount } from "../amounts.ts";
import { badRequest } from "../errors.ts";
import { assertAddress } from "../http.ts";
import { registry } from "../registry/service.ts";
import type { SoroswapClient } from "../providers/soroswap.ts";

const SLIPPAGE_BPS = 100;
const QUOTE_TTL_MS = 30_000;

export interface QuoteView {
  quoteId: string;
  provider: "soroswap";
  network: string;
  assetId: string;
  side: "buy" | "sell";
  amountIn: string;
  amountOut: string;
  minOut: string;
  decimalsIn: number;
  decimalsOut: number;
  priceImpactPct: string;
  fees: { platformBps: number; networkFeeEstimate: "variable" };
  route: { protocol: string; path: string[]; percent: string }[];
  risk: { level: "low" | "medium" | "high"; reasons: string[] };
  expiresAt: string;
  status: "quoted";
}

export class SwapService {
  config: Config;
  soroswap: SoroswapClient;
  now: () => Date;
  constructor(config: Config, soroswap: SoroswapClient, now: () => Date) {
    this.config = config;
    this.soroswap = soroswap;
    this.now = now;
  }

  async quote(db: Db, input: { assetId: string; side: "buy" | "sell"; amount: string; address?: string }): Promise<QuoteView> {
    // Validate everything locally before touching a provider.
    const amount = parseAmount(input.amount);
    if (input.side !== "buy" && input.side !== "sell") throw badRequest("invalid_side", "side must be buy or sell");
    if (input.address !== undefined) assertAddress(input.address);
    const asset = await registry.get(db, input.assetId);
    const usdc = (await registry.list(db)).find((a) => a.code === "USDC");
    if (!usdc) throw badRequest("usdc_unavailable", "no USDC asset in the registry for this network");
    if (usdc.id === asset.id) throw badRequest("invalid_pair", "cannot swap USDC against itself");

    const [inAsset, outAsset] = input.side === "buy" ? [usdc, asset] : [asset, usdc];
    const q = await this.soroswap.quote({
      assetIn: inAsset.contractId, assetOut: outAsset.contractId, amount, slippageBps: SLIPPAGE_BPS,
    });

    const impact = Number(q.priceImpactPct);
    const reasons: string[] = [];
    let level: "low" | "medium" | "high" = "low";
    if (impact > 3) { level = "high"; reasons.push("price_impact"); }
    else if (impact > 1) { level = "medium"; reasons.push("price_impact"); }
    if (q.amountOut === 0n) reasons.push("thin_liquidity");

    const fees = { platformBps: q.platformFeeBps ?? 0, networkFeeEstimate: "variable" as const };
    const expiresAt = new Date(this.now().getTime() + QUOTE_TTL_MS);
    const [row] = await db.insert(quotes).values({
      provider: "soroswap", side: input.side, assetId: asset.id,
      amountIn: q.amountIn.toString(), amountOut: q.amountOut.toString(), minOut: q.minOut.toString(),
      priceImpactPct: q.priceImpactPct, fees, raw: q.raw as object, expiresAt,
    }).returning({ id: quotes.id });

    return {
      quoteId: row.id, provider: "soroswap", network: this.config.network, assetId: asset.id, side: input.side,
      amountIn: q.amountIn.toString(), amountOut: q.amountOut.toString(), minOut: q.minOut.toString(),
      decimalsIn: inAsset.decimals, decimalsOut: outAsset.decimals,
      priceImpactPct: q.priceImpactPct, fees, route: q.route, risk: { level, reasons },
      expiresAt: expiresAt.toISOString(), status: "quoted",
    };
  }
}
