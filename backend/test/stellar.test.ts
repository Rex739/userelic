import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Account, Asset, Keypair, Networks, Operation, TransactionBuilder, xdr, nativeToScVal } from "@stellar/stellar-sdk";
import { StellarClient } from "../src/stellar/client.ts";
import { eq } from "drizzle-orm";
import { transactions } from "../src/db/schema.ts";
import { sacAddress } from "../src/stellar/assets.ts";
import { fakeFetch, testConfig, testDb } from "./helpers.ts";

const fx = (p: string) => JSON.parse(readFileSync(new URL(`./fixtures/${p}`, import.meta.url), "utf8"));
const HZ = "https://horizon-testnet.stellar.org";
const RPC = "https://soroban-testnet.stellar.org";
const ISS = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const fast = { pollIntervalMs: 0, pollCapMs: 200 };

function signed(kp: Keypair, passphrase = Networks.TESTNET, seq = "1") {
  const tx = new TransactionBuilder(new Account(kp.publicKey(), seq), { fee: "100", networkPassphrase: passphrase })
    .addOperation(Operation.payment({ destination: ISS, asset: Asset.native(), amount: "1" }))
    .setTimeout(30).build();
  tx.sign(kp);
  return tx;
}

function failedResult(code: "txBadSeq") {
  const r = new xdr.TransactionResult({
    feeCharged: 100n,
    result: xdr.TransactionResultResult.txBadSeq(),
    ext: xdr.TransactionResultExt.v0(),
  });
  return r.toXDR("base64");
}

// RPC handler cannot read the body synchronously, so we dispatch on call order: sendTransaction then getTransaction.
function makeRpc(sendResult: object, getResult: object) {
  let n = 0;
  return () => {
    const result = n++ === 0 ? sendResult : getResult;
    return { jsonrpc: "2.0", id: 1, result };
  };
}

test("getAccount parses balances", async () => {
  const f = fakeFetch({ [`GET ${HZ}/accounts/GABC`]: () => fx("horizon/account.json") });
  const c = new StellarClient(testConfig, f);
  const a = await c.getAccount("GABC");
  assert.equal(a.exists, true);
  assert.equal(a.subentries, 2);
  assert.equal(a.sequence, "123456789");
  const usdc = a.balances.find((b) => b.code === "USDC")!;
  assert.equal(usdc.balance, 12_500_000n);
  assert.equal(usdc.authorized, true);
  assert.equal(usdc.issuer, ISS);
  assert.equal(usdc.assetId, "stellar:" + sacAddress("USDC", ISS, "testnet"));
  assert.equal(usdc.decimals, 7);
  assert.equal(a.balances.find((b) => b.code === "EURC")!.authorized, false);
  const native = a.balances.find((b) => b.code === "XLM")!;
  assert.equal(native.balance, 995_000_000n);
  assert.equal(native.assetId, "stellar:" + Asset.native().contractId(Networks.TESTNET));
  assert.equal(native.authorized, true);
});

test("getAccount reads whether senders must add a memo", async () => {
  const get = async (data: object) => {
    const f = fakeFetch({ [`GET ${HZ}/accounts/GABC`]: () => ({ sequence: "1", balances: [], data }) });
    return (await new StellarClient(testConfig, f).getAccount("GABC")).memoRequired;
  };
  assert.equal(await get({ "config.memo_required": "MQ==" }), true);
  assert.equal(await get({}), false);
});

test("getAccount unknown account", async () => {
  const f = fakeFetch({ [`GET ${HZ}/accounts/GNOPE`]: () => new Response("{}", { status: 404 }) });
  const a = await new StellarClient(testConfig, f).getAccount("GNOPE");
  assert.deepEqual(a, { exists: false, balances: [], subentries: 0, sequence: "0", sequenceLedger: 0, spendableXlm: 0n, memoRequired: false });
});

test("getIssuerFlags", async () => {
  const f = fakeFetch({ [`GET ${HZ}/accounts/${ISS}`]: () => fx("horizon/issuer.json") });
  assert.deepEqual(await new StellarClient(testConfig, f).getIssuerFlags(ISS),
    { authRequired: true, authRevocable: false, clawback: true });
});

