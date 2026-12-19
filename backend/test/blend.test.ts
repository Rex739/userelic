import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Address, Networks, TransactionBuilder, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { BlendDiscovery } from "../src/providers/blend.ts";
import { StellarClient } from "../src/stellar/client.ts";
import { TemplarClient } from "../src/providers/templar.ts";
import { syncRegistry } from "../src/registry/service.ts";
import { fakeFetch, testApp, testConfig, testDb } from "./helpers.ts";
import { loadConfig } from "../src/config.ts";
import type { Config } from "../src/config.ts";

const pool = JSON.parse(readFileSync(new URL("./fixtures/blend/pool.json", import.meta.url), "utf8"));
const cfg: Config = { ...testConfig, network: "mainnet", blendPools: [pool.pool] };
const RPC = "https://soroban-testnet.stellar.org/";
const JAAA = "CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL";
const USDC = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";

type R = { asset: string; decimals: number; c_factor: number; l_factor: number; enabled: boolean };
const sym = (k: string) => xdr.ScVal.scvSymbol(k);
const entry = (k: string, v: xdr.ScVal) => new xdr.ScMapEntry({ key: sym(k), val: v });
const u32 = (n: number) => nativeToScVal(n, { type: "u32" });
const reserveVal = (r: R) => xdr.ScVal.scvMap([
  entry("asset", Address.fromString(r.asset).toScVal()),
  entry("config", xdr.ScVal.scvMap([
    entry("c_factor", u32(r.c_factor)), entry("decimals", u32(r.decimals)), entry("enabled", xdr.ScVal.scvBool(r.enabled)),
    entry("index", u32(0)), entry("l_factor", u32(r.l_factor)), entry("supply_cap", nativeToScVal(0n, { type: "i128" })),
  ])),
]);

/** Fake Soroban RPC (async so it can read the request body): decodes the simulated call and answers from the fixture. */
function rpcFetch(reserves: R[], calls: string[] = [], fail = false, status = 1): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (fail) return new Response("boom", { status: 500 });
    const body = await req.json() as any;
    const tx: any = TransactionBuilder.fromXDR(body.params.transaction, Networks.PUBLIC);
    const ic = tx.operations[0].func.invokeContract;
    const method = String(ic.functionName);
    calls.push(`${Address.fromScAddress(ic.contractAddress).toString()}:${method}`);
    const out = method === "get_reserve_list"
      ? xdr.ScVal.scvVec(reserves.map((r) => Address.fromString(r.asset).toScVal()))
      : method === "get_config" ? xdr.ScVal.scvMap([entry("status", u32(status))])
      : reserveVal(reserves.find((r) => r.asset === Address.fromScVal(ic.args[0]).toString())!);
    return Response.json({ jsonrpc: "2.0", id: 1, result: { results: [{ xdr: out.toXDR("base64") }] } });
  }) as typeof fetch;
}
const reserves = (): R[] => structuredClone(pool.reserves);
const discovery = async (f: typeof fetch) => {
  const db = await testDb();
  await syncRegistry(db, "mainnet", { evidence: [] });
  return new BlendDiscovery(cfg, new StellarClient(cfg, f), db);
};

test("pool with only USDC and XLM reserves yields no markets", async () => {
  const d = await discovery(rpcFetch(reserves().slice(0, 2)));
  assert.deepEqual(await d.markets([pool.pool]), []);
});

test("an RWA reserve with c_factor 0.5 and borrowable USDC yields one unverified entry with exact ratios", async () => {
  const calls: string[] = [];
  const d = await discovery(rpcFetch(reserves().map((r) => r.asset === JAAA ? { ...r, l_factor: 7500000 } : r), calls));
  assert.deepEqual(await d.markets([pool.pool]), [{
    provider: "blend", marketId: pool.pool, collateralAssetId: `stellar:${JAAA}`, borrowAssetId: `stellar:${USDC}`,
    collateralFactor: "0.5", liabilityFactor: "0.95",
    maintenanceRatio: null, liquidationRatio: null, borrowAprPct: null, availableLiquidity: null, minBorrow: null, oracle: null,
    state: "unverified",
  }]);
  assert.equal(calls[0], `${pool.pool}:get_reserve_list`);
  assert.ok(calls.every((c) => c.startsWith(pool.pool + ":")));
});

