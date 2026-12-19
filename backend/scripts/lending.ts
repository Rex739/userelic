// One full Templar borrow cycle on mainnet with the user's own wallet, against a running server: deposit collateral and
// borrow USDC, repay, withdraw the collateral (spec section 11). This script never sees a secret key: it prints each
// transaction or SEP-53 message, you sign it in your wallet and paste the result. After a complete cycle it appends
// borrow_templar evidence.
//
//   node scripts/lending.ts --market <id> --address <G...> --collateral <amount> --borrow <amount> [--server URL]
//
// Amounts are decimals (e.g. 10.5). If a run stops half way, your funds are still in the flow or in your Templar
// account. Continue with the same arguments plus:
//   --from repay|withdraw    start at a later stage
//   --flow <id>              first finish this already started flow, as the --from stage (default borrow)
import { fileURLToPath } from "node:url";
import { fromUnits } from "../src/amounts.ts";
import { ApiError, confirmYes, createApi, openTerminal, parseFlags } from "./lib.ts";
import { appendEvidence, toUnits } from "./roundtrip.ts";

export const STAGES = ["borrow", "repay", "withdraw"] as const;
export type Stage = (typeof STAGES)[number];
const UNITS = /^\d+(\.\d+)?$/;

export interface LendingArgs { market: string; address: string; collateral: string; borrow: string; from: Stage; flow?: string; server: string }
export function parseLendingArgs(argv: string[]): LendingArgs {
  const v = parseFlags(argv);
  for (const k of ["market", "address", "collateral", "borrow"]) if (!v[k]) throw new Error(`missing --${k}`);
  for (const k of ["collateral", "borrow"]) if (!UNITS.test(v[k]!) || Number(v[k]) <= 0) throw new Error(`--${k} must be a positive decimal number`);
  const from = (v.from ?? "borrow") as Stage;
  if (!STAGES.includes(from)) throw new Error(`--from must be one of ${STAGES.join(", ")}`);
  return { market: v.market!, address: v.address!, collateral: v.collateral!, borrow: v.borrow!, from,
    ...(v.flow ? { flow: v.flow } : {}), server: v.server ?? "http://localhost:8080" };
}

export interface FlowIo {
  get(id: string): Promise<any>;
  refresh(id: string): Promise<any>;
  sign(id: string, body: { signedXdr: string } | { signature: string }): Promise<any>;
  /** Show the payload and return the wallet's answer. */
  askSignature(signing: any, step: any): Promise<string>;
  confirm(): Promise<boolean>;
  sleep(): Promise<void>;
  log(msg: string): void;
}

/** Drive a flow to its end. Every signature is confirmed before it is sent. Returns the finished flow. */
export async function driveFlow(start: any, io: FlowIo): Promise<any> {
  let flow = start;
  let shown = "";
  for (;;) {
    if (flow.status === "succeeded") return flow;
    const step = flow.steps.find((s: any) => s.position === flow.currentStep);
    if (flow.status === "failed") {
      const bad = flow.steps.find((s: any) => s.status === "failed") ?? step;
      throw new Error(`flow ${flow.id} failed at "${bad?.description}": ${JSON.stringify(bad?.error ?? {})}`);
    }
    if (step?.status === "awaiting_signature") {
      if (step.signing.expired) { flow = await io.refresh(flow.id); continue; }
      const answer = await io.askSignature(step.signing, step);
      if (!(await io.confirm())) throw new Error(`aborted: this step was not submitted; continue later with --flow ${flow.id}`);
      try {
        flow = await io.sign(flow.id, step.signing.kind === "stellar_tx" ? { signedXdr: answer } : { signature: answer });
      } catch (e) {
        if (!(e instanceof ApiError && e.code === "signature_expired")) throw e;
        io.log("that payload expired while you were signing; here is a new one");
        flow = await io.refresh(flow.id);
      }
      continue;
    }
    const line = `${step?.description ?? "working"} (${step?.status})`;
    if (line !== shown) io.log(shown = line);
    await io.sleep();
    flow = await io.get(flow.id);
  }
}

/** Every transaction hash a finished flow recorded, on Stellar and NEAR, without duplicates. */
export function flowHashes(flow: any): string[] {
  return [...new Set<string>(flow.steps.flatMap((s: any) =>
    [s.result?.hash, ...(s.result?.txHashes ?? []), s.result?.transferTxHash].filter((h) => typeof h === "string")))];
}