test("getTokenBalance decodes i128", async () => {
  const retval = nativeToScVal(5_000_000_000_000_000_000n, { type: "i128" }).toXDR("base64");
  const f = fakeFetch({ [`POST ${RPC}/`]: () => ({ jsonrpc: "2.0", id: 1, result: { results: [{ xdr: retval }] } }) });
  const c = new StellarClient(testConfig, f);
  const v = await c.getTokenBalance("CA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUWDA", ISS);
  assert.equal(v, 5_000_000_000_000_000_000n);
});

test("submitSigned is idempotent on identical XDR", async () => {
  const db = await testDb();
  const kp = Keypair.random();
  const tx = signed(kp);
  const f = fakeFetch({
    [`POST ${RPC}/`]: makeRpc({ status: "PENDING", hash: Buffer.from(tx.hash()).toString("hex") },
      { status: "SUCCESS", ledger: 77 }),
  });
  const c = new StellarClient(testConfig, f, fast);
  const a = await c.submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  const b = await c.submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(a.id, b.id);
  assert.equal(a.status, "succeeded");
  assert.equal(a.ledger, 77);
  assert.equal(a.hash, Buffer.from(tx.hash()).toString("hex"));
  const sends = await Promise.all(f.calls.map(async (r) => (await r.clone().json()).method));
  assert.equal(sends.filter((m) => m === "sendTransaction").length, 1);
});

test("concurrent identical submits send once", async () => {
  const db = await testDb();
  const kp = Keypair.random();
  const tx = signed(kp);
  const f = fakeFetch({
    [`POST ${RPC}/`]: makeRpc({ status: "PENDING", hash: "h" }, { status: "SUCCESS", ledger: 5 }),
  });
  const c = new StellarClient(testConfig, f, fast);
  const [a, b] = await Promise.all([
    c.submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" }),
    c.submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" }),
  ]);
  assert.equal(a.id, b.id);
  const sends = await Promise.all(f.calls.map(async (r) => (await r.clone().json()).method));
  assert.equal(sends.filter((m) => m === "sendTransaction").length, 1);
});

test("failed transaction stores resultCode", async () => {
  const db = await testDb();
  const kp = Keypair.random();
  const tx = signed(kp);
  const f = fakeFetch({
    [`POST ${RPC}/`]: makeRpc({ status: "PENDING", hash: "h" },
      { status: "FAILED", ledger: 9, resultXdr: failedResult("txBadSeq") }),
  });
  const r = await new StellarClient(testConfig, f, fast)
    .submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(r.status, "failed");
  assert.equal(r.resultCode, "tx_bad_seq");
});

test("send ERROR is recorded as failed with decoded code", async () => {
  const db = await testDb();
  const kp = Keypair.random();
  const tx = signed(kp);
  const f = fakeFetch({
    [`POST ${RPC}/`]: makeRpc({ status: "ERROR", errorResultXdr: failedResult("txBadSeq") }, { status: "NOT_FOUND" }),
  });
  const r = await new StellarClient(testConfig, f, fast)
    .submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(r.status, "failed");
  assert.equal(r.resultCode, "tx_bad_seq");
});

test("wrong network rejected before sending", async () => {
  const db = await testDb();
  const kp = Keypair.random();
  const tx = signed(kp);
  const f = fakeFetch({});
  const c = new StellarClient({ ...testConfig, network: "mainnet" }, f, fast);
  await assert.rejects(c.submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" }),
    (e: any) => e.code === "wrong_network" && e.status === 400);
  assert.equal(f.calls.length, 0);
});

test("source mismatch rejected", async () => {
  const db = await testDb();
  const kp = Keypair.random();
  const tx = signed(kp);
  const c = new StellarClient(testConfig, fakeFetch({}), fast);
  await assert.rejects(c.submitSigned(db, { xdr: tx.toXDR(), address: Keypair.random().publicKey(), kind: "swap" }),
    (e: any) => e.code === "source_mismatch");
});

