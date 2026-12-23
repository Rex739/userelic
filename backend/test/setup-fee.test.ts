import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Account, Asset, Contract, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { loadConfig } from "../src/config.ts";
import type { Config } from "../src/config.ts";
import { transactions, users } from "../src/db/schema.ts";
import { setupFeeView } from "../src/funding/setup-fee.ts";
import { SoroswapClient } from "../src/providers/soroswap.ts";
import { StellarClient } from "../src/stellar/client.ts";
import { fakeFetch, testApp, testConfig, testDb } from "./helpers.ts";

const USDC = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const ETHERFUSE = "GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC";
const USTRY = `stellar:${new Asset("USTRY", ETHERFUSE).contractId(Networks.PUBLIC)}`;
const quoteFx = JSON.parse(readFileSync(new URL("./fixtures/soroswap/quote-buy-1usdc.json", import.meta.url), "utf8"));
const treasury = Keypair.random().publicKey();
const db = await testDb();
const line = (code: string, issuer: string, balance: string) =>
  ({ asset_type: code.length > 4 ? "credit_alphanum12" : "credit_alphanum4", asset_code: code, asset_issuer: issuer, balance, is_authorized: true });

/** A platform-funded user holding `usdc`, buying $1 of USTRY. */
async function world(o: { usdc?: string; ustryLine?: boolean; funded?: string | null; treasuryLine?: boolean; config?: Partial<Config> } = {}) {
  await db.delete(transactions);
  const kp = Keypair.random();
  const address = kp.publicKey();
  const config: Config = { ...testConfig, network: "mainnet", soroswapApiKey: "sk", setupFeeAddress: treasury, ...o.config };
  if (o.funded !== null)
    await db.insert(users).values({ privyUserId: address, walletId: address, address, fundedAt: new Date(), fundingHash: "h", fundingStroops: o.funded ?? "25000000" });
  const st = { chain: "SUCCESS", ustry: o.ustryLine ?? false };
  const swap = () => new TransactionBuilder(new Account(address, "100"), { fee: "100", networkPassphrase: Networks.PUBLIC })
    .addOperation(new Contract(USTRY.slice(8)).call("swap")).setTimeout(300).build();
  const f = fakeFetch({
    "POST https://api.soroswap.finance/quote": () => quoteFx,
    "POST https://api.soroswap.finance/quote/build": () => ({ xdr: swap().toXDR() }),
    [`GET ${config.horizonUrl}/accounts/${address}`]: () => ({ sequence: "100", subentry_count: 1,
      balances: [line("USDC", USDC, o.usdc ?? "5.0000000"), ...(st.ustry ? [line("USTRY", ETHERFUSE, "0.0000000")] : []), { asset_type: "native", balance: "2.0" }] }),
    [`GET ${config.horizonUrl}/accounts/${treasury}`]: () => ({ sequence: "1", balances: o.treasuryLine === false ? [] : [line("USDC", USDC, "0.0000000")] }),
    [`GET ${config.horizonUrl}/accounts/${ETHERFUSE}`]: () => ({ flags: {} }),
    "POST https://soroban-testnet.stellar.org/": () => ({ result: { status: st.chain, ledger: 1 } }),
  });
  const app = await testApp({ db, config, fetch: f, clients: { stellar: new StellarClient(config, f, { pollIntervalMs: 0, pollCapMs: 0 }), soroswap: new SoroswapClient(config, f) } });
  const post = async (url: string, payload: object) => (await app.inject({ method: "POST", url, payload })).json();
  const build = async () => {
    const q = await post("/v1/swap/quote", { assetId: USTRY, side: "buy", amount: "10000000" });
    return { quoteId: q.quoteId, ...(await post("/v1/swap/build", { quoteId: q.quoteId, address })) };
  };
  const submit = (quoteId: string, xdr: string) => {
    const tx = TransactionBuilder.fromXDR(xdr, Networks.PUBLIC);
    tx.sign(kp);
    return post("/v1/swap/submit", { quoteId, address, signedXdr: tx.toXDR() });
  };
  const view = async () => setupFeeView(db, config, (await db.select().from(users)).find((u) => u.address === address)!);
  return { app, st, kp, address, build, submit, view };
}

