import type { Config } from "../config.ts";
import { AppError } from "../errors.ts";
import { fetchJson } from "../http.ts";
import type { FetchLike } from "../http.ts";

export interface SoroswapRoute { protocol: string; path: string[]; percent: string }
export interface SoroswapQuote {
  raw: unknown; // the quote object exactly as received; /quote/build needs it back
  amountIn: bigint;
  amountOut: bigint;
  minOut: bigint; // otherAmountThreshold
  priceImpactPct: string;
  platform: string;
  route: SoroswapRoute[];
  trustline?: { costIn: string; costOut: string };
  platformFeeBps?: number;
}

// Must match GET /protocols: one unknown venue makes Soroswap reject the whole quote.
const PROTOCOLS = ["soroswap", "aqua", "sushi", "comet", "curve", "sdex"];

function toBig(v: unknown, field: string): bigint {
  if ((typeof v === "string" && /^[0-9]+$/.test(v)) || (typeof v === "number" && Number.isSafeInteger(v) && v >= 0))
    return BigInt(v);
  throw new AppError(502, "provider_unavailable", "soroswap returned an unexpected response", { provider: "soroswap", field });
}

export class SoroswapClient {
  config: Config;
  fetch: FetchLike;
  constructor(config: Config, fetchFn: FetchLike) {
    this.config = config;
    this.fetch = fetchFn;
  }

  private post(path: string, body: unknown): Promise<unknown> {
    const key = this.config.soroswapApiKey;
    if (!key) throw new AppError(503, "provider_not_configured", "soroswap API key is not configured", { provider: "soroswap" });
    return fetchJson(this.fetch, "soroswap", `${this.config.soroswapBaseUrl}${path}?network=${this.config.network}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    });
  }

  async quote(req: { assetIn: string; assetOut: string; amount: bigint; slippageBps: number }): Promise<SoroswapQuote> {
    const q = await this.post("/quote", {
      assetIn: req.assetIn, assetOut: req.assetOut, amount: req.amount.toString(),
      tradeType: "EXACT_IN", protocols: PROTOCOLS, slippageBps: req.slippageBps,
    }) as any;
    if (!q || typeof q !== "object" || !Array.isArray(q.routePlan))
      throw new AppError(502, "provider_unavailable", "soroswap returned an unexpected response", { provider: "soroswap" });
    const out: SoroswapQuote = {
      raw: q,
      amountIn: toBig(q.amountIn, "amountIn"),
      amountOut: toBig(q.amountOut, "amountOut"),
      minOut: toBig(q.otherAmountThreshold, "otherAmountThreshold"),
      priceImpactPct: String(q.priceImpactPct ?? "0"),
      platform: String(q.platform ?? ""),
      route: q.routePlan.map((r: any) => ({
        protocol: String(r?.swapInfo?.protocol ?? ""),
        path: Array.isArray(r?.swapInfo?.path) ? r.swapInfo.path.map(String) : [],
        percent: String(r?.percent ?? ""),
      })),
    };
    if (q.trustlineInfo)
      out.trustline = { costIn: String(q.trustlineInfo.trustlineCostAssetIn), costOut: String(q.trustlineInfo.trustlineCostAssetOut) };
    if (q.platformFee?.feeBps !== undefined) out.platformFeeBps = Number(q.platformFee.feeBps);
    return out;
  }

  async build(quote: SoroswapQuote, from: string): Promise<{ xdr: string }> {
    const r = await this.post("/quote/build", { quote: quote.raw, from, to: from }) as any;
    if (typeof r?.xdr !== "string")
      throw new AppError(502, "provider_unavailable", "soroswap returned an unexpected response", { provider: "soroswap" });
    return { xdr: r.xdr };
  }
}
