// Mainnet/testnet round trip for one asset: buy with USDC, then sell the received amount back, against a running
// server. This script never sees a secret key: it prints each unsigned XDR, you sign it in your wallet (or Stellar
// Lab) and paste the signed XDR back. On success it appends buy and sell evidence records to evidence/routes.json.
//
//   node scripts/roundtrip.ts --asset <id> --address <G...> --usdc 1 [--server http://localhost:8080]
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadEvidence } from "../src/registry/evidence.ts";
import type { Evidence } from "../src/registry/evidence.ts";
import { confirmYes, createApi, openTerminal, parseFlags } from "./lib.ts";

export { confirmYes };

export interface Args { asset: string; address: string; usdc: string; server: string }

export function parseArgs(argv: string[]): Args {
  const v = parseFlags(argv);
  for (const k of ["asset", "address", "usdc"]) if (!v[k]) throw new Error(`missing --${k}`);
  if (!/^\d+(\.\d+)?$/.test(v.usdc) || Number(v.usdc) <= 0) throw new Error("--usdc must be a positive decimal number");
  return { asset: v.asset, address: v.address, usdc: v.usdc, server: v.server ?? "http://localhost:8080" };
}

/** Appends one record per route (default: buy and sell, same two hashes) in the format the registry reads. */
export function appendEvidence(path: string, e: { assetId: string; network: Evidence["network"]; hashes: string[]; at: string },
  routes: string[] = ["buy", "sell"]): void {
  const all = loadEvidence(path);
  for (const route of routes) all.push({ assetId: e.assetId, route, network: e.network, hashes: e.hashes, at: e.at });
  writeFileSync(path, JSON.stringify(all, null, 2) + "\n");
}

/** "1.5" with 7 decimals -> "15000000" */
export function toUnits(decimal: string, decimals: number): string {
  const [whole, frac = ""] = decimal.split(".");
  if (frac.length > decimals) throw new Error(`amount has more than ${decimals} decimals`);
  return (BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0")).toString();
}

export interface Signing { xdr: string; description: string; networkPassphrase: string }
export interface SubmitOut { transaction: { hash: string; status: string }; balances?: unknown }

/**
 * Every transaction of a build, in order (a trustline or a swap): collect all
 * signatures first, confirm once, then submit each and stop at the first that does not succeed. Returns the last
 * submission, whose hash is the leg's evidence.
 */
export async function signAndSubmit(signing: Signing[], io: {
  sign: (req: Signing, i: number, n: number) => Promise<string>;
  confirm: (n: number) => Promise<boolean>;
  submit: (signedXdr: string) => Promise<SubmitOut>;
}): Promise<SubmitOut> {
  if (signing.length === 0) throw new Error("the build returned no transaction to sign");
  const signed: string[] = [];
  for (let i = 0; i < signing.length; i++) signed.push(await io.sign(signing[i]!, i, signing.length));
  if (!(await io.confirm(signing.length))) throw new Error("aborted: nothing submitted for this leg");
  let out: SubmitOut | undefined;
  for (const xdr of signed) {
    out = await io.submit(xdr);
    if (out.transaction.status !== "succeeded") throw new Error(`transaction ${out.transaction.hash} ended ${out.transaction.status}`);
  }
  return out!;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const term = openTerminal();
  const api = createApi(args.server);

  try {
    const { network } = await api("GET", "/v1/health");
    const usdc = (await api("GET", "/v1/assets")).assets.find((a: any) => a.code === "USDC");
    if (!usdc) throw new Error("server has no USDC asset");

    const leg = async (side: "buy" | "sell", amount: string): Promise<{ hash: string; quote: any; balances?: { assetId: string; balance: string }[] }> => {
      const quote = await api("POST", "/v1/swap/quote", { assetId: args.asset, side, amount, address: args.address });
      console.log(`\n${side.toUpperCase()} on ${network}: pay ${quote.amountIn} (${quote.decimalsIn} decimals), receive about ${quote.amountOut}, ` +
        `min ${quote.minOut}, price impact ${quote.priceImpactPct}%, risk ${quote.risk.level}`);
      const built = await api("POST", "/v1/swap/build", { quoteId: quote.quoteId, address: args.address });
      const out = await signAndSubmit(built.signing as Signing[], {
        sign: async (req, i, n) => {
          console.log(`\nSign XDR ${i + 1} of ${n} (${req.description}) on network passphrase "${req.networkPassphrase}":\n\n${req.xdr}\n`);
          return term.readValue("signed XDR");
        },
        confirm: async (n) => network !== "mainnet" || confirmYes(term.ask, n),
        submit: (signedXdr) => api("POST", "/v1/swap/submit", { quoteId: quote.quoteId, address: args.address, signedXdr }),
      });
      // A missing trustline and the setup fee come first; once done, quote and build again to get the swap.
      if (!built.steps.includes("swap")) {
        console.log(`${built.steps.join(" and ")} confirmed: ${out.transaction.hash}; getting a fresh quote for the swap`);
        return leg(side, amount);
      }
      console.log(`${side} confirmed: ${out.transaction.hash}`);
      return { hash: out.transaction.hash as string, quote, balances: out.balances as { assetId: string; balance: string }[] | undefined };
    };

    const buy = await leg("buy", toUnits(args.usdc, usdc.decimals));
    // Sell what was received: the post-trade balance when the server reported it, never more than the quoted output.
    const bal = buy.balances?.find((b) => b.assetId === buy.quote.assetId)?.balance;
    const received = bal && BigInt(bal) < BigInt(buy.quote.amountOut) ? bal : buy.quote.amountOut;
    const sell = await leg("sell", received);
    const path = fileURLToPath(new URL("../evidence/routes.json", import.meta.url));
    appendEvidence(path, { assetId: buy.quote.assetId, network, hashes: [buy.hash, sell.hash], at: new Date().toISOString() });
    console.log(`\nevidence appended to ${path}; restart the server to promote the routes.`);
  } finally {
    term.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(String(e.message ?? e)); process.exitCode = 1; });
}
