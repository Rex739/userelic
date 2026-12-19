import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { Account, Asset, Contract, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { transactions } from "../src/db/schema.ts";
import { fakeFetch, testApp, testConfig, testDb } from "./helpers.ts";
import { StellarClient } from "../src/stellar/client.ts";
import { SoroswapClient } from "../src/providers/soroswap.ts";
import type { Config } from "../src/config.ts";

const JAAA = "stellar:CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL";
const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const mainnet: Config = { ...testConfig, network: "mainnet", soroswapApiKey: "sk_test" };
const HZ = testConfig.horizonUrl;
const NOW = new Date("2026-12-16T12:00:00Z");
const fx = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), "utf8"));
const kp = Keypair.random();
const ADDR = kp.publicKey();

const sorobanSwap = (seq = "100") => new TransactionBuilder(new Account(ADDR, seq), { fee: "5000", networkPassphrase: Networks.PUBLIC })
  .addOperation(new Contract(JAAA.slice(8)).call("swap")).setTimeout(300).build();
const classicSwap = () => new TransactionBuilder(new Account(ADDR, "100"), { fee: "200", networkPassphrase: Networks.PUBLIC })
  .addOperation(Operation.payment({ destination: USDC_ISSUER, asset: Asset.native(), amount: "1" })).setTimeout(300).build();

interface Opts {
  swap?: () => { toXDR(): string };
  account?: object | Response;
  issuer?: object;
  now?: () => Date;
  rpc?: () => object;
  quote?: { assetId: string; side: "buy" | "sell"; amount: string; fixture: string };
  stellar?: false; // no Stellar client wired
}
async function setup(o: Opts = {}) {
  const account = o.account ?? { ...fx("horizon/account"), id: ADDR };
  const ff = fakeFetch({
    "POST https://api.soroswap.finance/quote": () => fx(`soroswap/${o.quote?.fixture ?? "quote-sell"}`),
    "POST https://api.soroswap.finance/quote/build": () => ({ xdr: (o.swap ?? sorobanSwap)().toXDR() }),
    [`GET ${HZ}/accounts/${ADDR}`]: () => account as any,
    [`GET ${HZ}/accounts/GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC`]: () => ({ id: "x", flags: { auth_required: false } }),
    [`GET ${HZ}/accounts/${USDC_ISSUER}`]: () => o.issuer ?? { id: USDC_ISSUER, flags: { auth_required: false } },
    "POST https://soroban-testnet.stellar.org/": o.rpc ?? (() => ({})),
  });
  const db = await testDb();
  const app = await testApp({ config: mainnet, fetch: ff, db, now: () => o.now?.() ?? NOW,
    clients: { ...(o.stellar === false ? {} : { stellar: new StellarClient(mainnet, ff, { pollIntervalMs: 0, pollCapMs: 50 }) }), soroswap: new SoroswapClient(mainnet, ff) } });
  const q = (await app.inject({ method: "POST", url: "/v1/swap/quote", payload: o.quote ?? { assetId: JAAA, side: "sell", amount: "1000000000000000000" } })).json();
  return { app, ff, db, quoteId: q.quoteId as string };
}
const build = (app: any, payload: object) => app.inject({ method: "POST", url: "/v1/swap/build", payload });

test("expired quote is 409 quote_expired", async () => {
  let t = NOW;
  const s = await setup({ now: () => t });
  t = new Date(NOW.getTime() + 31_000);
  const res = await build(s.app, { quoteId: s.quoteId, address: ADDR });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().error.code, "quote_expired");
});

test("malformed address is 400 before any provider call", async () => {
  const s = await setup();
  const before = s.ff.calls.length;
  const res = await build(s.app, { quoteId: s.quoteId, address: "nope" });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, "invalid_address");
  assert.equal(s.ff.calls.length, before);
});

test("missing account is 400 account_not_found", async () => {
  const s = await setup({ account: new Response("{}", { status: 404 }) });
  const res = await build(s.app, { quoteId: s.quoteId, address: ADDR });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, "account_not_found");
});

test("auth-required issuer without trustline is 409 and never builds", async () => {
  const s = await setup({ issuer: fx("horizon/issuer") });
  const res = await build(s.app, { quoteId: s.quoteId, address: ADDR });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().error.code, "issuer_authorization_required");
  assert.ok(!s.ff.calls.some((c) => c.url.includes("/quote/build")));
});

test("existing unauthorized trustline is 409", async () => {
  const account = { id: ADDR, sequence: "1", subentry_count: 1, balances: [
    { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC_ISSUER, balance: "0.0000000", is_authorized: false },
    { asset_type: "native", balance: "10.0000000" }] };
  const s = await setup({ account });
  const res = await build(s.app, { quoteId: s.quoteId, address: ADDR });
  assert.equal(res.statusCode, 409);
  assert.equal(res.json().error.code, "issuer_authorization_required");
});

