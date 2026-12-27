import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Keypair, Networks, SorobanDataBuilder, Transaction, TransactionBuilder, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { and, eq } from "drizzle-orm";
import type { Config } from "../src/config.ts";
import type { Db } from "../src/db/client.ts";
import { flowSteps, users } from "../src/db/schema.ts";
import { AppError } from "../src/errors.ts";
import type { PrivyClient } from "../src/providers/privy.ts";
import { FlowEngine, openFlowViews } from "../src/flows/engine.ts";
import * as engineModule from "../src/flows/engine.ts";
import { startWorker } from "../src/flows/worker.ts";
import { HOT_CONTRACT, depositReceiver } from "../src/providers/hot.ts";
import { ASSET_TABLE, TemplarClient } from "../src/providers/templar.ts";
import { sacAddress } from "../src/stellar/assets.ts";
import { StellarClient } from "../src/stellar/client.ts";
import { base58Encode, sep53Digest } from "../src/templar/sep53.ts";
import { fakeFetch, testApp, testConfig, testDb } from "./helpers.ts";

const fx = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/templar/${n}.json`, import.meta.url), "utf8"));
const hz = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/horizon/${n}.json`, import.meta.url), "utf8"));
const B = "https://api.templarfi.org/v1";
const cfg: Config = { ...testConfig, network: "mainnet", templarApiKey: "tk_test" };
const RPC = cfg.rpcUrl;
const HZ = cfg.horizonUrl;
const NEAR = cfg.nearRpcUrl;
const ACCT = "9bcb082caf66.user0.tmplr.near";
const MARKET = "ixlmdejaaa-ixlmusdc-1.v1.tmplr.near";
const BRIDGE = fx("deposit-address").address as string;
const MEMO = "1234567890abcdef";
const USDC_T = "nep245:v2_1.omni.hot.tg:1100_111bzQBB65GxAPAVoxqmMcgYo5oS3txhqs1Uh1cgahKQUeTUq1TJu";
const E18 = 10n ** 18n;
const COLLATERAL = (100n * E18).toString(); // 100 deJAAA ~ 102.34 USD at the fixture price

// Deposits through Templar's bridge need a classic asset, so they are exercised with USTRY (classic, 7 decimals). Assets
// that bridge does not list, deJAAA here, go through HOT's.
const USTRY_ID = `stellar:${sacAddress("USTRY", "GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC", "mainnet")}`;
const USTRY_T = ASSET_TABLE.find((r) => r.registryId === USTRY_ID)!.templarId;
const CMARKET = "iustry-ixlmusdc-1.v1.tmplr.near";
const CCOLL = "1000000000"; // 100 USTRY at 1.05 = 105 USD -> at most 52.5 USDC
const cmarket = () => ({ ...fx("markets").data[0], marketId: CMARKET, name: "USTRY/USDC", collateralAsset: USTRY_T });
const T0 = Date.parse("2026-12-17T00:00:00Z");

// The live bridge does not list USTRY; these tests exercise the path for an asset it does list.
const USTRY_BRIDGE = {
  chain: "stellar:mainnet", defuseAssetId: "stellar:mainnet:USTRY:GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC",
  minDepositAmount: "100000", minWithdrawalAmount: "1", withdrawalFee: "0",
};
const idle = (assetId: string, balance: string | null) => ({ assetId, custody: "intents", balance, balanceUsd: 0, unavailable: balance === null });

const HOT = "https://mpc.hex-api.app";
const DEJAAA = ASSET_TABLE[0]!;
const nearTx = (description: string, receiverId = "v2_1.omni.hot.tg") => ({
  chain: "near", description, receiverId,
  actions: [{ type: "FunctionCall", methodName: "mt_transfer_call", args: { receiver_id: MARKET, amount: "1" }, gas: "100000000000000", deposit: "1" }],
});

type Handler = (req: Request) => Response | object | Promise<Response | object>;

