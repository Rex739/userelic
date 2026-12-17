
export interface PriceQuote { usd: string /* decimal */; source: string; at: Date; maxAgeSec: number }
export interface PriceSource {
  prices(assetIds: string[]): Promise<Map<string, PriceQuote>>;
}

export interface Holding { assetId: string; amount: bigint; decimals: number }
export type ValuationStatus = "ok" | "stale" | "unavailable";
export interface ValuedItem {
  assetId: string;
  amount: string;
  decimals: number;
  value: string | null; // USDC base units (VALUE_DECIMALS)
  valuationStatus: ValuationStatus;
  priceSource?: string;
  priceAt?: string;
}
export interface Valuation {
  items: ValuedItem[];
  totalUsd: string; // USDC base units (VALUE_DECIMALS)
  valueDecimals: number;
  excludedFromTotal: string[];
}

export const VALUE_DECIMALS = 7;

/** Parse a plain decimal ("1.0234") into an exact numerator / power-of-ten denominator; no floats. */
function parseUsd(s: string): { num: bigint; scale: number } | undefined {
  const m = /^([0-9]+)(?:\.([0-9]+))?$/.exec(s);
  if (!m) return undefined;
  const num = BigInt(m[1] + (m[2] ?? ""));
  return num > 0n ? { num, scale: (m[2] ?? "").length } : undefined;
}

export class ValuationService {
  private priceSource: PriceSource | undefined;
  private now: () => Date;
  private usdcAssetId: string | undefined; // valued at exactly 1
  private onError: (err: unknown) => void;

  constructor(priceSource: PriceSource | undefined, now: () => Date, usdcAssetId?: string,
    onError: (err: unknown) => void = () => {}) {
    this.priceSource = priceSource;
    this.now = now;
    this.usdcAssetId = usdcAssetId;
    this.onError = onError;
  }

  async value(holdings: Holding[]): Promise<Valuation> {
    const need = holdings.filter((h) => h.assetId !== this.usdcAssetId).map((h) => h.assetId);
    let quotes = new Map<string, PriceQuote>();
    if (this.priceSource && need.length) {
      try {
        quotes = await this.priceSource.prices([...new Set(need)]);
      } catch (err) {
        this.onError(err); // a price outage degrades to "unavailable"; it must not fail the portfolio
      }
    }
    const nowMs = this.now().getTime();
    const items: ValuedItem[] = [];
    const excluded: string[] = [];
    let total = 0n;
    for (const h of holdings) {
      const base = { assetId: h.assetId, amount: h.amount.toString(), decimals: h.decimals };
      if (h.assetId === this.usdcAssetId) {
        const value = (h.amount * 10n ** BigInt(VALUE_DECIMALS)) / 10n ** BigInt(h.decimals);
        total += value;
        items.push({ ...base, value: value.toString(), valuationStatus: "ok" });
        continue;
      }
      const q = quotes.get(h.assetId);
      const usd = q && parseUsd(q.usd);
      if (!q || !usd) {
        excluded.push(h.assetId);
        items.push({ ...base, value: null, valuationStatus: "unavailable" });
        continue;
      }
      const value = (h.amount * usd.num * 10n ** BigInt(VALUE_DECIMALS)) / (10n ** BigInt(h.decimals + usd.scale));
      const stale = nowMs - q.at.getTime() > q.maxAgeSec * 1000;
      if (stale) excluded.push(h.assetId);
      else total += value;
      items.push({ ...base, value: value.toString(), valuationStatus: stale ? "stale" : "ok",
        priceSource: q.source, priceAt: q.at.toISOString() });
    }
    return { items, totalUsd: total.toString(), valueDecimals: VALUE_DECIMALS, excludedFromTotal: excluded };
  }
}

