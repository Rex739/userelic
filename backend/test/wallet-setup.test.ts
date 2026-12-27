import { test } from "node:test";
import assert from "node:assert/strict";
import { Account, Asset, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { eq } from "drizzle-orm";
import { transactions, users } from "../src/db/schema.ts";
import { TESTNET_USDC_ISSUER } from "../src/registry/seed.ts";
import { syncRegistry } from "../src/registry/service.ts";
import { sacAddress } from "../src/stellar/assets.ts";
import { StellarClient } from "../src/stellar/client.ts";
import { buildWalletSetup, recognizeDeposit, submitWalletSetup } from "../src/wallet/setup.ts";
import { fakeFetch, testConfig, testDb } from "./helpers.ts";

const config = { ...testConfig, usdcTestnetContract: sacAddress("USDC", TESTNET_USDC_ISSUER, "testnet") };
const USDC = new Asset("USDC", TESTNET_USDC_ISSUER);
const HOP = new Asset("AQUA", TESTNET_USDC_ISSUER);
const LINE = { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: TESTNET_USDC_ISSUER, balance: "0.0000000", is_authorized: true };
const db = await testDb();
await syncRegistry(db, "testnet", { usdcTestnetContract: config.usdcTestnetContract, evidence: [] });

type Rate = (xlm: number) => number | undefined;
/** A user whose account holds `xlm` (undefined = not opened), on a market that pays `rate(xlm)` USDC per XLM. */
async function wallet(o: { xlm?: string; usdc?: boolean; assets?: number; rate?: Rate; funding?: Partial<typeof users.$inferInsert> } = {}) {
  const key = Keypair.random();
  const address = key.publicKey();
  const [user] = await db.insert(users).values({ privyUserId: address, walletId: address, address, ...o.funding }).returning();
  const extra = Array.from({ length: o.assets ?? 0 }, (_, i) => ({ ...LINE, asset_code: `A${i}` }));
  const f = fakeFetch({
    [`GET ${config.horizonUrl}/accounts/${address}`]: () => o.xlm === undefined ? new Response("{}", { status: 404 }) : {
      sequence: "7", subentry_count: extra.length + (o.usdc ? 1 : 0),
      balances: [...extra, ...(o.usdc ? [LINE] : []), { asset_type: "native", balance: o.xlm }],
    },
    [`GET ${config.horizonUrl}/paths/strict-send`]: (req) => {
      const query = new URL(req.url).searchParams;
      assert.equal(query.get("source_asset_type"), "native");
      assert.equal(query.get("destination_assets"), `USDC:${TESTNET_USDC_ISSUER}`);
      const amount = Number(query.get("source_amount"));
      const rate = (o.rate ?? (() => 0.1))(amount);
      if (rate === undefined) return { _embedded: { records: [] } };
      const hop = { asset_type: "credit_alphanum4", asset_code: "AQUA", asset_issuer: TESTNET_USDC_ISSUER };
      return { _embedded: { records: [
        { destination_amount: (amount * rate * 0.9).toFixed(7), path: [] },
        { destination_amount: (amount * rate).toFixed(7), path: [hop] },
      ] } };
    },
    "POST https://soroban-testnet.stellar.org/": () => ({ result: { status: "SUCCESS", ledger: 1 } }),
  });
  const stellar = new StellarClient(config, f, { pollIntervalMs: 0 });
  return { key, address, user: user!, stellar, build: () => buildWalletSetup(db, config, stellar, user!) };
}
const operations = (xdr: string): any[] => (TransactionBuilder.fromXDR(xdr, Networks.TESTNET) as any).operations;

test("a first deposit: USDC is turned on and all but 5 XLM converted, by the best route, in one transaction", async () => {
  const w = await wallet({ xlm: "100.0000000" });
  const setup = await w.build();
  const { signing, ...amounts } = setup;
  assert.deepEqual(amounts, {
    usdcReady: false, xlmBalance: "1000000000", keep: "50000000", missing: "0", convert: "950000000", receive: "95000000", minReceive: "94050000",
  });
  assert.equal(signing.length, 1);
  const [trust, convert, ...rest] = operations(signing[0]!.xdr);
  assert.equal(rest.length, 0);
  assert.equal(trust.type, "changeTrust");
  assert.ok(trust.line.equals(USDC));
  assert.equal(convert.type, "pathPaymentStrictSend");
  assert.ok(convert.sendAsset.isNative() && convert.destAsset.equals(USDC));
  assert.deepEqual([convert.sendAmount, convert.destMin, convert.destination], ["95.0000000", "9.4050000", w.address]);
  assert.deepEqual(convert.path.map((a: Asset) => a.equals(HOP)), [true]);

  const tx = TransactionBuilder.fromXDR(signing[0]!.xdr, Networks.TESTNET);
  tx.sign(w.key);
  const done = await submitWalletSetup(db, config, w.stellar, w.address, tx.toXDR());
  assert.equal(done.status, "succeeded");
  assert.equal((await db.select().from(transactions).where(eq(transactions.id, done.id)))[0]!.kind, "xlm_conversion");
});

test("a deposit below 5 XLM says how much is missing; exactly 5 XLM only turns on USDC", async () => {
  const small = await (await wallet({ xlm: "1.5000000" })).build();
  assert.deepEqual([small.missing, small.convert, small.keep, small.signing.length], ["35000000", "0", "15000000", 0]);
  const exact = await (await wallet({ xlm: "5.0000000" })).build();
  assert.deepEqual([exact.missing, exact.convert, exact.receive], ["0", "0", null]);
  assert.deepEqual(operations(exact.signing[0]!.xdr).map((o) => o.type), ["changeTrust"]);
});

test("a wallet the platform opened with less than 5 XLM can still turn on USDC", async () => {
  const setup = await (await wallet({ xlm: "2.5000000", funding: { fundedAt: new Date(), fundingHash: "h", fundingStroops: "25000000" } })).build();
  assert.equal(setup.missing, "0");
  assert.deepEqual(operations(setup.signing[0]!.xdr).map((o) => o.type), ["changeTrust"]);
});

test("later deposits: only the conversion, more XLM kept for many assets, nothing to do for small change", async () => {
  const later = await (await wallet({ xlm: "25.0000000", usdc: true })).build();
  assert.deepEqual([later.usdcReady, later.convert], [true, "200000000"]);
  assert.deepEqual(operations(later.signing[0]!.xdr).map((o) => o.type), ["pathPaymentStrictSend"]);
  // 11 assets lock 6.5 XLM, and 2 more stay free for fees
  const many = await (await wallet({ xlm: "25.0000000", usdc: true, assets: 10 })).build();
  assert.deepEqual([many.keep, many.convert], ["85000000", "165000000"]);
  const change = await (await wallet({ xlm: "5.9000000", usdc: true })).build();
  assert.deepEqual([change.convert, change.missing, change.signing], ["0", "0", []]);
});

test("no route, or an amount too large for the market: no conversion, but USDC can be turned on", async () => {
  for (const rate of [() => undefined, (xlm: number) => (xlm > 10 ? 0.096 : 0.1)] as Rate[]) {
    const setup = await (await wallet({ xlm: "100.0000000", rate })).build();
    assert.deepEqual([setup.convert, setup.receive, setup.minReceive, setup.keep], ["950000000", null, null, "1000000000"]);
    assert.deepEqual(operations(setup.signing[0]!.xdr).map((o) => o.type), ["changeTrust"]);
  }
  const ready = await (await wallet({ xlm: "100.0000000", usdc: true, rate: () => undefined })).build();
  assert.deepEqual(ready.signing, []);
});

test("before the first deposit setup is refused", async () => {
  await assert.rejects((await wallet()).build(), { code: "wallet_not_active", status: 409 });
});

test("only the setup itself can be submitted", async () => {
  const w = await wallet({ xlm: "100.0000000" });
  const other = Keypair.random().publicKey();
  const convert = (o: object = {}) => Operation.pathPaymentStrictSend({
    sendAsset: Asset.native(), sendAmount: "1", destination: w.address, destAsset: USDC, destMin: "0.1", path: [], ...o });
  const bad = [
    [convert({ destination: other })], [convert({ destAsset: HOP })], [convert({ sendAsset: USDC })], [convert({ source: other })],
    [convert(), convert()], [Operation.changeTrust({ asset: HOP }), convert()],
    [Operation.payment({ destination: other, asset: Asset.native(), amount: "1" })],
  ];
  for (const ops of bad) {
    const b = new TransactionBuilder(new Account(w.address, "7"), { fee: "100", networkPassphrase: Networks.TESTNET });
    for (const op of ops) b.addOperation(op);
    const tx = b.setTimeout(60).build();
    tx.sign(w.key);
    await assert.rejects(submitWalletSetup(db, config, w.stellar, w.address, tx.toXDR()), { code: "unexpected_transaction" });
  }
  await assert.rejects(submitWalletSetup(db, config, w.stellar, w.address, "junk"), { code: "invalid_xdr" });
});

test("a self-funded account is noticed once, owes nothing, and never races the platform's own funding", async () => {
  const now = new Date();
  const opened = await wallet({ xlm: "20.0000000" });
  const seen = await recognizeDeposit(db, opened.stellar, opened.user, now);
  assert.deepEqual([seen.fundedAt, seen.fundingStroops], [now, "0"]);
  const waiting = await wallet();
  assert.equal((await recognizeDeposit(db, waiting.stellar, waiting.user, now)).fundedAt, null);
  const sending = await wallet({ xlm: "2.5000000", funding: { fundingHash: "h", fundingStroops: "25000000" } });
  assert.equal((await recognizeDeposit(db, sending.stellar, sending.user, now)).fundedAt, null);
  // Horizon being down must not block a login
  const down = new StellarClient(config, fakeFetch({ [`GET ${config.horizonUrl}/accounts/${waiting.address}`]: () => new Response("", { status: 500 }) }));
  assert.equal((await recognizeDeposit(db, down, waiting.user, now)).fundedAt, null);
});