/** Fake Templar + Horizon + Stellar RPC + NEAR RPC with mutable state; RPC is dispatched by JSON-RPC method. */
async function world(o: { exists?: boolean; db?: Db; privy?: PrivyClient; stellarOpts?: { pollIntervalMs?: number; pollCapMs?: number } } = {}) {
  const kp = Keypair.random();
  const G = kp.publicKey();
  const clock = { ms: T0 };
  const now = () => new Date(clock.ms);
  let blockN = 0;
  const s = {
    exists: o.exists ?? true,
    deposits: [] as object[],
    idle: [] as object[],
    bridgeTokens: [...fx("bridge-tokens").tokens, USTRY_BRIDGE] as object[],
    withdrawStatus: "PENDING",
    positions: { ...fx("positions").data, borrowPositions: [] as object[] },
    pricesAt: () => Math.floor(clock.ms / 1000),
    submit: ((_r: Request) => fx("submission-200")) as Handler,
    prepare: ((_r: Request) => ({ transactions: [nearTx("Deposit collateral and borrow")] })) as Handler,
    withdraw: ((_r: Request) => ({
      bridgeFee: "100000", bridgeFeeFormatted: "0.01", serviceFeeBps: 0, serviceFee: "0", serviceFeeFormatted: "0",
      partnerFeeBps: 0, partnerFee: "0", amountAfterFees: "1", transactions: [nearTx("Withdraw to Stellar", "intents.near")],
    })) as Handler,
    hot: { credited: false, hasKey: false, settled: false, refusal: undefined as string | undefined, paid: false },
    rpc: {
      simulateTransaction: (call?: any) => call?.functionName === "deposit" ? {
        latestLedger: 1, minResourceFee: "299124", transactionData: new SorobanDataBuilder().build().toXDR("base64"),
        results: [{ auth: [], xdr: nativeToScVal(0n, { type: "u128" }).toXDR("base64") }],
      } : call?.functionName === "is_executed" ? { latestLedger: 1, results: [{ auth: [], xdr: nativeToScVal(s.hot.paid).toXDR("base64") }] }
        : call?.functionName === "balance" ? { latestLedger: 1, results: [{ auth: [], xdr: nativeToScVal(BigInt(COLLATERAL), { type: "i128" }).toXDR("base64") }] } : ({ latestLedger: 1, results: [{ auth: [], xdr: nativeToScVal(0n, { type: "i128" }).toXDR("base64") }] }),
      sendTransaction: () => ({ status: "PENDING", hash: "h" }),
      getTransaction: () => ({ status: "SUCCESS", ledger: 7 }),
    } as Record<string, (call?: any) => object>,
  };
  const prep = (r: Request) => s.prepare(r);
  const routes: Record<string, Handler> = {
    [`GET ${B}/markets`]: () => ({ data: [...fx("markets").data, cmarket()] }),
    [`GET ${B}/relay/universal-account`]: () => fx("ua-derive"),
    [`GET ${B}/relay/accounts/${ACCT}/universal-account`]: () =>
      s.exists ? fx("ua-state") : Response.json({ status: 404 }, { status: 404 }),
    [`GET ${B}/relay/universal-account/config`]: () => ({ ...fx("ua-config"), pow_difficulty: 4 }),
    [`GET ${B}/relay/accounts/${ACCT}/universal-account/keys/Sep53%3A${G}/execution-parameters`]: () => fx("execution-parameters"),
    [`GET ${B}/bridge/tokens`]: () => ({ tokens: s.bridgeTokens }),
    [`GET ${B}/accounts/${ACCT}/balances`]: () => ({ data: s.idle }),
    [`GET ${B}/bridge/deposit/address`]: () => fx("deposit-address"),
    [`GET ${B}/bridge/deposit/status`]: () => ({ deposits: s.deposits }),
    [`POST ${B}/lending/borrow/prepare`]: prep,
    [`POST ${B}/lending/borrow/repay/prepare`]: prep,
    [`POST ${B}/lending/borrow/collateral/deposit/prepare`]: prep,
    [`POST ${B}/lending/borrow/collateral/withdraw/prepare`]: prep,
    [`POST ${B}/bridge/withdraw/prepare`]: (r) => s.withdraw(r),
    [`GET ${B}/bridge/withdraw/status`]: () => ({ status: s.withdrawStatus, withdrawalHash: "x" }),
    [`POST ${B}/relay/submissions`]: (r) => s.submit(r),
    [`GET ${B}/prices`]: () => ({
      data: [...fx("prices").data, { assetId: USTRY_T, symbol: "USTRY", price: 1.05, timestamp: 0, source: "pyth" }]
        .map((p: object) => ({ ...p, timestamp: s.pricesAt() })),
    }),
    [`GET ${B}/accounts/${ACCT}/positions`]: () => ({ data: s.positions }),
    [`GET ${HZ}/accounts/${G}`]: () => ({ ...hz("account"), id: G, sequence: "100", balances: [
      ...hz("account").balances,
      { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", balance: "100.0000000", is_authorized: true },
      { asset_type: "credit_alphanum12", asset_code: "USTRY", asset_issuer: "GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC", balance: "100.0000000", is_authorized: true },
    ] }),
    [`POST ${NEAR}/`]: async (r) => {
      const { method } = await r.clone().json();
      if (method === "query") return { result: { result: [...Buffer.from(String(s.hot.hasKey))] } };
      if (method === "EXPERIMENTAL_tx_status") return { result: { receipts_outcome: [{ outcome: { logs: ['EVENT_JSON:{"memo":"withdraw"}', 'EVENT_JSON:{"memo":"1796825211000001883865"}'] } }] } };
      return { result: { header: { hash: base58Encode(Buffer.alloc(32, ++blockN)) } } };
    },
    [`POST ${HOT}/relay/deposit`]: () => s.hot.credited ? { status: "credited" } : Response.json({ detail: "Tx is not found" }, { status: 404 }),
    [`POST ${HOT}/relay/withdraw`]: () => ({ id: "job", status: "queued" }),
    [`POST ${HOT}/intents/solver`]: async (r) => {
      if ((await r.clone().json()).method === "get_status")
        return { result: s.hot.settled ? { status: "SETTLED", data: { hash: "neartx" } } : { status: "NOT_FOUND_OR_NOT_VALID" } };
      if (s.hot.refusal) return { result: { status: "FAILED", reason: s.hot.refusal } };
      s.hot.settled = true;
      return { result: { status: "OK" } };
    },
  };
  const inner = fakeFetch(routes);
  const rpcCalls: string[] = [];
  const ff = Object.assign((async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === RPC || url === `${RPC}/`) {
      const { method, params } = JSON.parse(String(init!.body));
      rpcCalls.push(method);
      const op: any = method === "simulateTransaction" ? (TransactionBuilder.fromXDR(params.transaction, Networks.PUBLIC) as Transaction).operations[0] : undefined;
      const call = op && { functionName: String(op.func.invokeContract.functionName) };
      return Response.json({ jsonrpc: "2.0", id: 1, result: s.rpc[method]!(call) });
    }
    return inner(input, init);
  }) as typeof fetch, { calls: inner.calls, unmatched: inner.unmatched });
  const db = o.db ?? (await testDb());
  const templar = new TemplarClient(cfg, ff);
  const stellar = new StellarClient(cfg, ff, o.stellarOpts ?? { pollIntervalMs: 0, pollCapMs: 20 });
  const app = await testApp({ config: cfg, db, fetch: ff, now, clients: { templar, stellar, ...(o.privy ? { privy: o.privy } : {}) }, ...(process.env.FLOW_LOG ? { logger: { level: "error" } } : {}) });
  const engine = () => new FlowEngine({ config: cfg, templar: new TemplarClient(cfg, ff), stellar, fetch: ff, now });
  const submits = () => inner.calls.filter((r) => r.method === "POST" && r.url.startsWith(`${B}/relay/submissions`));
  const prepares = () => inner.calls.filter((r) => r.method === "POST" && /prepare$/.test(new URL(r.url).pathname));
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, payload });
  const get = (url: string) => app.inject({ method: "GET", url });
  const sep53 = (message: string) => Buffer.from(kp.sign(sep53Digest(message))).toString("base64");
  const signXdr = (b64: string) => {
    const tx = TransactionBuilder.fromXDR(b64, Networks.PUBLIC) as Transaction;
    tx.sign(kp);
    return tx.toXDR();
  };
  return { kp, G, clock, s, ff, inner, rpcCalls, db, app, engine, submits, prepares, post, get, sep53, signXdr };
}
type World = Awaited<ReturnType<typeof world>>;

const current = (v: any) => v.steps.find((x: any) => x.position === v.currentStep);

/** Withdraw flow: prepare(collateral_withdraw) runs at once and leaves its ua_sign awaiting a signature. */
async function startWithdraw(w: World) {
  const res = await w.post("/v1/lending/withdraw", { address: w.G, marketId: MARKET, amount: COLLATERAL });
  assert.equal(res.statusCode, 200, res.body);
  const v = res.json();
  assert.equal(current(v).kind, "ua_sign");
  assert.equal(current(v).status, "awaiting_signature");
  return v;
}
const signCurrent = (w: World, v: any) =>
  w.post(`/v1/flows/${v.id}/sign`, { signature: w.sep53(current(v).signing.message) });

test("borrow with collateral: stellar_tx, wait_deposit, prepare, prepare, wait_withdraw; stops at a bridge payment with the memo", async () => {
  const w = await world();
  const res = await w.post("/v1/lending/borrow", { address: w.G, marketId: CMARKET, collateralAmount: CCOLL, borrowAmount: "500000000" });
  assert.equal(res.statusCode, 200, res.body);
  const v = res.json();
  assert.equal(v.type, "borrow");
  assert.equal(v.status, "active");
  assert.deepEqual(v.steps.map((x: any) => x.kind), ["stellar_tx", "wait_deposit", "prepare", "prepare", "wait_withdraw"]);
  assert.deepEqual(v.steps.map((x: any) => x.position), [0, 1, 2, 3, 4]);
  assert.equal(v.currentStep, 0);
  const step = v.steps[0];
  assert.equal(step.status, "awaiting_signature");
  assert.equal(step.signing.kind, "stellar_tx");
  assert.equal(step.signing.networkPassphrase, Networks.PUBLIC);
  const tx = TransactionBuilder.fromXDR(step.signing.xdr, Networks.PUBLIC) as Transaction;
  assert.equal(tx.source, w.G);
  assert.equal(tx.memo.type, "text");
  assert.equal(Buffer.from(tx.memo.value as Uint8Array).toString("utf8"), MEMO);
  assert.equal(tx.operations.length, 1);
  const op = tx.operations[0] as any;
  assert.equal(op.type, "payment");
  assert.equal(op.destination, BRIDGE);
  assert.equal(op.asset.code, "USTRY");
  assert.equal(op.amount, "100.0000000");
  assert.ok(Number(tx.timeBounds!.maxTime) > T0 / 1000);
  assert.equal(w.submits().length, 0);
  assert.deepEqual(w.inner.unmatched, []);
});

const hotCalls = (w: World, path: string) => w.inner.calls.filter((r) => r.url === `${HOT}${path}`);
const signTx = (w: World, v: any) => w.post(`/v1/flows/${v.id}/sign`, { signedXdr: w.signXdr(current(v).signing.xdr) });