test("a pool that rejects borrows is listed as disabled with the reason", async () => {
  for (const [status, reason] of [[0, undefined], [1, undefined], [2, "pool_on_ice"], [3, "pool_on_ice"], [4, "pool_frozen"], [5, "pool_frozen"], [6, "pool_in_setup"]] as const) {
    const [m] = await (await discovery(rpcFetch(withJaaa(), [], false, status))).markets([pool.pool]);
    assert.equal(m!.state, reason ? "disabled" : "unverified", `status ${status}`);
    assert.equal(m!.unavailableReason, reason);
  }
});

test("no entry when the RWA has c_factor 0, is disabled, or USDC is not borrowable", async () => {
  const base = reserves();
  const set = (asset: string, patch: Partial<R>) => base.map((r) => (r.asset === asset ? { ...r, ...patch } : r));
  const rwa = (over: Partial<R>) => set(JAAA, { l_factor: 1, ...over });
  for (const rs of [rwa({ c_factor: 0 }), rwa({ enabled: false }), set(USDC, { l_factor: 0 }), set(USDC, { enabled: false }), base.filter((r) => r.asset !== USDC)])
    assert.deepEqual(await (await discovery(rpcFetch(rs))).markets([pool.pool]), []);
});

test("empty pool list makes no RPC calls", async () => {
  const calls: string[] = [];
  assert.deepEqual(await (await discovery(rpcFetch(reserves(), calls))).markets([]), []);
  assert.deepEqual(calls, []);
});

test("RPC failure rejects as provider_unavailable", async () => {
  const d = await discovery(rpcFetch([], [], true));
  await assert.rejects(d.markets([pool.pool]), { code: "provider_unavailable" });
});

const tmarkets = JSON.parse(readFileSync(new URL("./fixtures/templar/markets.json", import.meta.url), "utf8"));
const route = async (f: typeof fetch, o: { templar: boolean; pools?: string[] }) => {
  const config: Config = { ...cfg, blendPools: o.pools ?? [pool.pool], ...(o.templar ? { templarApiKey: "tk" } : {}) };
  const tf = fakeFetch({ "GET https://api.templarfi.org/v1/markets": () => tmarkets });
  const db = await testDb();
  const blend = new BlendDiscovery(config, new StellarClient(config, f), db);
  return testApp({ config, db, fetch: tf,  clients: { ...(o.templar ? { templar: new TemplarClient(config, tf) } : {}), blend } });
};
const withJaaa = () => reserves().map((r) => r.asset === JAAA ? { ...r, l_factor: 7500000 } : r);
const get = async (app: Awaited<ReturnType<typeof route>>) => app.inject({ method: "GET", url: "/v1/lending/markets" });

test("GET /v1/lending/markets lists templar and blend entries together", async () => {
  const res = await get(await route(rpcFetch(withJaaa()), { templar: true }));
  assert.equal(res.statusCode, 200);
  const providers = res.json().markets.map((m: any) => m.provider);
  assert.equal(providers.filter((p: string) => p === "blend").length, 1);
  assert.ok(providers.includes("templar"));
});

test("a Blend RPC failure is skipped and Templar markets still return", async () => {
  const res = await get(await route(rpcFetch([], [], true), { templar: true }));
  assert.equal(res.statusCode, 200);
  const providers = res.json().markets.map((m: any) => m.provider);
  assert.ok(providers.length > 0 && providers.every((p: string) => p === "templar"));
});

test("without a templar key, Blend entries alone still return", async () => {
  const res = await get(await route(rpcFetch(withJaaa()), { templar: false }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json().markets.map((m: any) => m.provider), ["blend"]);
});

test("503 provider_not_configured only when neither templar nor blend is configured", async () => {
  const res = await get(await route(rpcFetch([]), { templar: false, pools: [] }));
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().error.code, "provider_not_configured");
});

test("loadConfig parses BLEND_POOLS and rejects non-contract ids", () => {
  const env = { NETWORK: "mainnet", DATABASE_URL: "postgres://x" };
  assert.deepEqual(loadConfig(env).blendPools, []);
  assert.deepEqual(loadConfig({ ...env, BLEND_POOLS: "" }).blendPools, []);
  assert.deepEqual(loadConfig({ ...env, BLEND_POOLS: ` ${pool.pool} , ${USDC} ` }).blendPools, [pool.pool, USDC]);
  assert.deepEqual(loadConfig({ ...env, BLEND_POOLS: `${pool.pool},${USDC},${pool.pool}` }).blendPools, [pool.pool, USDC]); // de-duplicated
  assert.throws(() => loadConfig({ ...env, BLEND_POOLS: "GABC" }), /BLEND_POOLS/);
});