test("fee-bump envelope accepted, inner source checked", async () => {
  const db = await testDb();
  const kp = Keypair.random();
  const sponsor = Keypair.random();
  const inner = signed(kp);
  const fb = TransactionBuilder.buildFeeBumpTransaction(sponsor, "200", inner, Networks.TESTNET);
  fb.sign(sponsor);
  const f = fakeFetch({ [`POST ${RPC}/`]: makeRpc({ status: "PENDING", hash: "h" }, { status: "SUCCESS", ledger: 1 }) });
  const r = await new StellarClient(testConfig, f, fast)
    .submitSigned(db, { xdr: fb.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(r.status, "succeeded");
  assert.equal(r.hash, Buffer.from(fb.hash()).toString("hex"));
});

const methods = (f: { calls: Request[] }) => Promise.all(f.calls.map(async (r) => (await r.clone().json()).method));

test("resubmit of a still-submitted row re-sends (DUPLICATE ok) and polls to final", async () => {
  const db = await testDb();
  const kp = Keypair.random();
  const tx = signed(kp);
  const f1 = fakeFetch({ [`POST ${RPC}/`]: makeRpc({ status: "PENDING", hash: "h" }, { status: "NOT_FOUND" }) });
  const c1 = new StellarClient(testConfig, f1, { pollIntervalMs: 0, pollCapMs: 5 });
  const a = await c1.submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(a.status, "submitted");
  let g = 0;
  const f2 = rpcBy({ sendTransaction: () => ({ status: "DUPLICATE", hash: "h" }),
    getTransaction: () => g++ === 0 ? { status: "NOT_FOUND" } : { status: "SUCCESS", ledger: 3 } });
  const b = await new StellarClient(testConfig, f2, fast)
    .submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(b.id, a.id);
  assert.equal(b.status, "succeeded");
  assert.equal(b.ledger, 3);
  assert.deepEqual(await methods(f2), ["getTransaction", "sendTransaction", "getTransaction"]);
  const row = (await db.select().from(transactions).where(eq(transactions.id, a.id)))[0];
  assert.equal(row.status, "succeeded");
});

test("resubmit of a finished row makes no network calls", async () => {
  const db = await testDb();
  const kp = Keypair.random();
  const tx = signed(kp);
  const f1 = fakeFetch({ [`POST ${RPC}/`]: makeRpc({ status: "PENDING", hash: "h" }, { status: "SUCCESS", ledger: 3 }) });
  await new StellarClient(testConfig, f1, fast).submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  const f2 = fakeFetch({});
  const r = await new StellarClient(testConfig, f2, fast)
    .submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(r.status, "succeeded");
  assert.equal(f2.calls.length, 0);
});

test("insert-race loser polls without re-sending", async () => {
  const db = await testDb();
  const kp = Keypair.random();
  const tx = signed(kp);
  // Method-aware fake: sendTransaction -> PENDING, getTransaction -> NOT_FOUND once, then SUCCESS.
  const inner = fakeFetch({ [`POST ${RPC}/`]: () => ({}) });
  let gets = 0;
  const f = Object.assign((async (url: any, init?: RequestInit) => {
    await inner(url, init);
    const m = JSON.parse(String(init!.body)).method;
    const result = m === "sendTransaction" ? { status: "PENDING", hash: "h" }
      : gets++ === 0 ? { status: "NOT_FOUND" } : { status: "SUCCESS", ledger: 4 };
    return Response.json({ jsonrpc: "2.0", id: 1, result });
  }) as typeof fetch, { calls: inner.calls, unmatched: inner.unmatched });
  const c = new StellarClient(testConfig, f, fast);
  const [a, b] = await Promise.all([
    c.submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" }),
    c.submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" }),
  ]);
  assert.equal(a.id, b.id);
  assert.equal((await methods(f)).filter((m) => m === "sendTransaction").length, 1);
  assert.equal(b.status, "succeeded");
});

// Method-aware RPC fake. Each handler may return a result object or a Response (e.g. a 503).
function rpcBy(h: Record<string, () => object | Response>) {
  const inner = fakeFetch({ [`POST ${RPC}/`]: () => ({}) });
  const counts: Record<string, number> = {};
  const f = Object.assign((async (url: any, init?: RequestInit) => {
    await inner(url, init);
    const m = JSON.parse(String(init!.body)).method as string;
    counts[m] = (counts[m] ?? 0) + 1;
    const out = h[m]!();
    return out instanceof Response ? out : Response.json({ jsonrpc: "2.0", id: 1, result: out });
  }) as typeof fetch, { calls: inner.calls, unmatched: inner.unmatched, counts });
  return f;
}

async function stuckRow(db: Awaited<ReturnType<typeof testDb>>, kp: Keypair, tx: ReturnType<typeof signed>) {
  const f = rpcBy({ sendTransaction: () => ({ status: "PENDING", hash: "h" }), getTransaction: () => ({ status: "NOT_FOUND" }) });
  const rec = await new StellarClient(testConfig, f, { pollIntervalMs: 0, pollCapMs: 5 })
    .submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(rec.status, "submitted");
  return rec;
}

test("resubmit of submitted row checks getTransaction first and does not re-send when SUCCESS", async () => {
  const db = await testDb(); const kp = Keypair.random(); const tx = signed(kp);
  const a = await stuckRow(db, kp, tx);
  const f = rpcBy({ sendTransaction: () => { throw new Error("must not send"); }, getTransaction: () => ({ status: "SUCCESS", ledger: 8 }) });
  const b = await new StellarClient(testConfig, f, fast).submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(b.id, a.id); assert.equal(b.status, "succeeded"); assert.equal(f.counts.sendTransaction, undefined);
});

test("send ERROR txBadSeq but getTransaction SUCCESS ends succeeded", async () => {
  const db = await testDb(); const kp = Keypair.random(); const tx = signed(kp);
  const f = rpcBy({
    sendTransaction: () => ({ status: "ERROR", errorResultXdr: failedResult("txBadSeq") }),
    getTransaction: () => ({ status: "SUCCESS", ledger: 12 }),
  });
  const r = await new StellarClient(testConfig, f, fast).submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(r.status, "succeeded"); assert.equal(r.ledger, 12);
});

test("fee-bump inner failure stores inner code", async () => {
  const db = await testDb(); const kp = Keypair.random(); const sponsor = Keypair.random();
  const fb = TransactionBuilder.buildFeeBumpTransaction(sponsor, "200", signed(kp), Networks.TESTNET);
  fb.sign(sponsor);
  const ip = new xdr.InnerTransactionResultPair({ transactionHash: Buffer.alloc(32), result: new xdr.InnerTransactionResult({
    feeCharged: 100n, result: xdr.InnerTransactionResultResult.txBadSeq(), ext: xdr.InnerTransactionResultExt.v0() }) });
  const rx = new xdr.TransactionResult({ feeCharged: 100n, result: xdr.TransactionResultResult.txFeeBumpInnerFailed(ip),
    ext: xdr.TransactionResultExt.v0() }).toXDR("base64");
  const f = rpcBy({ sendTransaction: () => ({ status: "PENDING" }), getTransaction: () => ({ status: "FAILED", ledger: 2, resultXdr: rx }) });
  const r = await new StellarClient(testConfig, f, fast).submitSigned(db, { xdr: fb.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(r.status, "failed"); assert.equal(r.resultCode, "tx_bad_seq");
});

test("tx_failed stores the failing op code", async () => {
  const db = await testDb(); const kp = Keypair.random(); const tx = signed(kp);
  const op = xdr.OperationResult.opInner(xdr.OperationResultTr.payment(xdr.PaymentResult.paymentUnderfunded()));
  const rx = new xdr.TransactionResult({ feeCharged: 100n, result: xdr.TransactionResultResult.txFailed([op]),
    ext: xdr.TransactionResultExt.v0() }).toXDR("base64");
  const f = rpcBy({ sendTransaction: () => ({ status: "PENDING" }), getTransaction: () => ({ status: "FAILED", ledger: 2, resultXdr: rx }) });
  const r = await new StellarClient(testConfig, f, fast).submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(r.resultCode, "tx_failed"); assert.equal(r.opCode, "payment_underfunded");
});

test("a 503 during polling is retried until SUCCESS", async () => {
  const db = await testDb(); const kp = Keypair.random(); const tx = signed(kp);
  let g = 0;
  const f = rpcBy({ sendTransaction: () => ({ status: "PENDING" }),
    getTransaction: () => g++ === 0 ? new Response("down", { status: 503 }) : { status: "SUCCESS", ledger: 6 } });
  const r = await new StellarClient(testConfig, f, fast).submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(r.status, "succeeded");
});

// Wraps db so the first `ghosts` inserts lose a conflict to a "winner" row that is deleted before the loser's lookup.
function ghostDb(db: Awaited<ReturnType<typeof testDb>>, tx: ReturnType<typeof signed>, address: string, ghosts: number) {
  const xdrHash = createHash("sha256").update(Buffer.from(tx.toXDR(), "base64")).digest("hex");
  let left = ghosts;
  return new Proxy(db, {
    get(t, k) {
      if (k !== "insert") return (t as any)[k].bind(t);
      return (table: any) => ({ values: (v: any) => ({ onConflictDoNothing: () => ({ returning: async () => {
        if (left-- > 0) {
          await db.insert(table).values({ ...v, id: undefined });
          const r = await db.insert(table).values(v).onConflictDoNothing().returning();
          await db.delete(table); // winner got TRY_AGAIN_LATER and deleted its row
          return r;
        }
        return db.insert(table).values(v).onConflictDoNothing().returning();
      } }) }) });
    },
  }) as typeof db;
}

test("race loser whose winner row vanished re-enters and sends (not 409)", async () => {
  const db = await testDb(); const kp = Keypair.random(); const tx = signed(kp);
  const f = rpcBy({ sendTransaction: () => ({ status: "PENDING" }), getTransaction: () => ({ status: "SUCCESS", ledger: 1 }) });
  const r = await new StellarClient(testConfig, f, fast)
    .submitSigned(ghostDb(db, tx, kp.publicKey(), 1), { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(r.status, "succeeded");
  assert.equal(f.counts.sendTransaction, 1);
});

test("race re-entry is bounded and ends in provider_unavailable", async () => {
  const db = await testDb(); const kp = Keypair.random(); const tx = signed(kp);
  const f = rpcBy({ sendTransaction: () => ({ status: "PENDING" }), getTransaction: () => ({ status: "SUCCESS", ledger: 1 }) });
  await assert.rejects(new StellarClient(testConfig, f, fast)
    .submitSigned(ghostDb(db, tx, kp.publicKey(), 10), { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" }),
    (e: any) => e.code === "provider_unavailable");
});

test("pre-check getTransaction 503 does not re-send and leaves submitted", async () => {
  const db = await testDb(); const kp = Keypair.random(); const tx = signed(kp);
  const a = await stuckRow(db, kp, tx);
  const f = rpcBy({ sendTransaction: () => { throw new Error("must not send"); }, getTransaction: () => new Response("x", { status: 503 }) });
  const r = await new StellarClient(testConfig, f, { pollIntervalMs: 0, pollCapMs: 5 })
    .submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(r.id, a.id); assert.equal(r.status, "submitted"); assert.equal(f.counts.sendTransaction, undefined);
});

test("send ERROR then getTransaction 503 leaves row submitted, not failed", async () => {
  const db = await testDb(); const kp = Keypair.random(); const tx = signed(kp);
  const f = rpcBy({ sendTransaction: () => ({ status: "ERROR", errorResultXdr: failedResult("txBadSeq") }),
    getTransaction: () => new Response("x", { status: 503 }) });
  const r = await new StellarClient(testConfig, f, fast).submitSigned(db, { xdr: tx.toXDR(), address: kp.publicKey(), kind: "swap" });
  assert.equal(r.status, "submitted");
});

test("refresh updates a submitted row and leaves a final row alone", async () => {
  const db = await testDb(); const kp = Keypair.random(); const tx = signed(kp);
  const a = await stuckRow(db, kp, tx);
  const f = rpcBy({ getTransaction: () => ({ status: "SUCCESS", ledger: 20 }) });
  const c = new StellarClient(testConfig, f, fast);
  const r = await c.refresh(db, a.id);
  assert.equal(r.status, "succeeded"); assert.equal(r.ledger, 20);
  const f2 = fakeFetch({});
  const r2 = await new StellarClient(testConfig, f2, fast).refresh(db, a.id);
  assert.equal(r2.status, "succeeded"); assert.equal(f2.calls.length, 0);
});