test("the first buy charges the fee once, in the same signature as the trustline, then never again", async () => {
  const w = await world();
  assert.deepEqual(await w.view(), { amount: "3000000", decimals: 7, status: "due" });
  const first = await w.build();
  assert.deepEqual(first.steps, ["change_trust", "setup_fee"]);
  assert.deepEqual(first.setupFee, { amount: "3000000", decimals: 7 });
  assert.match(first.signing[0].description, /One-off wallet setup fee: 0.3 USDC/);
  const tx: any = TransactionBuilder.fromXDR(first.signing[0].xdr, Networks.PUBLIC);
  assert.deepEqual(tx.operations.map((o: any) => o.type), ["changeTrust", "payment"]);
  assert.deepEqual([tx.operations[1].destination, tx.operations[1].amount, tx.operations[1].asset.issuer], [treasury, "0.3000000", USDC]);
  assert.equal((await w.submit(first.quoteId, first.signing[0].xdr)).transaction.status, "succeeded");
  w.st.ustry = true;
  assert.deepEqual((await w.build()).steps, ["swap"]);
  assert.equal((await w.view()).status, "paid");
  await w.app.close();
});

test("a fee still being confirmed is not asked for again; one that failed is", async () => {
  const w = await world({ ustryLine: true });
  const b = await w.build();
  assert.deepEqual(b.steps, ["setup_fee"]);
  w.st.chain = "NOT_FOUND";
  assert.equal((await w.submit(b.quoteId, b.signing[0].xdr)).transaction.status, "submitted");
  assert.equal((await w.build()).error.code, "setup_fee_pending");
  w.st.chain = "FAILED";
  assert.deepEqual((await w.build()).steps, ["setup_fee"]);
  await w.app.close();
});

test("a user who cannot afford purchase plus fee is told so and not charged", async () => {
  const w = await world({ usdc: "1.2000000" });
  const b = await w.build();
  assert.equal(b.error.code, "insufficient_balance");
  assert.deepEqual(b.error.details, { balance: "12000000", required: "13000000", setupFee: "3000000", decimals: 7 });
  await w.app.close();
});

test("no fee for outside wallets, wallets we did not pay for, no fee address, or one that cannot take USDC", async () => {
  for (const o of [{ funded: null }, { funded: "0" }, { config: { setupFeeAddress: undefined } }, { treasuryLine: false }]) {
    const w = await world({ ...o, ustryLine: true });
    assert.deepEqual((await w.build()).steps, ["swap"], JSON.stringify(o));
    await w.app.close();
  }
});

test("a smaller payment than the fee does not count as paying it", async () => {
  const w = await world({ ustryLine: true });
  const b = await w.build();
  const cheap = new TransactionBuilder(new Account(w.address, "100"), { fee: "100", networkPassphrase: Networks.PUBLIC })
    .addOperation(Operation.payment({ destination: treasury, asset: new Asset("USDC", USDC), amount: "0.0000001" })).setTimeout(60).build();
  await w.submit(b.quoteId, cheap.toXDR());
  assert.deepEqual((await w.build()).steps, ["setup_fee"]);
  await w.app.close();
});

test("fee settings are validated", () => {
  const env = { NETWORK: "testnet", DATABASE_URL: "postgres://x" };
  assert.equal(loadConfig(env).setupFeeUnits, 3_000_000n);
  assert.equal(loadConfig(env).setupFeeAddress, undefined);
  assert.throws(() => loadConfig({ ...env, SETUP_FEE_ADDRESS: "nope" }), /SETUP_FEE_ADDRESS/);
  assert.throws(() => loadConfig({ ...env, SETUP_FEE_USDC: "9" }), /SETUP_FEE_USDC/);
});