test("collateral Templar's bridge does not list goes to HOT's contract, for the user's own lending account", async () => {
  const w = await world();
  const started = await w.post("/v1/lending/deposit", { address: w.G, marketId: MARKET, amount: COLLATERAL });
  assert.equal(started.statusCode, 200, started.body);
  let f = started.json();
  assert.deepEqual(f.steps.map((x: any) => x.kind), ["stellar_tx", "wait_deposit", "prepare"]);
  const tx = TransactionBuilder.fromXDR(current(f).signing.xdr, Networks.PUBLIC) as Transaction;
  const call = (tx.operations[0] as any).func.invokeContract;
  const args = call.args.map(scValToNative);
  assert.deepEqual([String(call.functionName), args[0], args[1], `stellar:${args[2]}`], ["deposit", w.G, BigInt(COLLATERAL), DEJAAA.registryId]);
  assert.deepEqual(Buffer.from(args[3]), depositReceiver(ACCT));
  // The contract accepts a deposit for about two minutes after its timestamp.
  const dated = Number(args[4] / 10n ** 12n);
  assert.ok(dated < T0 / 1000 && Number(tx.timeBounds!.maxTime) - dated <= 120);
  assert.ok(Date.parse(current(f).signing.expiresAt) < Number(tx.timeBounds!.maxTime) * 1000);

  f = (await signTx(w, f)).json();
  assert.deepEqual([current(f).kind, current(f).status], ["wait_deposit", "pending"]); // HOT cannot see it yet: keep asking
  w.s.hot.credited = true;
  w.clock.ms += 60_000;
  f = (await w.get(`/v1/flows/${f.id}`)).json();
  assert.deepEqual([current(f).kind, current(f).status], ["ua_sign", "awaiting_signature"]);
  const asked = await hotCalls(w, "/relay/deposit").at(-1)!.clone().json();
  assert.deepEqual([asked.tx, asked.chain, asked.intent_account], [Buffer.from(tx.hash()).toString("hex"), 1100, ACCT]);
  assert.deepEqual(w.inner.unmatched, []);
});

test("the HOT receiver matches real deposits to Templar accounts", () => {
  // Stellar transactions 58d9a350... (2026-12-26) and 45e77300... (2026-12-17)
  assert.equal(base58Encode(depositReceiver("0e0a1ddbbc58.user0.tmplr.near")), "CSY912bcKHVwZxNJS63BP5RbZtYxt8N7aJHprQiGsbgP");
  assert.equal(depositReceiver("948dac9aa4d1.user0.tmplr.near").toString("hex"), "d6cdb8795e6092bcfc587b627e19c5fd119e1db2f60f42ebc5481309b4bd52e1");
});

test("a HOT deposit left unsigned too long is replaced, and one of more than the user holds is refused", async () => {
  const w = await world();
  const f = (await w.post("/v1/lending/deposit", { address: w.G, marketId: MARKET, amount: COLLATERAL })).json();
  w.clock.ms += 80_000;
  assert.equal((await signTx(w, f)).json().error.code, "signature_expired");
  const again = (await w.post(`/v1/flows/${f.id}/refresh`, {})).json();
  assert.notEqual(current(again).signing.xdr, current(f).signing.xdr);
  const more = (await w.post("/v1/lending/deposit", { address: w.G, marketId: MARKET, amount: `${COLLATERAL}0` })).json();
  assert.deepEqual([more.status, more.steps[0].error.code], ["failed", "insufficient_balance"]);
});

/** Returns idle deJAAA; the user has signed everything up to the withdrawal message. */
async function startHotReturn(w: World) {
  w.s.idle = [idle(DEJAAA.templarId, COLLATERAL)];
  const res = await w.post("/v1/lending/return", { address: w.G, assetId: DEJAAA.registryId });
  assert.equal(res.statusCode, 200, res.body);
  return res.json();
}