test("existing authorized trustline returns the swap alone", async () => {
  const account = { id: ADDR, sequence: "1", subentry_count: 1, balances: [
    { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC_ISSUER, balance: "0.0000000", is_authorized: true },
    { asset_type: "native", balance: "10.0000000" }] };
  const s = await setup({ account });
  const b = (await build(s.app, { quoteId: s.quoteId, address: ADDR })).json();
  assert.deepEqual(b.steps, ["swap"]);
  assert.equal(b.signing.length, 1);
  assert.equal(b.signing[0].kind, "stellar_tx");
  assert.equal(b.signing[0].networkPassphrase, Networks.PUBLIC);
  assert.equal(b.expiresAt, new Date(NOW.getTime() + 30_000).toISOString());
});

test("missing trustline with Soroban swap returns two signings, trustline first", async () => {
  const s = await setup();
  const res = await build(s.app, { quoteId: s.quoteId, address: ADDR });
  assert.equal(res.statusCode, 200, res.body);
  const b = res.json();
  assert.deepEqual(b.steps, ["change_trust", "swap"]);
  assert.equal(b.signing.length, 2);
  const trust = TransactionBuilder.fromXDR(b.signing[0].xdr, Networks.PUBLIC) as any;
  const swap = TransactionBuilder.fromXDR(b.signing[1].xdr, Networks.PUBLIC) as any;
  assert.equal(trust.operations.length, 1);
  assert.equal(trust.operations[0].type, "changeTrust");
  assert.equal(trust.operations[0].line.code, "USDC");
  assert.equal(trust.operations[0].line.issuer, USDC_ISSUER);
  assert.equal(swap.operations[0].type, "invokeHostFunction");
  assert.equal(trust.source, ADDR);
  assert.equal(BigInt(swap.sequence), BigInt(trust.sequence) + 1n);
});

test("missing trustline with classic swap prepends changeTrust and adds 100 stroops", async () => {
  const s = await setup({ swap: classicSwap });
  const b = (await build(s.app, { quoteId: s.quoteId, address: ADDR })).json();
  assert.deepEqual(b.steps, ["change_trust", "swap"]);
  assert.equal(b.signing.length, 1);
  const tx = TransactionBuilder.fromXDR(b.signing[0].xdr, Networks.PUBLIC) as any;
  assert.deepEqual(tx.operations.map((o: any) => o.type), ["changeTrust", "payment"]);
  assert.ok(Number(tx.fee) >= 300);
  assert.equal(tx.sequence, "101");
});

test("unknown quote is 404", async () => {
  const s = await setup();
  const res = await build(s.app, { quoteId: "00000000-0000-4000-8000-000000000000", address: ADDR });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error.code, "quote_not_found");
});

function signedSwap() {
  const tx = classicSwap();
  tx.sign(kp);
  return tx.toXDR();
}
const SUCCESS = { status: "SUCCESS", ledger: 7 };

test("submit twice sends once, same transaction id, records quote_id, returns balances", async () => {
  let n = 0;
  const s = await setup({ rpc: () => ({ jsonrpc: "2.0", id: 1, result: n++ === 0 ? { status: "PENDING" } : SUCCESS }) });
  const payload = { quoteId: s.quoteId, address: ADDR, signedXdr: signedSwap() };
  const r1 = await s.app.inject({ method: "POST", url: "/v1/swap/submit", payload });
  assert.equal(r1.statusCode, 200);
  const a = r1.json();
  assert.equal(a.transaction.status, "succeeded");
  assert.ok(a.balances.some((b: any) => b.code === "USDC" && b.balance === "12500000"));
  const r2 = await s.app.inject({ method: "POST", url: "/v1/swap/submit", payload });
  assert.equal(r2.json().transaction.id, a.transaction.id);
  const methods = await Promise.all(s.ff.calls.filter((c) => c.url.startsWith("https://soroban-testnet"))
    .map(async (c) => ((await c.json()) as any).method));
  // One send + one poll; the second submit hits the stored row. Each submit also reads the Soroban token's balance.
  assert.deepEqual(methods, ["sendTransaction", "getTransaction", "simulateTransaction", "simulateTransaction"]);
  const [row] = await s.db.select().from(transactions).where(eq(transactions.id, a.transaction.id));
  assert.equal(row.quoteId, s.quoteId);
  assert.equal(row.kind, "swap");
});

