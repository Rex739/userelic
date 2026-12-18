// Mainnet/testnet round trip for one asset: buy with USDC, then sell the received amount back, against a running
// server. This script never sees a secret key: it prints each unsigned XDR, you sign it in your wallet (or Stellar
// Lab) and paste the signed XDR back. On success it appends buy and sell evidence records to evidence/routes.json.
//
//   node scripts/roundtrip.ts --asset <id> --address <G...> --usdc 1 [--server http://localhost:8080]
import { readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { loadEvidence } from "../src/registry/evidence.ts";
import type { Evidence } from "../src/registry/evidence.ts";

export interface Args { asset: string; address: string; usdc: string; server: string }

export function parseArgs(argv: string[]): Args {
  const v: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i];
    if (!k.startsWith("--") || argv[i + 1] === undefined) throw new Error(`bad argument ${k}`);
    v[k.slice(2)] = argv[i + 1];
  }
  for (const k of ["asset", "address", "usdc"]) if (!v[k]) throw new Error(`missing --${k}`);
  if (!/^\d+(\.\d+)?$/.test(v.usdc) || Number(v.usdc) <= 0) throw new Error("--usdc must be a positive decimal number");
  return { asset: v.asset, address: v.address, usdc: v.usdc, server: v.server ?? "http://localhost:8080" };
}

/** Appends one buy and one sell record (same two hashes) in the format the registry reads. */
export function appendEvidence(path: string, e: { assetId: string; network: Evidence["network"]; hashes: string[]; at: string }): void {
  const all = loadEvidence(path);
  for (const route of ["buy", "sell"]) all.push({ assetId: e.assetId, route, network: e.network, hashes: e.hashes, at: e.at });
  writeFileSync(path, JSON.stringify(all, null, 2) + "\n");
}

/** "1.5" with 7 decimals -> "15000000" */
export function toUnits(decimal: string, decimals: number): string {
  const [whole, frac = ""] = decimal.split(".");
  if (frac.length > decimals) throw new Error(`--usdc has more than ${decimals} decimals`);
  return (BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0")).toString();
}

export interface Signing { xdr: string; description: string; networkPassphrase: string }
export interface SubmitOut { transaction: { hash: string; status: string }; balances?: unknown }

/**
 * Every transaction of a build, in order (e.g. a trustline, then the swap one sequence number later): collect all
 * signatures first, confirm once, then submit each and stop at the first that does not succeed. Returns the last
 * submission (the swap), whose hash is the leg's evidence.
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

/** The mainnet gate: only the exact answer YES proceeds. A rejected `ask` (closed stdin) propagates as an error. */
export async function confirmYes(ask: (question: string) => Promise<string>, n: number): Promise<boolean> {
  return (await ask(`This submits ${n} REAL mainnet transaction(s). type YES to continue: `)) === "YES";
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!process.stdin.isTTY) throw new Error("stdin is not a terminal: this script prompts for signed XDRs and a confirmation; run it interactively");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let closed = false;
  let rejectPending: ((e: Error) => void) | undefined;
  rl.on("close", () => { closed = true; rejectPending?.(new Error("stdin closed before an answer was given; nothing was submitted")); });
  const ask = (q: string) => new Promise<string>((res, rej) => {
    if (closed) return rej(new Error("stdin closed before an answer was given; nothing was submitted"));
    rejectPending = rej;
    rl.question(q, (a) => { rejectPending = undefined; res(a); });
  });
  const api = async (method: string, path: string, body?: object) => {
    const r = await fetch(args.server + path, {
      method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined,
    });
    const json: any = await r.json();
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(json.error ?? json)}`);
    return json;
  };
  const readSigned = async () => {
    // Terminals cap a pasted line at ~4096 characters; "@file" reads the signed XDR from a file instead.
    const line = (await ask("paste the signed XDR (or @path to a file containing it): ")).trim();
    return line.startsWith("@") ? readFileSync(line.slice(1), "utf8").trim() : line;
  };

  const { network } = await api("GET", "/v1/health");
  const usdc = (await api("GET", "/v1/assets")).assets.find((a: any) => a.code === "USDC");
  if (!usdc) throw new Error("server has no USDC asset");

  const leg = async (side: "buy" | "sell", amount: string) => {
    const quote = await api("POST", "/v1/swap/quote", { assetId: args.asset, side, amount, address: args.address });
    console.log(`\n${side.toUpperCase()} on ${network}: pay ${quote.amountIn} (${quote.decimalsIn} decimals), receive about ${quote.amountOut}, ` +
      `min ${quote.minOut}, price impact ${quote.priceImpactPct}%, risk ${quote.risk.level}`);
    const built = await api("POST", "/v1/swap/build", { quoteId: quote.quoteId, address: args.address });
    const out = await signAndSubmit(built.signing as Signing[], {
      sign: async (req, i, n) => {
        console.log(`\nSign XDR ${i + 1} of ${n} (${req.description}) on network passphrase "${req.networkPassphrase}":\n\n${req.xdr}\n`);
        return readSigned();
      },
      confirm: async (n) => network !== "mainnet" || confirmYes(ask, n),
      submit: (signedXdr) => api("POST", "/v1/swap/submit", { quoteId: quote.quoteId, address: args.address, signedXdr }),
    });
    console.log(`${side} confirmed: ${out.transaction.hash}`);
    return { hash: out.transaction.hash as string, quote, balances: out.balances as { assetId: string; balance: string }[] | undefined };
  };

  try {
    const buy = await leg("buy", toUnits(args.usdc, usdc.decimals));
    // Sell what was received: the post-trade balance when the server reported it, never more than the quoted output.
    const bal = buy.balances?.find((b) => b.assetId === buy.quote.assetId)?.balance;
    const received = bal && BigInt(bal) < BigInt(buy.quote.amountOut) ? bal : buy.quote.amountOut;
    const sell = await leg("sell", received);
    const path = fileURLToPath(new URL("../evidence/routes.json", import.meta.url));
    appendEvidence(path, { assetId: buy.quote.assetId, network, hashes: [buy.hash, sell.hash], at: new Date().toISOString() });
    console.log(`\nevidence appended to ${path}; restart the server to promote the routes.`);
  } finally {
    rl.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(String(e.message ?? e)); process.exitCode = 1; });
}