test("money goes back through HOT: allow the key once, sign the withdrawal, and wait until Stellar shows it paid", async () => {
  const w = await world();
  let f = await startHotReturn(w);
  assert.deepEqual(f.steps.map((x: any) => x.kind), ["prepare", "ua_sign", "intent_sign", "wait_payout"]);
  assert.match(Buffer.from(JSON.parse(current(f).signing.message).payload[0].actions[0].FunctionCall.arguments, "base64").toString(), /"public_key":"ed25519:/);
  f = (await signCurrent(w, f)).json();
  assert.equal(current(f).kind, "intent_sign");
  const message = current(f).signing.message;
  const { signer_id, verifying_contract, intents } = JSON.parse(message);
  assert.deepEqual([signer_id, verifying_contract, intents.length], [ACCT, "intents.near", 1]);
  assert.deepEqual([intents[0].intent, intents[0].amounts, `nep245:${intents[0].token}:${intents[0].token_ids[0]}`], ["mt_withdraw", [COLLATERAL], DEJAAA.templarId]);
  assert.equal((await w.post(`/v1/flows/${f.id}/sign`, { signature: w.sep53("something else") })).json().error.code, "invalid_signature");

  f = (await signCurrent(w, f)).json();
  const sent = await hotCalls(w, "/intents/solver").map((r) => r.clone()).at(-2)!.json();
  assert.deepEqual([sent.method, sent.params[0].signed_datas[0].standard, sent.params[0].signed_datas[0].payload], ["publish_intents", "sep53", message]);
  assert.deepEqual([current(f).kind, current(f).status, f.status], ["wait_payout", "pending", "active"]);
  assert.equal(hotCalls(w, "/relay/withdraw").length, 1);
  w.s.hot.paid = true;
  w.clock.ms += 60_000;
  f = (await w.get(`/v1/flows/${f.id}`)).json();
  assert.deepEqual([f.status, f.steps.at(-1).result.withdrawalId], ["succeeded", "1796825211000001883865"]);
  assert.deepEqual(w.inner.unmatched, []);

  const known = await world();
  known.s.hot.hasKey = true; // the second time, there is only the withdrawal to sign
  assert.deepEqual((await startHotReturn(known)).steps.map((x: any) => x.kind), ["prepare", "intent_sign", "wait_payout"]);
});

test("a withdrawal HOT refuses is retried until its deadline and only then fails", async () => {
  const w = await world();
  w.s.hot.hasKey = true;
  w.s.hot.refusal = "insufficient balance";
  let f = (await signCurrent(w, await startHotReturn(w))).json();
  assert.deepEqual([current(f).status, f.status], ["submitted", "active"]);
  w.clock.ms += 11 * 60_000;
  f = (await w.get(`/v1/flows/${f.id}`)).json();
  assert.deepEqual([f.status, f.steps[1].error.code], ["failed", "withdrawal_refused"]);
});

test("a classic asset is not sent back to an account that does not accept it", async () => {
  const w = await world();
  w.s.bridgeTokens = fx("bridge-tokens").tokens;
  const cetes = ASSET_TABLE[3]!;
  w.s.idle = [idle(cetes.templarId, "5")];
  const res = await w.post("/v1/lending/return", { address: w.G, assetId: cetes.registryId });
  assert.deepEqual([res.statusCode, res.json().error.code], [400, "destination_cannot_receive"]);
});

test("full borrow: signed deposit lands, bridge credit is matched, prepare expands into ua_sign steps with the right body", async () => {
  const w = await world();
  const v = (await w.post("/v1/lending/borrow", { address: w.G, marketId: CMARKET, collateralAmount: CCOLL, borrowAmount: "500000000" })).json();
  const signed = await w.post(`/v1/flows/${v.id}/sign`, { signedXdr: w.signXdr(v.steps[0].signing.xdr) });
  assert.equal(signed.statusCode, 200, signed.body);
  let f = signed.json();
  assert.equal(f.steps[0].status, "succeeded");
  assert.equal(typeof f.steps[0].result.hash, "string");
  assert.equal(current(f).kind, "wait_deposit");
  assert.equal(current(f).status, "pending");

  // Not credited yet: still waiting.
  w.s.deposits = [
    { txHash: null, chain: "stellar:mainnet", defuseAssetId: USTRY_T, amount: "5", decimals: 7, status: "COMPLETED", depositAddress: BRIDGE },
    { txHash: null, chain: "stellar:mainnet", defuseAssetId: USTRY_T, amount: CCOLL, decimals: 7, status: "PENDING", depositAddress: BRIDGE },
  ];
  w.clock.ms += 60_000;
  f = (await w.get(`/v1/flows/${v.id}`)).json();
  assert.equal(current(f).kind, "wait_deposit");
  w.s.deposits = [w.s.deposits[0]!, { ...(w.s.deposits[1] as object), status: "COMPLETED" }];
  w.clock.ms += 60_000;
  f = (await w.get(`/v1/flows/${v.id}`)).json();
  assert.deepEqual(f.steps.map((x: any) => x.kind), ["stellar_tx", "wait_deposit", "prepare", "ua_sign", "prepare", "wait_withdraw"]);
  assert.deepEqual(f.steps.map((x: any) => x.position), [0, 1, 2, 3, 4, 5]);
  assert.equal(f.currentStep, 3);
  assert.equal(current(f).status, "awaiting_signature");
  assert.equal(current(f).signing.kind, "sep53_message");
  assert.equal(current(f).description, "Deposit collateral and borrow");
  const body = await w.prepares()[0]!.clone().json();
  assert.equal(new URL(w.prepares()[0]!.url).pathname, "/v1/lending/borrow/prepare");
  assert.deepEqual(body, {
    marketContract: CMARKET, accountId: ACCT, authMethod: "universal",
    publicKey: `ed25519:${base58Encode(w.kp.rawPublicKey())}`,
    borrowAmount: "500000000", collateralAmount: CCOLL,
    collateralToken: { contract: "v2_1.omni.hot.tg", tokenType: "nep245", tokenId: USTRY_T.split(":").pop() },
  });
  const msg = JSON.parse(current(f).signing.message);
  assert.equal(msg.parameters.nonce, "3");
  assert.equal(msg.payload[0].receiver_id, "v2_1.omni.hot.tg");

  // Sign borrow -> relayer succeeds -> withdraw prepare expands -> sign -> wait_withdraw -> COMPLETED.
  f = (await signCurrent(w, f)).json();
  assert.equal(f.steps[3].status, "succeeded");
  assert.equal(current(f).kind, "ua_sign");
  assert.equal(f.currentStep, 5);
  const wbody = await w.inner.calls.find((r) => r.url.startsWith(`${B}/bridge/withdraw/prepare`))!.clone().json();
  assert.deepEqual(wbody, { accountId: ACCT, token: USDC_T.slice("nep245:".length), amount: "500000000", recipientAddress: w.G, chain: "stellar:mainnet" });
  f = (await signCurrent(w, f)).json();
  assert.equal(current(f).kind, "wait_withdraw");
  w.s.withdrawStatus = "COMPLETED";
  w.clock.ms += 60_000;
  f = (await w.get(`/v1/flows/${v.id}`)).json();
  assert.equal(f.status, "succeeded");
  const wsReq = w.inner.calls.find((r) => r.url.startsWith(`${B}/bridge/withdraw/status`))!;
  assert.equal(new URL(wsReq.url).searchParams.get("withdrawalHash"), fx("submission-200").steps[1].transaction_hash);
  assert.equal(new Set(w.submits().map((r) => r.headers.get("idempotency-key"))).size, 2);
  assert.deepEqual(w.inner.unmatched, []);
});

test("posting a SEP-53 signature while the current step is a stellar_tx is 409 unexpected_signature", async () => {
  const w = await world();
  const v = (await w.post("/v1/lending/borrow", { address: w.G, marketId: CMARKET, collateralAmount: CCOLL, borrowAmount: "500000000" })).json();
  const res = await w.post(`/v1/flows/${v.id}/sign`, { signature: w.sep53("anything") });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().error.code, "unexpected_signature");
  assert.equal((await w.get(`/v1/flows/${v.id}`)).json().steps[0].status, "awaiting_signature");
});

test("relayer 202 leaves the step submitted; the next advance re-sends under the SAME Idempotency-Key and moves on", async () => {
  const w = await world();
  const v = await startWithdraw(w);
  w.s.submit = () => Response.json(fx("submission-202"), { status: 202, headers: { location: "/v1/relay/submissions/x" } });
  let f = (await signCurrent(w, v)).json();
  assert.equal(f.steps[1].status, "submitted");
  assert.equal(f.status, "active");
  assert.equal(w.submits().length, 1);

  // Not due yet: GET does not re-send.
  f = (await w.get(`/v1/flows/${v.id}`)).json();
  assert.equal(w.submits().length, 1);

  w.s.submit = () => fx("submission-200");
  w.clock.ms += 10_000;
  f = (await w.get(`/v1/flows/${v.id}`)).json();
  assert.equal(f.steps[1].status, "succeeded");
  assert.equal(f.steps[1].result.submissionId, fx("submission-200").id);
  assert.equal(current(f).kind, "ua_sign"); // the bridge withdraw prepare expanded
  const keys = w.submits().map((r) => r.headers.get("idempotency-key"));
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1]);
  assert.match(keys[0]!, new RegExp(`^${v.id}:[0-9a-f-]{36}:0$`));
  const [b1, b2] = await Promise.all(w.submits().map((r) => r.clone().text()));
  assert.equal(b1, b2); // identical body: a replay, not a new request
});

test("restart: a new engine over the same db resumes without re-sending completed steps", async () => {
  const w = await world();
  const v = await startWithdraw(w);
  const f = (await signCurrent(w, v)).json();
  assert.equal(f.steps[1].status, "succeeded");
  const sent = w.submits().length;
  const prepared = w.prepares().length;
  const fresh = w.engine();
  w.clock.ms += 60_000;
  const again = await fresh.advance(w.db, v.id);
  assert.equal(again.currentStep, f.currentStep);
  assert.equal(w.submits().length, sent);
  assert.equal(w.prepares().length, prepared);
  assert.equal(again.steps.filter((x) => x.kind === "ua_sign").length, 2); // no duplicate expansion
});

test("crash after the payload is persisted: the step stays submitted and a new engine re-sends with the same key", async () => {
  const w = await world();
  const v = await startWithdraw(w);
  w.s.submit = () => new Response("down", { status: 503 });
  let f = (await signCurrent(w, v)).json();
  assert.equal(f.steps[1].status, "submitted");
  assert.equal(f.status, "active");
  const [row] = await w.db.select().from(flowSteps).where(eq(flowSteps.flowId, v.id)).orderBy(flowSteps.position).offset(1).limit(1);
  assert.equal(typeof (row!.input as any).payload, "string"); // stored before any network send
  assert.ok(row!.nextCheckAt);
  w.s.submit = () => fx("submission-200");
  w.clock.ms += 120_000;
  f = await w.engine().advance(w.db, v.id);
  assert.equal(f.steps[1]!.status, "succeeded");
  const keys = w.submits().map((r) => r.headers.get("idempotency-key"));
  assert.equal(keys.length, 2);
  assert.equal(keys[0], row!.idempotencyKey);
  assert.equal(keys[1], row!.idempotencyKey);
});

test("reverted outcome fails the step and the flow, recording the error", async () => {
  const w = await world();
  const v = await startWithdraw(w);
  w.s.submit = () => ({ ...fx("submission-200"), outcome: "reverted" });
  const f = (await signCurrent(w, v)).json();
  assert.equal(f.status, "failed");
  assert.equal(f.steps[1].status, "failed");
  assert.equal(f.steps[1].error.code, "relayer_reverted");
  assert.equal(f.steps[1].error.details.submissionId, fx("submission-200").id);
  // Terminal: a later advance does nothing.
  w.clock.ms += 60_000;
  await w.get(`/v1/flows/${v.id}`);
  assert.equal(w.submits().length, 1);
});