/** What to repay: the debt plus 0.1% (at least one unit) for interest that accrues while the bridge delivers it. */
export const repayAmount = (debt: bigint): bigint => debt + (debt / 1000n || 1n);

async function main() {
  const args = parseLendingArgs(process.argv.slice(2));
  const term = openTerminal();
  const api = createApi(args.server);
  try {
    const { network } = await api("GET", "/v1/health");
    const market = (await api("GET", "/v1/lending/markets")).markets.find((m: any) => m.provider === "templar" && m.marketId === args.market);
    if (!market?.collateralAssetId || !market.borrowAssetId) throw new Error(`no supported Templar market ${args.market}`);
    const { assets } = await api("GET", "/v1/assets");
    const col = assets.find((a: any) => a.id === market.collateralAssetId);
    const debtAsset = assets.find((a: any) => a.id === market.borrowAssetId);
    const position = async () => {
      const p = await api("GET", `/v1/portfolio/${args.address}`);
      if (p.positionsStatus !== "ok") throw new Error(`cannot read your lending positions (${p.positionsStatus})`);
      return p.lendingPositions.find((x: any) => x.marketId === args.market);
    };
    const io: FlowIo = {
      get: (id) => api("GET", `/v1/flows/${id}`),
      refresh: (id) => api("POST", `/v1/flows/${id}/refresh`),
      sign: (id, body) => api("POST", `/v1/flows/${id}/sign`, body),
      askSignature: (s, step) => {
        console.log(s.kind === "stellar_tx"
          ? `\nSign this transaction (${step.description}) on network passphrase "${s.networkPassphrase}":\n\n${s.xdr}\n`
          : `\nSign this message (${step.description}) with your wallet's sign-message (SEP-53), exactly as shown:\n\n${s.message}\n`);
        return term.readValue(s.kind === "stellar_tx" ? "signed XDR" : "base64 signature");
      },
      confirm: async () => network !== "mainnet" || confirmYes(term.ask, 1),
      sleep: () => new Promise((r) => setTimeout(r, 5_000)),
      log: (m) => console.log(m),
    };
    const begin = async (stage: Stage) => {
      const base = { address: args.address, marketId: args.market };
      if (stage === "borrow")
        return api("POST", "/v1/lending/borrow", { ...base, collateralAmount: toUnits(args.collateral, col.decimals), borrowAmount: toUnits(args.borrow, debtAsset.decimals) });
      const p = await position();
      if (stage === "repay") {
        const debt = BigInt(p?.debt.amount ?? "0");
        if (debt === 0n) { console.log("nothing to repay"); return undefined; }
        const amount = repayAmount(debt);
        console.log(`repaying ${fromUnits(amount, p.debt.decimals)} ${debtAsset.code} (your debt plus 0.1%)`);
        return api("POST", "/v1/lending/repay", { ...base, amount: amount.toString() });
      }
      if (!p || BigInt(p.collateral.amount) === 0n) throw new Error("no collateral to withdraw in this market");
      if (BigInt(p.debt.amount) > 0n) throw new Error(`you still owe ${fromUnits(BigInt(p.debt.amount), p.debt.decimals)} ${debtAsset.code}; run again with --from repay`);
      return api("POST", "/v1/lending/withdraw", { ...base, amount: p.collateral.amount });
    };

    const hashes: string[] = [];
    let resume = args.flow;
    for (const stage of STAGES.slice(STAGES.indexOf(args.from))) {
      console.log(`\n== ${stage} on ${network} ==`);
      const flow = resume ? await io.get(resume) : await begin(stage);
      resume = undefined;
      if (!flow) continue;
      if (flow.type !== stage) throw new Error(`flow ${flow.id} is a ${flow.type} flow; pass --from ${flow.type}`);
      console.log(`flow ${flow.id}`);
      const done = flowHashes(await driveFlow(flow, io));
      hashes.push(...done);
      console.log(`${stage} done: ${done.join(", ")}`);
    }
    if (args.from !== "borrow") return console.log("\nno evidence recorded: only a run that starts with the borrow proves the whole cycle.");
    const path = fileURLToPath(new URL("../evidence/routes.json", import.meta.url));
    appendEvidence(path, { assetId: col.id, network, hashes: [...new Set(hashes)], at: new Date().toISOString() }, ["borrow_templar"]);
    console.log(`\nevidence appended to ${path}; restart the server to promote the route.`);
  } finally {
    term.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(String(e.message ?? e)); process.exitCode = 1; });
}
