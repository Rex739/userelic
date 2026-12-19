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
const HZ = testConfig.horizonUrl, RPC = testConfig.rpcUrl;
const upRoutes = (extra: Record<string, () => Response | object> = {}) => ({
  [`GET ${HZ}/`]: () => ({}), [`POST ${RPC}/`]: () => ({ jsonrpc: "2.0", id: 1, result: { status: "healthy" } }), ...extra,
});
test("GET /v1/health reports per-provider configuration and reachability", async () => {
  const ff = fakeFetch(upRoutes());
  const app = await testApp({ fetch: ff });
  const r = await app.inject("/v1/health");
  assert.equal(r.statusCode, 200);
  const b = r.json();
  assert.equal(b.ok, true);
  assert.equal(b.network, "testnet");
  assert.equal(b.providers.horizon.configured, true);
  assert.equal(b.providers.horizon.reachable, true);
  assert.ok(Date.parse(b.providers.horizon.checkedAt));
  assert.equal(b.providers.sorobanRpc.reachable, true);
  // not configured: no key / testnet; never probed
  assert.deepEqual(b.providers.soroswap, { configured: false, reachable: null });
  assert.deepEqual(b.providers.templar, { configured: false, reachable: null });
  assert.deepEqual(b.providers.nearRpc, { configured: false, reachable: null });
  assert.equal(ff.calls.length, 2);
});
test("GET /v1/health stays 200 and reports a provider that is down", async () => {
  const cfg = { ...testConfig, soroswapApiKey: "k" };
  const ff = fakeFetch(upRoutes({
    [`GET ${HZ}/`]: () => new Response("no", { status: 503 }),
    "GET https://api.soroswap.finance/": () => { throw new TypeError("fetch failed"); },
  }));
  const r = await (await testApp({ config: cfg, fetch: ff })).inject("/v1/health");
  assert.equal(r.statusCode, 200);
  const p = r.json().providers;
  assert.deepEqual([p.horizon.configured, p.horizon.reachable, p.horizon.error], [true, false, "http_503"]);
  assert.deepEqual([p.soroswap.configured, p.soroswap.reachable, p.soroswap.error], [true, false, "unreachable"]);
  assert.equal(p.sorobanRpc.reachable, true);
});
test("GET /v1/health: a probe is cut off after 2 s (timeout), and mainnet+key probes Templar and NEAR", async () => {
  const cfg = { ...testConfig, network: "mainnet" as const, templarApiKey: "t", soroswapApiKey: "s" };
  // Listen on the caller's own signal: one derived by `new Request(...)` dies when that Request is garbage-collected,
  // and the abort would then never arrive.
  const hang = (signal: AbortSignal) => new Promise<Response>((_res, rej) => signal.addEventListener("abort", () => rej(Object.assign(new Error("t"), { name: "TimeoutError" }))));
  const base = fakeFetch({
    [`GET ${cfg.horizonUrl}/`]: () => ({}), [`POST ${cfg.rpcUrl}/`]: () => ({}),
    "GET https://api.soroswap.finance/": () => ({}), "GET https://api.templarfi.org/v1": () => ({}),
    "POST https://rpc.mainnet.near.org/": () => ({}),
  });
  const ff = ((i: any, init: any) => String(i).startsWith("https://rpc.mainnet.near.org")
    ? hang(init.signal) : base(i, init)) as typeof fetch;
  const app = await testApp({ config: cfg, fetch: ff });
  const t0 = Date.now();
  const p = (await app.inject("/v1/health")).json().providers;
  assert.ok(Date.now() - t0 < 4000);
  assert.deepEqual([p.templar.reachable, p.nearRpc.reachable, p.nearRpc.error], [true, false, "timeout"]);
});
test("GET /v1/health caches the probe results for 30 s", async () => {
  const ff = fakeFetch(upRoutes());
  const app = await testApp({ fetch: ff });
  const a = (await app.inject("/v1/health")).json();
  const n = ff.calls.length;
  const b = (await app.inject("/v1/health")).json();
  assert.equal(ff.calls.length, n);
  assert.deepEqual(a, b);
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