test("relayer 422 PolicyRejected fails the flow without polling an empty submission id", async () => {
  const w = await world();
  const v = await startWithdraw(w);
  w.s.submit = () => Response.json({ status: 422, detail: "not sponsored", rejections: [{ reason: "contract_not_sponsored" }] }, { status: 422 });
  const f = (await signCurrent(w, v)).json();
  assert.equal(f.status, "failed");
  assert.equal(f.steps[1].error.code, "relayer_rejected");
  assert.ok(!w.inner.calls.some((r) => r.method === "GET" && r.url.includes("/relay/submissions")));
});

test("concurrent double sign on one flow makes exactly one relayer call", async () => {
  const w = await world();
  const v = await startWithdraw(w);
  w.s.submit = () => Response.json(fx("submission-202"), { status: 202 }); // the step stays submitted after the first sign
  const sig = w.sep53(current(v).signing.message);
  const [a, b] = await Promise.all([
    w.post(`/v1/flows/${v.id}/sign`, { signature: sig }),
    w.post(`/v1/flows/${v.id}/sign`, { signature: sig }),
  ]);
  assert.deepEqual([a.statusCode, b.statusCode].sort(), [200, 409], `${a.statusCode} ${a.body.slice(0, 200)} / ${b.statusCode} ${b.body.slice(0, 300)}`);
  assert.equal(w.submits().length, 1);
});

test("a bad SEP-53 signature is 400 invalid_signature and changes nothing", async () => {
  const w = await world();
  const v = await startWithdraw(w);
  const res = await w.post(`/v1/flows/${v.id}/sign`, { signature: Buffer.from(Keypair.random().sign(sep53Digest(current(v).signing.message))).toString("base64") });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, "invalid_signature");
  assert.equal(current((await w.get(`/v1/flows/${v.id}`)).json()).status, "awaiting_signature");
  assert.equal(w.submits().length, 0);
});

test("prepared args keep integers above 2^53 byte-exact through storage into the signed message", async () => {
  const w = await world();
  const big = "123456789012345678901234567890";
  w.s.prepare = () => new Response(`{"transactions":[{"chain":"near","description":"x","receiverId":"a.near","actions":[`
    + `{"type":"FunctionCall","methodName":"m","args":{"amount":${big},"ratio":1.50,"n":7},"gas":"30000000000000","deposit":"0"}]}]}`,
  { headers: { "content-type": "application/json" } });
  const v = await startWithdraw(w);
  const msg = JSON.parse(current(v).signing.message);
  const args = Buffer.from(msg.payload[0].actions[0].FunctionCall.arguments, "base64").toString("utf8");
  assert.equal(args, `{"amount":${big},"ratio":1.50,"n":7}`);
});

test("borrow above 50% LTV of NAV is 400 ltv_above_policy; at the limit it starts", async () => {
  const w = await world();
  // 100 USTRY at 1.05 = 105 USD -> at most 52.5 USDC.
  const over = await w.post("/v1/lending/borrow", { address: w.G, marketId: CMARKET, collateralAmount: CCOLL, borrowAmount: "525000001" });
  assert.equal(over.statusCode, 400);
  assert.equal(over.json().error.code, "ltv_above_policy");
  const ok = await w.post("/v1/lending/borrow", { address: w.G, marketId: CMARKET, collateralAmount: CCOLL, borrowAmount: "525000000" });
  assert.equal(ok.statusCode, 200, ok.body);
});

test("LTV counts the existing position's collateral and debt", async () => {
  const w = await world();
  w.s.positions.borrowPositions = fx("positions").data.borrowPositions; // 100 deJAAA, 0.703184 USDC debt
  const ok = await w.post("/v1/lending/borrow", { address: w.G, marketId: MARKET, borrowAmount: "500000000" });
  assert.equal(ok.statusCode, 200, ok.body);
  assert.deepEqual(ok.json().steps.map((x: any) => x.kind).slice(0, 1), ["prepare"]);
  const over = await w.post("/v1/lending/borrow", { address: w.G, marketId: MARKET, borrowAmount: "505000000" });
  assert.equal(over.json().error.code, "ltv_above_policy");
});

test("borrow without a fresh NAV is refused with 400 nav_unavailable", async () => {
  const w = await world();
  w.s.pricesAt = () => 1_000; // ancient price -> stale
  const res = await w.post("/v1/lending/borrow", { address: w.G, marketId: CMARKET, collateralAmount: CCOLL, borrowAmount: "100000000" });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, "nav_unavailable");
});

test("borrow below the market minimum is 400 below_minimum", async () => {
  const w = await world();
  const res = await w.post("/v1/lending/borrow", { address: w.G, marketId: CMARKET, collateralAmount: CCOLL, borrowAmount: "9999999" });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, "below_minimum");
  assert.equal(res.json().error.details.minimum, "10000000");
});

test("lending input validation: invalid_address and invalid_amount before any provider call; missing key is 503", async () => {
  const w = await world();
  const cases: [string, object, string][] = [
    ["/v1/lending/borrow", { address: "GNOPE", marketId: MARKET, borrowAmount: "1" }, "invalid_address"],
    ["/v1/lending/deposit", { address: w.G, marketId: MARKET, amount: "1.5" }, "invalid_amount"],
    ["/v1/lending/borrow", { address: w.G, marketId: MARKET, borrowAmount: "0" }, "invalid_amount"],
    ["/v1/lending/borrow", { address: w.G, marketId: MARKET, borrowAmount: "100", collateralAmount: "-1" }, "invalid_amount"],
    ["/v1/lending/repay", { address: w.G, marketId: MARKET }, "invalid_amount"],
  ];
  for (const [url, body, code] of cases) {
    const res = await w.post(url, body);
    assert.equal(res.statusCode, 400, url);
    assert.equal(res.json().error.code, code, `${url} ${JSON.stringify(body)}`);
  }
  assert.equal(w.inner.calls.length, 0);
  const noKey = await testApp({ config: { ...cfg, templarApiKey: undefined }, fetch: w.ff, clients: {} });
  const res = await noKey.inject({ method: "POST", url: "/v1/lending/withdraw", payload: { address: w.G, marketId: MARKET, amount: "1" } });
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().error.code, "provider_not_configured");
  const unknown = await (await world()).post("/v1/lending/withdraw", { address: w.G, marketId: "nope.near", amount: "1" }); // fresh 5/min budget
  assert.equal(unknown.statusCode, 400);
  assert.equal(unknown.json().error.code, "unknown_market");
});

test("a lending flow for an address without a universal account starts with the create signature", async () => {
  const w = await world({ exists: false });
  const res = await w.post("/v1/lending/repay", { address: w.G, marketId: MARKET, amount: "20000000" });
  assert.equal(res.statusCode, 200, res.body);
  const v = res.json();
  assert.deepEqual(v.steps.map((x: any) => x.kind), ["ua_sign", "stellar_tx", "wait_deposit", "prepare"]);
  assert.equal(v.steps[0].status, "awaiting_signature");
  const m = JSON.parse(v.steps[0].signing.message);
  assert.deepEqual(m.payload.key, { Sep53: w.G });
  // Create succeeds -> the repay deposit (classic USDC payment) is built next.
  w.s.exists = true;
  const f = (await signCurrent(w, v)).json();
  assert.equal(f.steps[0].status, "succeeded");
  const body = await w.submits()[0]!.clone().json();
  assert.equal(body.kind, "ua_create");
  assert.equal(w.submits()[0]!.headers.get("idempotency-key"), `${v.id}:0`);
  assert.equal(current(f).kind, "stellar_tx");
  const tx = TransactionBuilder.fromXDR(current(f).signing.xdr, Networks.PUBLIC) as Transaction;
  const op = tx.operations[0] as any;
  assert.equal(op.type, "payment");
  assert.equal(op.destination, BRIDGE);
  assert.equal(op.asset.code, "USDC");
  assert.equal(op.amount, "2.0000000");
  assert.equal(Buffer.from(tx.memo.value as Uint8Array).toString("utf8"), MEMO);
});

