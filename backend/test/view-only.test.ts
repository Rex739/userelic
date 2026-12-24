import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { loadConfig } from "../src/config.ts";
import { users } from "../src/db/schema.ts";
import { AppError } from "../src/errors.ts";
import type { PrivyClient } from "../src/providers/privy.ts";
import { StellarClient } from "../src/stellar/client.ts";
import { fakeFetch, testApp, testConfig, testDb } from "./helpers.ts";

const address = Keypair.random().publicKey();
const db = await testDb();
// Any wallet creation would throw: the fake can only check the login token.
const privy = {
  authenticate: async (header?: string) => {
    if (header !== "Bearer ok") throw new AppError(401, "unauthorized", "bad token");
    return "did:privy:alice";
  },
} as unknown as PrivyClient;
const app = await testApp({ db, config: { ...testConfig, viewOnlyAddress: address }, clients: { privy } });
const headers = { authorization: "Bearer ok" };

test("view only: every signed-in user sees the configured account, and nothing is created", async () => {
  for (const method of ["GET", "POST"] as const) {
    const url = method === "GET" ? "/v1/me" : "/v1/me/wallet";
    const r = await app.inject({ method, url, headers });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().wallet.address, address);
    assert.equal(r.json().wallet.status, "view_only");
    assert.equal(r.json().setupFee.status, "none");
    assert.equal((await app.inject({ method, url })).statusCode, 401);
  }
  assert.equal((await db.select().from(users)).length, 0);
});

test("view only: every other POST route is refused except quotes and comparisons", async () => {
  const paths = Object.entries((await app.inject({ url: "/v1/openapi.json" })).json().paths as Record<string, object>)
    .filter(([, methods]) => "post" in methods).map(([path]) => path.replace("{id}", "x"));
  const reads = ["/v1/me/wallet", "/v1/swap/quote", "/v1/liquidity/compare"];
  assert.ok(reads.every((path) => paths.includes(path)));
  assert.ok(paths.includes("/v1/swap/submit") && paths.includes("/v1/me/wallet/withdraw"));
  for (const url of paths) {
    const r = await app.inject({ method: "POST", url, headers, payload: {} });
    if (reads.includes(url)) assert.notEqual(r.statusCode, 403, url);
    else assert.deepEqual([r.statusCode, r.json().error.code], [403, "view_only"], url);
  }
});

test("view only: activity is the account's own history on Stellar, a page at a time", async () => {
  const other = Keypair.random().publicKey();
  const op = (n: number, fields: object) => ({
    id: `${n}`, paging_token: `${n}`, transaction_hash: `h${n}`, transaction_successful: true, created_at: "2026-12-24T10:00:00Z", ...fields,
  });
  const url = `GET ${testConfig.horizonUrl}/accounts/${address}/payments?order=desc`;
  const f = fakeFetch({
    [`${url}&limit=4`]: () => ({ _embedded: { records: [
      op(9, { type: "payment", from: other, to: address, asset_type: "credit_alphanum12", asset_code: "yUSDC", amount: "0.2823954" }),
      op(8, { type: "invoke_host_function" }),
      op(7, { type: "path_payment_strict_send", from: address, to: address, asset_code: "PYUSD", amount: "100.0000110", source_asset_code: "USDC", source_amount: "100.0000000" }),
      op(6, { type: "path_payment_strict_send", from: address, to: other, asset_code: "EURC", amount: "9.0000000", source_asset_code: "USDC", source_amount: "10.0000000" }),
    ] } }),
    [`${url}&limit=4&cursor=6`]: () => ({ _embedded: { records: [
      op(5, { type: "create_account", funder: other, account: address, starting_balance: "2.5000000" }),
    ] } }),
  });
  const a = await testApp({ db, config: { ...testConfig, viewOnlyAddress: address }, clients: { stellar: new StellarClient(testConfig, f) } });
  const get = (q: string) => a.inject({ url: `/v1/transactions/${address}?limit=4${q}` });
  const first = (await get("")).json();
  assert.deepEqual(first.items.map((i: any) => [i.kind, i.hash, i.transfer]), [
    ["received", "h9", { code: "yUSDC", amount: "2823954", decimals: 7 }],
    ["converted", "h7", { code: "PYUSD", amount: "1000000110", decimals: 7 }],
    ["sent", "h6", { code: "USDC", amount: "100000000", decimals: 7 }],
  ]);
  assert.equal(first.nextCursor, "6");
  const last = (await get("&cursor=6")).json();
  assert.deepEqual(last.items.map((i: any) => [i.kind, i.transfer.code, i.transfer.amount]), [["received", "XLM", "25000000"]]);
  assert.equal(last.nextCursor, null);
  assert.equal((await get("&cursor=x%26limit")).statusCode, 400);
  await a.close();
});

test("VIEW_ONLY_ADDRESS must be a Stellar account", () => {
  const env = { NETWORK: "mainnet", DATABASE_URL: "postgres://x" };
  assert.equal(loadConfig(env).viewOnlyAddress, undefined);
  assert.equal(loadConfig({ ...env, VIEW_ONLY_ADDRESS: address }).viewOnlyAddress, address);
  assert.throws(() => loadConfig({ ...env, VIEW_ONLY_ADDRESS: "nope" }), /VIEW_ONLY_ADDRESS/);
});
