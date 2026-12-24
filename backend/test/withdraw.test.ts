import { test } from "node:test";
import assert from "node:assert/strict";
import { Asset, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { transactions } from "../src/db/schema.ts";
import { AppError } from "../src/errors.ts";
import { syncRegistry } from "../src/registry/service.ts";
import { TESTNET_USDC_ISSUER } from "../src/registry/seed.ts";
import { classicTx } from "../src/stellar/classic.ts";
import { sacAddress } from "../src/stellar/assets.ts";
import { StellarClient } from "../src/stellar/client.ts";
import { buildWithdrawal, submitWithdrawal } from "../src/wallet/withdraw.ts";
import { fakeFetch, testConfig, testDb } from "./helpers.ts";

const usdcTestnetContract = sacAddress("USDC", TESTNET_USDC_ISSUER, "testnet");
const config = { ...testConfig, usdcTestnetContract };
const assetId = `stellar:${usdcTestnetContract}`;
const db = await testDb();
await syncRegistry(db, "testnet", { usdcTestnetContract, evidence: [] });

const user = Keypair.random();
const [ready, noLine, exchange, missing] = Array.from({ length: 4 }, () => Keypair.random().publicKey()) as [string, string, string, string];
const line = { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: TESTNET_USDC_ISSUER, balance: "5.0000000", is_authorized: true };
const account = (balances: object[], data = {}) => () => ({ sequence: "9", subentry_count: 1, balances, data });
const at = (a: string) => `GET ${config.horizonUrl}/accounts/${a}`;
const stellar = new StellarClient(config, fakeFetch({
  [at(user.publicKey())]: account([line]),
  [at(ready)]: account([line]),
  [at(noLine)]: account([]),
  [at(exchange)]: account([line], { "config.memo_required": "MQ==" }),
  [at(missing)]: () => new Response("{}", { status: 404 }),
  "POST https://soroban-testnet.stellar.org/": () => ({ result: { status: "SUCCESS", ledger: 1 } }),
}), { pollIntervalMs: 0 });
const build = (over: object = {}) =>
  buildWithdrawal(db, config, stellar, user.publicKey(), { assetId, amount: "12500000", destination: ready, ...over });
const code = (c: string) => (e: unknown) => e instanceof AppError && e.code === c;

test("a withdrawal is one payment with the memo, and is recorded when submitted", async () => {
  const req = await build({ memo: { type: "id", value: "42" } });
  const tx: any = TransactionBuilder.fromXDR(req.xdr, Networks.TESTNET);
  assert.equal(tx.source, user.publicKey());
  assert.deepEqual(tx.operations.map((o: any) => [o.type, o.destination, o.amount, o.asset.code]), [["payment", ready, "1.2500000", "USDC"]]);
  assert.deepEqual([tx.memo.type, String(tx.memo.value)], ["id", "42"]);
  tx.sign(user);
  assert.equal((await submitWithdrawal(db, config, stellar, user.publicKey(), tx.toXDR())).status, "succeeded");
  assert.deepEqual((await db.select().from(transactions)).map((t) => [t.kind, t.address]), [["withdrawal", user.publicKey()]]);
});

test("withdrawals the network or an exchange would lose or refuse are stopped with a reason", async () => {
  const cases: [object, string][] = [
    [{ destination: "nope" }, "invalid_address"],
    [{ destination: user.publicKey() }, "invalid_destination"],
    [{ destination: missing }, "destination_not_found"],
    [{ destination: noLine }, "destination_cannot_receive"],
    [{ destination: exchange }, "memo_required"],
    [{ amount: "50000001" }, "insufficient_balance"],
    [{ amount: "0" }, "invalid_amount"],
    [{ memo: { type: "text", value: "x".repeat(29) } }, "invalid_memo"],
    [{ memo: { type: "id", value: "12a" } }, "invalid_memo"],
    [{ assetId: "stellar:unknown" }, "unknown_asset"],
  ];
  for (const [over, expected] of cases) await assert.rejects(build(over), code(expected), expected);
  assert.ok(await build({ destination: exchange, memo: { type: "text", value: "acct-7" } }));
});

test("only a single payment can be submitted as a withdrawal", async () => {
  const trust = classicTx(user.publicKey(), "9", Networks.TESTNET, [Operation.changeTrust({ asset: new Asset("USDC", TESTNET_USDC_ISSUER) })]);
  trust.sign(user);
  await assert.rejects(submitWithdrawal(db, config, stellar, user.publicKey(), trust.toXDR()), code("unexpected_transaction"));
  await assert.rejects(submitWithdrawal(db, config, stellar, user.publicKey(), "junk"), code("invalid_xdr"));
});