test("POST /v1/lending/account starts an account flow; a stale create message is refused and regenerated", async () => {
  const w = await world({ exists: false });
  const res = await w.post("/v1/lending/account", { address: w.G });
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.equal(body.accountId, ACCT);
  assert.equal(body.exists, false);
  assert.equal(typeof body.flowId, "string");
  assert.equal(body.signing[0].kind, "sep53_message");
  const stale = body.signing[0].message;

  // The same request again reuses the open flow.
  assert.equal((await w.post("/v1/lending/account", { address: w.G })).json().flowId, body.flowId);

  w.clock.ms += 600_000; // past blockref_max_age_secs
  const late = await w.post(`/v1/flows/${body.flowId}/sign`, { signature: w.sep53(stale) });
  assert.equal(late.statusCode, 409);
  assert.equal(late.json().error.code, "signature_expired");
  assert.equal(w.submits().length, 0);

  // GET does not mine a new proof-of-work: it shows the stale message marked expired.
  const nearCalls = () => w.inner.calls.filter((r) => r.url.startsWith(NEAR)).length;
  const before = nearCalls();
  const g = (await w.get(`/v1/flows/${body.flowId}`)).json();
  assert.equal(g.type, "account");
  assert.equal(current(g).signing.message, stale);
  assert.equal(current(g).signing.expired, true);
  assert.equal(nearCalls(), before);

  // An explicit refresh regenerates it.
  const f = (await w.post(`/v1/flows/${body.flowId}/refresh`, {})).json();
  const fresh = current(f).signing.message;
  assert.notEqual(fresh, stale);
  assert.equal(current(f).signing.expired, undefined);
  assert.ok(Date.parse(current(f).signing.expiresAt) > w.clock.ms);
  assert.equal(nearCalls(), before + 1);

  // A signature over the replaced message is 409 signature_expired, not invalid_signature.
  const old = await w.post(`/v1/flows/${body.flowId}/sign`, { signature: w.sep53(stale) });
  assert.equal(old.statusCode, 409, old.body);
  assert.equal(old.json().error.code, "signature_expired");
  assert.equal(w.submits().length, 0);
  w.s.exists = true;
  const done = (await w.post(`/v1/flows/${body.flowId}/sign`, { signature: w.sep53(fresh) })).json();
  assert.equal(done.status, "succeeded");
  const sub = await w.submits()[0]!.clone().json();
  assert.equal(sub.kind, "ua_create");
  assert.equal(JSON.parse(Buffer.from(sub.payload, "base64").toString()).Sep53.message, fresh);
});

test("a refused ua_create counts as done when the account exists by then (created by another flow)", async () => {
  const w = await world({ exists: false });
  const v = (await w.post("/v1/lending/account", { address: w.G })).json();
  w.s.submit = () => Response.json({ status: 422, detail: "account exists", rejections: [] }, { status: 422 });
  w.s.exists = true;
  const f = (await w.post(`/v1/flows/${v.flowId}/sign`, { signature: w.sep53(v.signing[0].message) })).json();
  assert.equal(f.status, "succeeded");
  assert.equal(f.steps[0].result.created, false);
  // Still a real failure when it does not exist.
  const w2 = await world({ exists: false });
  const v2 = (await w2.post("/v1/lending/account", { address: w2.G })).json();
  w2.s.submit = () => Response.json({ status: 422, detail: "no", rejections: [] }, { status: 422 });
  const f2 = (await w2.post(`/v1/flows/${v2.flowId}/sign`, { signature: w2.sep53(v2.signing[0].message) })).json();
  assert.equal(f2.status, "failed");
  assert.equal(f2.steps[0].error.code, "relayer_rejected");
});

test("POST /v1/lending/account for an existing account returns no flow", async () => {
  const w = await world();
  const res = await w.post("/v1/lending/account", { address: w.G });
  assert.deepEqual(res.json(), { accountId: ACCT, exists: true });
});

test("stellar_tx whose outcome is unknown stays submitted and is resolved later via refresh", async () => {
  const w = await world();
  w.s.rpc.getTransaction = () => ({ status: "NOT_FOUND" });
  const v = (await w.post("/v1/lending/deposit", { address: w.G, marketId: CMARKET, amount: CCOLL })).json();
  assert.deepEqual(v.steps.map((x: any) => x.kind), ["stellar_tx", "wait_deposit", "prepare"]);
  let f = (await w.post(`/v1/flows/${v.id}/sign`, { signedXdr: w.signXdr(v.steps[0].signing.xdr) })).json();
  assert.equal(f.steps[0].status, "submitted");
  const sends = w.rpcCalls.filter((m) => m === "sendTransaction").length;
  w.s.rpc.getTransaction = () => ({ status: "SUCCESS", ledger: 9 });
  w.clock.ms += 10_000;
  f = (await w.get(`/v1/flows/${v.id}`)).json();
  assert.equal(f.steps[0].status, "succeeded");
  assert.equal(w.rpcCalls.filter((m) => m === "sendTransaction").length, sends); // no re-send
});

test("a signed XDR that is not the step's transaction is refused", async () => {
  const w = await world();
  const v = (await w.post("/v1/lending/deposit", { address: w.G, marketId: CMARKET, amount: CCOLL })).json();
  const other = TransactionBuilder.cloneFrom(TransactionBuilder.fromXDR(v.steps[0].signing.xdr, Networks.PUBLIC) as Transaction, { fee: "999" }).build();
  other.sign(w.kp);
  const res = await w.post(`/v1/flows/${v.id}/sign`, { signedXdr: other.toXDR() });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, "signed_xdr_mismatch");
  const res2 = await w.post(`/v1/flows/${v.id}/sign`, {});
  assert.equal(res2.statusCode, 400);
});

test("GET /v1/flows/:id for an unknown flow is 404 flow_not_found", async () => {
  const w = await world();
  for (const id of ["00000000-0000-4000-8000-000000000000", "not-a-uuid"]) {
    const res = await w.get(`/v1/flows/${id}`);
    assert.equal(res.statusCode, 404);
    assert.equal(res.json().error.code, "flow_not_found");
  }
});

test("worker tick advances due flows; the interval is unref'd and stops", async () => {
  const w = await world();
  const v = await startWithdraw(w);
  w.s.submit = () => Response.json(fx("submission-202"), { status: 202 });
  await signCurrent(w, v);
  w.s.submit = () => fx("submission-200");
  w.clock.ms += 10_000;
  const worker = startWorker({ db: w.db, engine: w.engine(), now: () => new Date(w.clock.ms), intervalMs: 5_000 });
  try {
    assert.equal(worker.timer.hasRef(), false);
    await worker.tick();
    // Read-only view: whatever changed was done by the worker pass itself.
    const f = await w.engine().view(w.db, v.id);
    assert.equal(f.steps[1]!.status, "succeeded");
    assert.equal(w.submits().length, 2);
    assert.equal(f.currentStep, 3); // it also ran the bridge withdraw prepare
  } finally {
    await worker.stop();
  }
});