test("submit passes a still-submitted transaction through without balances", async () => {
  const s = await setup({ rpc: () => ({ jsonrpc: "2.0", id: 1, result: { status: "PENDING" } }) });
  const res = await s.app.inject({ method: "POST", url: "/v1/swap/submit", payload: { quoteId: s.quoteId, address: ADDR, signedXdr: signedSwap() } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().transaction.status, "submitted");
  assert.equal(res.json().balances, undefined);
});

const USTRY_ISSUER = "GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC";
const USTRY = { assetId: `stellar:${new Asset("USTRY", USTRY_ISSUER).contractId(Networks.PUBLIC)}`, side: "buy" as const, amount: "10000000", fixture: "quote-buy-1usdc" };
const ustryLine = { asset_type: "credit_alphanum12", asset_code: "USTRY", asset_issuer: USTRY_ISSUER, balance: "0.0000000", is_authorized: true };
const withLines = (...lines: object[]) => ({ id: ADDR, sequence: "1", subentry_count: lines.length, balances: [...lines, { asset_type: "native", balance: "10.0000000" }] });

test("buy of a classic asset without a trustline adds the changeTrust for that asset (Soroban swap: two signings)", async () => {
  const s = await setup({ quote: USTRY, account: withLines() });
  const res = await build(s.app, { quoteId: s.quoteId, address: ADDR });
  assert.equal(res.statusCode, 200, res.body);
  const b = res.json();
  assert.deepEqual(b.steps, ["change_trust", "swap"]);
  const trust = TransactionBuilder.fromXDR(b.signing[0].xdr, Networks.PUBLIC) as any;
  assert.equal(trust.operations[0].line.code, "USTRY");
  assert.equal(trust.operations[0].line.issuer, USTRY_ISSUER);
});

test("buy of a classic asset with an authorized trustline returns the swap alone", async () => {
  const s = await setup({ quote: USTRY, account: withLines(ustryLine) });
  const b = (await build(s.app, { quoteId: s.quoteId, address: ADDR })).json();
  assert.deepEqual(b.steps, ["swap"]);
  assert.equal(b.signing.length, 1);
});

test("a swap transaction for a different source account is 502 provider_unavailable (source_mismatch)", async () => {
  const other = Keypair.random().publicKey();
  const s = await setup({ account: withLines({ ...ustryLine, asset_code: "USDC", asset_issuer: USDC_ISSUER, asset_type: "credit_alphanum4" }),
    swap: () => new TransactionBuilder(new Account(other, "100"), { fee: "5000", networkPassphrase: Networks.PUBLIC })
      .addOperation(new Contract(JAAA.slice(8)).call("swap")).setTimeout(300).build() });
  const res = await build(s.app, { quoteId: s.quoteId, address: ADDR });
  assert.equal(res.statusCode, 502);
  assert.equal(res.json().error.code, "provider_unavailable");
  assert.equal(res.json().error.details.reason, "source_mismatch");
});

test("quoting works without a Stellar client; build and submit need it (503)", async () => {
  const s = await setup({ stellar: false });
  assert.ok(s.quoteId, "quote succeeded without a Stellar client");
  const b = await build(s.app, { quoteId: s.quoteId, address: ADDR });
  assert.equal(b.statusCode, 503);
  assert.equal(b.json().error.code, "provider_not_configured");
  const r = await s.app.inject({ method: "POST", url: "/v1/swap/submit", payload: { quoteId: s.quoteId, address: ADDR, signedXdr: "AAAA" } });
  assert.equal(r.statusCode, 503);
});

test("the standalone trustline transaction of a two-signing build is recorded as kind change_trust", async () => {
  const s = await setup({ rpc: () => ({ jsonrpc: "2.0", id: 1, result: SUCCESS }) });
  const b = (await build(s.app, { quoteId: s.quoteId, address: ADDR })).json();
  const trust = TransactionBuilder.fromXDR(b.signing[0].xdr, Networks.PUBLIC);
  trust.sign(kp);
  const r = await s.app.inject({ method: "POST", url: "/v1/swap/submit", payload: { quoteId: s.quoteId, address: ADDR, signedXdr: trust.toXDR() } });
  assert.equal(r.statusCode, 200, r.body);
  const [row] = await s.db.select().from(transactions).where(eq(transactions.id, r.json().transaction.id));
  assert.equal(row.kind, "change_trust");
});

test("submit with an invalid address is 400 invalid_address and calls no provider", async () => {
  const s = await setup();
  const before = s.ff.calls.length;
  const r = await s.app.inject({ method: "POST", url: "/v1/swap/submit", payload: { quoteId: s.quoteId, address: "nope", signedXdr: "AAAA" } });
  assert.equal(r.statusCode, 400);
  assert.equal(r.json().error.code, "invalid_address");
  assert.equal(s.ff.calls.length, before);
});
