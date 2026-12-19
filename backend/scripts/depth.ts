// Depth log (spec goal 2): buy and sell quotes at 1, 10, 50 and 100 USDC for every eligible asset. The server stores
// every quote in its `quotes` table; this prints the table. Quotes only: nothing is built, signed or submitted.
//
//   node scripts/depth.ts [--server http://localhost:8080] [--sizes 1,10,50,100] [--out depth.json]
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { fromUnits } from "../src/amounts.ts";
import { createApi, parseFlags } from "./lib.ts";
import type { Api } from "./lib.ts";
import { toUnits } from "./roundtrip.ts";

export interface DepthRow {
  code: string; assetId: string; usdc: string; at: string;
  buyOut?: string; buyImpactPct?: string; // what `usdc` buys
  sellOut?: string; sellImpactPct?: string; // USDC base units for selling exactly that amount back
  roundTripCostBps?: string;
  error?: string;
}
/** The server allows 60 POSTs a minute per IP; stay under it. */
export const PACE_MS = 1_100;

/** Cost of buying and selling straight back, in basis points of the USDC spent, rounded up. */
export function costBps(spent: bigint, back: bigint): string {
  const lost = (spent - back) * 10_000n;
  return (lost > 0n ? (lost + spent - 1n) / spent : lost / spent).toString();
}

/** One row per asset and size. A failed quote is recorded in its row and never stops the run. */
export async function depth(api: Api, sizes: string[], pause: () => Promise<void>, onRow: (r: DepthRow) => void = () => {}): Promise<DepthRow[]> {
  const assets: any[] = (await api("GET", "/v1/assets")).assets;
  const usdc = assets.find((a) => a.code === "USDC");
  if (!usdc) throw new Error("server has no USDC asset");
  const rows: DepthRow[] = [];
  for (const a of assets.filter((x) => x.id !== usdc.id)) {
    for (const size of sizes) {
      const spent = toUnits(size, usdc.decimals);
      const row: DepthRow = { code: a.code, assetId: a.id, usdc: size, at: new Date().toISOString() };
      try {
        if (a.routes.buy.state === "disabled" || a.routes.sell.state === "disabled") throw new Error("route disabled");
        await pause();
        const buy = await api("POST", "/v1/swap/quote", { assetId: a.id, side: "buy", amount: spent });
        Object.assign(row, { buyOut: buy.amountOut, buyImpactPct: buy.priceImpactPct });
        await pause();
        const sell = await api("POST", "/v1/swap/quote", { assetId: a.id, side: "sell", amount: buy.amountOut });
        Object.assign(row, { sellOut: sell.amountOut, sellImpactPct: sell.priceImpactPct, roundTripCostBps: costBps(BigInt(spent), BigInt(sell.amountOut)) });
      } catch (e) {
        row.error = (e as Error).message;
      }
      rows.push(row);
      onRow(row);
    }
  }
  return rows;
}

async function main() {
  const v = parseFlags(process.argv.slice(2));
  const sizes = (v.sizes ?? "1,10,50,100").split(",").map((s) => s.trim());
  if (!sizes.every((s) => /^\d+(\.\d+)?$/.test(s) && Number(s) > 0)) throw new Error("--sizes must be positive decimal numbers");
  const rows = await depth(createApi(v.server ?? "http://localhost:8080"), sizes,
    () => new Promise((r) => setTimeout(r, PACE_MS)),
    (r) => console.log(r.error
      ? `${r.code.padEnd(8)} ${r.usdc.padStart(5)} USDC  no quote: ${r.error}`
      : `${r.code.padEnd(8)} ${r.usdc.padStart(5)} USDC  back ${fromUnits(BigInt(r.sellOut!), 7).padStart(12)}  cost ${r.roundTripCostBps} bps  impact ${r.buyImpactPct}% / ${r.sellImpactPct}%`));
  if (v.out) writeFileSync(v.out, JSON.stringify(rows, null, 2) + "\n");
  if (rows.every((r) => r.error)) throw new Error("no asset could be quoted");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(String(e.message ?? e)); process.exitCode = 1; });
}