test("worker stop() waits for an in-flight pass", async () => {
  const w = await world();
  const v = await startWithdraw(w);
  w.s.submit = () => Response.json(fx("submission-202"), { status: 202 });
  await signCurrent(w, v);
  w.clock.ms += 10_000;
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  w.s.submit = () => new Response(new ReadableStream({
    async start(c) { await gate; c.enqueue(new TextEncoder().encode(JSON.stringify(fx("submission-200")))); c.close(); },
  }), { headers: { "content-type": "application/json" } });
  const worker = startWorker({ db: w.db, engine: w.engine(), now: () => new Date(w.clock.ms), intervalMs: 5_000 });
  const pass = worker.tick();
  await new Promise((r) => setTimeout(r, 50));
  let stopped = false;
  const stopping = worker.stop().then(() => { stopped = true; });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(stopped, false); // still waiting on the relayer
  release();
  await stopping;
  await pass;
  assert.equal((await w.engine().view(w.db, v.id)).steps[1]!.status, "succeeded");
});

test("GET and the worker never queue behind a held flow lock: they return the stored view (SKIP LOCKED seam)", async () => {
  // PGlite runs one transaction at a time, so a second connection holding the row lock cannot be staged; the
  // fallback is exercised through the engine's lock seam reporting the row as locked.
  const w = await world();
  const v = await startWithdraw(w);
  w.s.submit = () => Response.json(fx("submission-202"), { status: 202 });
  await signCurrent(w, v);
  w.s.submit = () => fx("submission-200");
  w.clock.ms += 10_000; // the submitted step is due
  class Held extends FlowEngine {
    protected override async acquire(tx: Db, flowId: string, skip: boolean) {
      return skip ? "locked" as const : super.acquire(tx, flowId, skip);
    }
  }
  const held = new Held({ config: cfg, templar: new TemplarClient(cfg, w.ff), stellar: undefined, fetch: w.ff, now: () => new Date(w.clock.ms) });
  const view = await held.advance(w.db, v.id, { wait: false });
  assert.equal(view.steps[1]!.status, "submitted");
  assert.equal(w.submits().length, 1); // no second relayer call
  await assert.rejects(held.advance(w.db, "00000000-0000-4000-8000-000000000000", { wait: false }), { code: "flow_not_found" });
  const worker = startWorker({ db: w.db, engine: held, now: () => new Date(w.clock.ms) });
  await worker.tick();
  await worker.stop();
  assert.equal(w.submits().length, 1);
  // A blocking caller (sign/refresh) still takes the lock and runs.
  assert.equal((await held.advance(w.db, v.id)).steps[1]!.status, "succeeded");
  // The real SKIP LOCKED query runs on GET when nobody holds the lock.
  w.s.submit = () => fx("submission-200");
  assert.equal((await w.get(`/v1/flows/${v.id}`)).statusCode, 200);
});

test("an unsigned or wrongly signed XDR is 400 and leaves the step awaiting its signature", async () => {
  const w = await world();
  const v = (await w.post("/v1/lending/deposit", { address: w.G, marketId: CMARKET, amount: CCOLL })).json();
  const unsigned = v.steps[0].signing.xdr;
  const wrong = TransactionBuilder.fromXDR(unsigned, Networks.PUBLIC) as Transaction;
  wrong.sign(Keypair.random());
  for (const xdr of [unsigned, wrong.toXDR()]) {
    const res = await w.post(`/v1/flows/${v.id}/sign`, { signedXdr: xdr });
    assert.equal(res.statusCode, 400, res.body);
    assert.equal(res.json().error.code, "invalid_signature");
  }
  const f = (await w.get(`/v1/flows/${v.id}`)).json();
  assert.equal(f.status, "active");
  assert.equal(f.steps[0].status, "awaiting_signature");
  assert.equal(w.rpcCalls.filter((m) => m === "sendTransaction").length, 0);
});

test("an expired Stellar transaction: GET marks it expired, refresh rebuilds it, the old one is 409 signature_expired", async () => {
  const w = await world();
  const v = (await w.post("/v1/lending/deposit", { address: w.G, marketId: CMARKET, amount: CCOLL })).json();
  const oldSigned = w.signXdr(v.steps[0].signing.xdr);
  w.clock.ms += 15 * 60_000;
  const horizon = () => w.inner.calls.filter((r) => r.url.startsWith(HZ)).length;
  const h0 = horizon();
  const g = (await w.get(`/v1/flows/${v.id}`)).json();
  assert.equal(g.steps[0].signing.expired, true);
  assert.equal(g.steps[0].signing.xdr, v.steps[0].signing.xdr);
  assert.equal(horizon(), h0); // not rebuilt by a read
  const r = (await w.post(`/v1/flows/${v.id}/refresh`, {})).json();
  assert.notEqual(r.steps[0].signing.xdr, v.steps[0].signing.xdr);
  const res = await w.post(`/v1/flows/${v.id}/sign`, { signedXdr: oldSigned });
  assert.equal(res.statusCode, 409, res.body);
  assert.equal(res.json().error.code, "signature_expired");
  assert.match(res.json().error.message, /POST \/v1\/flows\/:id\/refresh/);
  const ok = await w.post(`/v1/flows/${v.id}/sign`, { signedXdr: w.signXdr(r.steps[0].signing.xdr) });
  assert.equal(ok.json().steps[0].status, "succeeded");
});

test("lending POST routes and flow refresh are rate-limited per IP (5/min): the 6th is 429 rate_limited", async () => {
  const w = await world();
  const fresh = await world(); // refresh shares the lending budget (see the shared-budget test), so use a new app
  for (let i = 0; i < 5; i++) {
    const res = await w.post("/v1/lending/withdraw", { address: w.G, marketId: MARKET, amount: COLLATERAL });
    assert.equal(res.statusCode, 200, res.body);
  }
  const res = await w.post("/v1/lending/withdraw", { address: w.G, marketId: MARKET, amount: COLLATERAL });
  assert.equal(res.statusCode, 429);
  assert.equal(res.json().error.code, "rate_limited");
  const id = "00000000-0000-4000-8000-000000000000";
  for (let i = 0; i < 5; i++) assert.equal((await fresh.post(`/v1/flows/${id}/refresh`, {})).statusCode, 404);
  assert.equal((await fresh.post(`/v1/flows/${id}/refresh`, {})).statusCode, 429);
  assert.notEqual((await fresh.get(`/v1/flows/${id}`)).statusCode, 429); // reads are not limited by it
});

test("wait_withdraw fails when its prepare returned no transaction, instead of borrowing an earlier hash", async () => {
  const w = await world();
  w.s.withdraw = () => ({ bridgeFee: "0", serviceFee: "0", amountAfterFees: "0", transactions: [] });
  const v = (await w.post("/v1/lending/withdraw", { address: w.G, marketId: CMARKET, amount: CCOLL })).json();
  const f = (await signCurrent(w, v)).json();
  assert.equal(f.status, "failed");
  const last = f.steps[f.steps.length - 1];
  assert.equal(last.kind, "wait_withdraw");
  assert.equal(last.error.code, "withdrawal_not_prepared");
  assert.ok(!w.inner.calls.some((r) => r.url.startsWith(`${B}/bridge/withdraw/status`)));
});

test("portfolio openFlows lists the address's active flows", async () => {
  const w = await world();
  const v = await startWithdraw(w);
  const views = await openFlowViews(w.db, w.G);
  assert.deepEqual(views.map((x) => x.id), [v.id]);
  const res = await w.get(`/v1/portfolio/${w.G}`);
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(res.json().openFlows.map((x: any) => x.id), [v.id]);
  assert.deepEqual(await openFlowViews(w.db, Keypair.random().publicKey()), []);
});

// ---- final review #5 ----

