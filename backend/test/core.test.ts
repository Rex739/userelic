import { test } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { loadConfig } from "../src/config.ts";
import { parseAmount, toUnits, fromUnits, parseJsonExact } from "../src/amounts.ts";
import { AppError } from "../src/errors.ts";
import { fetchJson, assertAddress } from "../src/http.ts";
import { fakeFetch, testApp, testConfig } from "./helpers.ts";

test("loadConfig requires explicit NETWORK", () => {
  assert.throws(() => loadConfig({ DATABASE_URL: "postgres://x" }), /NETWORK/);
  assert.throws(() => loadConfig({ NETWORK: "public", DATABASE_URL: "postgres://x" }), /NETWORK/);
  assert.equal(loadConfig({ NETWORK: "testnet", DATABASE_URL: "postgres://x" }).horizonUrl, "https://horizon-testnet.stellar.org");
});
test("parseAmount accepts positive integers only", () => {
  assert.equal(parseAmount("10000000"), 10_000_000n);
  for (const bad of ["1.5", "-1", "1e3", "", "0", "01", "9".repeat(40), " 1"])
    assert.throws(() => parseAmount(bad), (e: AppError) => e.code === "invalid_amount");
});
test("toUnits/fromUnits round-trip", () => {
  assert.equal(toUnits("1", 7), 10_000_000n);
  assert.equal(toUnits("0.5", 18), 500_000_000_000_000_000n);
  assert.equal(fromUnits(12_345_678n, 7), "1.2345678");
  assert.throws(() => toUnits("0.00000001", 7), /precision/);
});
test("parseJsonExact keeps big integers", () => {
  const v = parseJsonExact('{"a":12345678901234567890,"b":5}') as any;
  assert.equal(v.a, "12345678901234567890"); assert.equal(v.b, 5);
});
test("fetchJson maps 5xx to provider_unavailable", async () => {
  const f = fakeFetch({ "GET https://p/x": () => new Response("no", { status: 503 }) });
  await assert.rejects(fetchJson(f, "soroswap", "https://p/x"), (e: AppError) =>
    e.status === 502 && e.code === "provider_unavailable" && (e.details as any).provider === "soroswap");
});
test("assertAddress rejects muxed and secret keys", () => {
  assert.throws(() => assertAddress("M" + "A".repeat(68)), (e: AppError) => e.code === "invalid_address");
  assert.throws(() => assertAddress(Keypair.random().secret()), (e: AppError) => e.code === "invalid_address");
});
test("GET /v1/health", async () => {
  const app = await testApp();
  const r = await app.inject("/v1/health");
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.json().providers, { soroswap: "missing_key", templar: "unsupported_network" }); // testnet
  const m = await testApp({ config: { ...testConfig, network: "mainnet" } });
  assert.deepEqual((await m.inject("/v1/health")).json().providers, { soroswap: "missing_key", templar: "missing_key" });
});
test("fakeFetch unmatched requests are recorded and not mapped to 502", async () => {
  const f = fakeFetch({ "GET https://p/ok": () => ({ ok: true }) });
  await fetchJson(f, "p", "https://p/ok");
  await assert.rejects(fetchJson(f, "p", "https://p/nope"), (e: Error) => e.name === "FakeFetchUnmatched");
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.unmatched, ["GET https://p/nope"]);
});
test("fetchJson honours caller signal and keeps cause", async () => {
  const ac = new AbortController();
  ac.abort();
  const f = fakeFetch({ "GET https://p/x": () => ({}) });
  await assert.rejects(fetchJson(f, "p", "https://p/x", { signal: ac.signal }), (e: AppError) =>
    e.code === "provider_unavailable");
});