test("the flow engine caps its Stellar poll well below the client's: an unknown outcome returns submitted fast", { timeout: 30_000 }, async () => {
  // Client default cap is 60s; the engine must not hold the flow lock (and a pool connection) that long.
  const w = await world({ stellarOpts: { pollIntervalMs: 5 } });
  w.s.rpc.getTransaction = () => ({ status: "NOT_FOUND" });
  const v = (await w.post("/v1/lending/deposit", { address: w.G, marketId: CMARKET, amount: CCOLL })).json();
  const engine = new FlowEngine({ config: cfg, templar: new TemplarClient(cfg, w.ff), stellar: new StellarClient(cfg, w.ff, { pollIntervalMs: 5 }),
    fetch: w.ff, now: () => new Date(w.clock.ms), stellarPollCapMs: 50 });
  const t0 = Date.now();
  const f = await engine.sign(w.db, v.id, { signedXdr: w.signXdr(v.steps[0].signing.xdr) });
  assert.ok(Date.now() - t0 < 10_000, `took ${Date.now() - t0}ms`); // the client alone would poll for 60s
  assert.equal(f.steps[0].status, "submitted");
  const [step] = await w.db.select().from(flowSteps).where(and(eq(flowSteps.flowId, v.id), eq(flowSteps.position, 0)));
  assert.ok(step!.nextCheckAt, "next_check_at set so the worker re-checks via refresh");
  assert.equal((engineModule as Record<string, unknown>).FLOW_STELLAR_POLL_CAP_MS, 5000);
});

test("PoW-heavy routes share one 5/min budget per IP: 3 account + 3 deposit -> the 6th is 429", async () => {
  const w = await world();
  const codes: number[] = [];
  for (let i = 0; i < 3; i++) codes.push((await w.post("/v1/lending/account", { address: w.G })).statusCode);
  for (let i = 0; i < 3; i++)
    codes.push((await w.post("/v1/lending/deposit", { address: w.G, marketId: CMARKET, amount: CCOLL })).statusCode);
  assert.deepEqual(codes, [200, 200, 200, 200, 200, 429]);
  const id = "00000000-0000-4000-8000-000000000000";
  assert.equal((await w.post(`/v1/flows/${id}/refresh`, {})).statusCode, 429); // same budget
});

// ---- recovery: money left in the lending account ----

test("less than the bridge's minimum is refused before anything is created", async () => {
  const w = await world();
  const borrow = (collateralAmount: string) => w.post("/v1/lending/borrow", { address: w.G, marketId: CMARKET, collateralAmount, borrowAmount: "10000000" });
  const small = await borrow("99999");
  assert.deepEqual([small.statusCode, small.json().error.code], [400, "below_bridge_minimum"]);
  assert.deepEqual(await openFlowViews(w.db, w.G), []);
});

test("cancel stops a flow that waits for a signature, after which nothing can be signed", async () => {
  const w = await world();
  const v = await startWithdraw(w);
  const c = await w.post(`/v1/flows/${v.id}/cancel`, {});
  assert.equal(c.statusCode, 200, c.body);
  assert.equal(c.json().status, "failed");
  assert.equal(current(c.json()).error.code, "cancelled");
  assert.equal((await signCurrent(w, v)).statusCode, 409);
  assert.equal((await w.post(`/v1/flows/${v.id}/cancel`, {})).json().error.code, "cannot_cancel");
  assert.equal(w.submits().length, 0);
});

test("a submission in flight cannot be cancelled", async () => {
  const w = await world();
  const v = await startWithdraw(w);
  w.s.submit = () => Response.json(fx("submission-202"), { status: 202 });
  await signCurrent(w, v);
  assert.equal((await w.post(`/v1/flows/${v.id}/cancel`, {})).statusCode, 409);
});

test("return sends all of an idle asset back to Stellar; not while another action is open, and not when there is none", async () => {
  const w = await world();
  const back = (assetId = USTRY_ID) => w.post("/v1/lending/return", { address: w.G, assetId });
  assert.equal((await back()).json().error.code, "nothing_to_return");
  w.s.idle = [{ ...idle(USTRY_T, "7"), custody: "wallet" }, idle(USTRY_T, CCOLL)];
  const v = await startWithdraw(w);
  const busy = await back();
  assert.deepEqual([busy.statusCode, busy.json().error.code], [409, "flow_in_progress"]);
  await w.post(`/v1/flows/${v.id}/cancel`, {});
  const res = await back();
  assert.equal(res.statusCode, 200, res.body);
  const f = res.json();
  assert.equal(f.type, "return");
  assert.deepEqual(f.steps.map((x: any) => x.kind), ["prepare", "ua_sign", "wait_withdraw"]);
  assert.deepEqual([f.steps[0].result.bridgeFee, f.steps[0].result.assetId], ["100000", USTRY_ID]); // known before the user signs
  const body = await w.prepares().at(-1)!.clone().json();
  assert.deepEqual([body.amount, body.recipientAddress, body.token], [CCOLL, w.G, USTRY_T.slice("nep245:".length)]);
});

test("a loan can use collateral already in the lending account: no second deposit, and never more than is there", async () => {
  const w = await world();
  const borrow = () => w.post("/v1/lending/borrow", { address: w.G, marketId: CMARKET, collateralAmount: CCOLL, borrowAmount: "500000000", fromAccount: true });
  w.s.idle = [idle(USTRY_T, String(BigInt(CCOLL) - 1n))];
  assert.equal((await borrow()).json().error.code, "insufficient_balance");
  w.s.idle = [idle(USTRY_T, CCOLL)];
  const f = (await borrow()).json();
  assert.deepEqual(f.steps.map((x: any) => x.kind), ["prepare", "ua_sign", "prepare", "wait_withdraw"]);
  assert.equal((await w.prepares()[0]!.clone().json()).collateralAmount, CCOLL);
});

test("idle funds: an unreadable balance is an error, never an empty account", async () => {
  const w = await world();
  w.s.idle = [idle(USTRY_T, null)];
  const res = await w.post("/v1/lending/return", { address: w.G, assetId: USTRY_ID });
  assert.deepEqual([res.statusCode, res.json().error.code], [502, "provider_unavailable"]);
});

test("only its owner can start, sign or cancel loan actions for a wallet we created", async () => {
  const privy = { authenticate: async (h?: string) => {
    if (!h) throw new AppError(401, "unauthorized", "no token");
    return h.replace("Bearer ", "");
  } } as unknown as PrivyClient;
  const w = await world({ privy });
  await w.db.insert(users).values({ privyUserId: "did:privy:owner", walletId: "w1", address: w.G });
  const as = (user: string | undefined, url: string, payload: object) =>
    w.app.inject({ method: "POST", url, payload, ...(user ? { headers: { authorization: `Bearer did:privy:${user}` } } : {}) });
  const input = { address: w.G, marketId: MARKET, amount: COLLATERAL };
  assert.equal((await as(undefined, "/v1/lending/withdraw", input)).statusCode, 401);
  assert.equal((await as("other", "/v1/lending/withdraw", input)).json().error.code, "not_your_wallet");
  assert.equal((await as("other", "/v1/lending/return", { address: w.G, assetId: USTRY_ID })).statusCode, 403);
  const started = await as("owner", "/v1/lending/withdraw", input);
  assert.equal(started.statusCode, 200, started.body);
  const v = started.json();
  const signature = w.sep53(current(v).signing.message);
  assert.equal((await as("other", `/v1/flows/${v.id}/cancel`, {})).statusCode, 403);
  assert.equal((await as("other", `/v1/flows/${v.id}/sign`, { signature })).statusCode, 403);
  assert.equal((await as("owner", `/v1/flows/${v.id}/sign`, { signature })).statusCode, 200);
});
