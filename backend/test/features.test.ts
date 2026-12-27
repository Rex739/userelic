import test from "node:test";
import assert from "node:assert/strict";
import { Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { createClients } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import type { Config } from "../src/config.ts";
import { AppError } from "../src/errors.ts";
import { SEED_ASSETS } from "../src/registry/seed.ts";
import { syncRegistry } from "../src/registry/service.ts";
import { verifyRegistry } from "../src/registry/verify.ts";
import { SwapService } from "../src/swap/service.ts";
import { quotes } from "../src/db/schema.ts";
import { costBps, depth } from "../scripts/depth.ts";
import { driveFlow, flowHashes, parseLendingArgs, repayAmount } from "../scripts/lending.ts";
import type { FlowIo } from "../scripts/lending.ts";
import { ApiError } from "../scripts/lib.ts";
import { fakeFetch, testApp, testConfig, testDb } from "./helpers.ts";

const mainnet: Config = { ...testConfig, network: "mainnet" };
const USDC = "stellar:CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const JAAA = "stellar:CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL";
const ADDR = Keypair.random().publicKey();
const NOW = new Date("2026-12-18T12:00:00Z");

// ---- CORS ----
const ORIGIN = "https://app.example.com";
const preflight = { method: "OPTIONS" as const, url: "/v1/swap/quote", headers: { origin: ORIGIN, "access-control-request-method": "POST" } };

test("CORS: preflight is answered for any origin by default, and errors carry the header", async () => {
  const app = await testApp();
  const p = await app.inject(preflight);
  assert.equal(p.statusCode, 204);
  assert.equal(p.headers["access-control-allow-origin"], "*");
  assert.equal(p.headers["access-control-allow-headers"], "authorization, content-type");
  const bad = await app.inject({ method: "POST", url: "/v1/swap/quote", payload: {}, headers: { origin: ORIGIN } });
  assert.equal(bad.statusCode, 400);
  assert.equal(bad.headers["access-control-allow-origin"], "*");
  await app.close();
});

test("CORS: preflights do not spend the POST budget and a 429 is readable by the browser", async () => {
  const app = await testApp();
  for (let i = 0; i < 70; i++) assert.equal((await app.inject(preflight)).statusCode, 204);
  let res;
  for (let i = 0; i < 61; i++) res = await app.inject({ method: "POST", url: "/v1/swap/quote", payload: {}, headers: { origin: ORIGIN } });
  assert.equal(res!.statusCode, 429);
  assert.equal(res!.headers["access-control-allow-origin"], "*");
  await app.close();
});

test("CORS: with a list, only listed origins are allowed", async () => {
  const app = await testApp({ config: { ...testConfig, corsOrigins: [ORIGIN] } });
  const ok = await app.inject({ url: "/v1/health", headers: { origin: ORIGIN } });
  assert.equal(ok.headers["access-control-allow-origin"], ORIGIN);
  assert.equal(ok.headers.vary, "Origin");
  const other = await app.inject({ url: "/v1/health", headers: { origin: "https://evil.example" } });
  assert.equal(other.headers["access-control-allow-origin"], undefined);
  await app.close();
});

test("CORS_ORIGINS parsing", () => {
  const env = { NETWORK: "mainnet", DATABASE_URL: "postgres://x" };
  assert.deepEqual(loadConfig(env).corsOrigins, ["*"]);
  assert.deepEqual(loadConfig({ ...env, CORS_ORIGINS: "" }).corsOrigins, []);
  assert.deepEqual(loadConfig({ ...env, CORS_ORIGINS: `${ORIGIN}, http://localhost:3000` }).corsOrigins, [ORIGIN, "http://localhost:3000"]);
  for (const bad of ["app.example.com", `${ORIGIN}/`, `${ORIGIN}/path`])
    assert.throws(() => loadConfig({ ...env, CORS_ORIGINS: bad }), /CORS_ORIGINS/, bad);
});

// ---- registry ----
const decimalsOf = (over: Record<string, number> = {}) => ({
  simulateRead: async (c: string): Promise<xdr.ScVal> => {
    const a = SEED_ASSETS.find((x) => x.contractId === c)!;
    return nativeToScVal(over[a.code] ?? a.decimals, { type: "u32" });
  },
});
const registryDb = async () => { const db = await testDb(); await syncRegistry(db, "mainnet", { evidence: [] }); return db; };

test("GET /v1/assets exposes notes and minimums, and lists the verified USDY and WTGX issuers", async () => {
  const app = await testApp({ config: mainnet });
  const list = (await app.inject({ url: "/v1/assets" })).json().assets;
  const usdy = list.find((a: any) => a.code === "USDY");
  assert.equal(usdy.issuer, "GAJMPX5NBOG6TQFPQGRABJEEB2YE7RFRLUKJDZAZGAD5GFX4J7TADAZ6");
  assert.equal(usdy.contractId, "CB3YA656OYIHU57657I5KGSBRHE5I3OZU4VFC22PYAOANFZHEWNYGAGP"); // as Horizon reports it
  assert.equal(usdy.minBuy, null);
  assert.match(usdy.notes, /Ondo/);
  assert.equal(usdy.routes.buy.state, "unverified");
  assert.equal(list.find((a: any) => a.code === "WTGX").contractId, "CCDI4CNUSRI2UYQ2F44VVUB47WNYQL552SQLL5KT6JQHDTTOS4PAWQ5G");
  assert.equal(list.some((a: any) => a.code === "JQQQ"), false);
  await app.close();
});

test("verifyRegistry passes when the chain agrees and refuses on a decimals mismatch", async () => {
  const db = await registryDb();
  const ok = await verifyRegistry(db, decimalsOf(), "mainnet", () => assert.fail("no warning expected"));
  assert.equal(ok.verified.length, SEED_ASSETS.length);
  await assert.rejects(verifyRegistry(db, decimalsOf({ deJAAA: 7 }), "mainnet", () => {}), /deJAAA: registry says 18 decimals, the contract says 7/);
});

test("verifyRegistry only warns when a contract cannot be read", async () => {
  const warned: string[] = [];
  const down = { simulateRead: async () => { throw new AppError(502, "provider_unavailable", "rpc down"); } };
  const r = await verifyRegistry(await registryDb(), down, "mainnet", (m) => warned.push(m));
  assert.equal(r.unreadable.length, SEED_ASSETS.length);
  assert.equal(warned.length, SEED_ASSETS.length);
});

// ---- prices without a key ----
test("on mainnet without a Templar key prices are read without credentials; only loans that need no key are on", async () => {
  const f = fakeFetch({ "GET https://api.templarfi.org/v1/prices": () => ({ data: [] }) });
  const c = createClients(mainnet, f, await testDb());
  assert.ok(c.templar); // public market data; its other calls refuse without a key (templar.test.ts)
  assert.equal(c.borrow, undefined);
  assert.deepEqual(c.positions!.providers, ["xoxno"]);
  await c.prices!.prices([JAAA]);
  assert.equal(f.calls[0]!.headers.get("x-api-key"), null);
  assert.equal(createClients(testConfig, f, await testDb()).prices, undefined);
});

// ---- positions valuation ----
const portfolio = async (o: { price?: Record<string, string>; debt?: string; positions?: "none" | "fail"; ageSec?: number }) => {
  const app = await testApp({ config: mainnet, now: () => NOW, clients: {
    stellar: {
      getAccount: async () => ({ exists: true, subentries: 0, sequence: "1", balances: [{ assetId: USDC, code: "USDC", balance: 30_000_000n, decimals: 7, authorized: true }] }),
      getTokenBalance: async () => 0n,
    } as any,
    prices: { prices: async (ids) => new Map(ids.flatMap((id) => o.price?.[id]
      ? [[id, { usd: o.price[id]!, source: "t", at: new Date(NOW.getTime() - (o.ageSec ?? 0) * 1000), maxAgeSec: 300 }] as const] : [])) },
    ...(o.positions === "none" ? {} : { positions: { positions: async () => {
      if (o.positions === "fail") throw new AppError(502, "provider_unavailable", "down");
      return [{ marketId: "m1", collateralAssetId: JAAA, collateral: { amount: (10n * 10n ** 18n).toString(), decimals: 18 },
        debtAssetId: USDC, debt: { amount: o.debt ?? "40000000", decimals: 7 } }];
    } } }),
  } });
  const b = (await app.inject({ url: `/v1/portfolio/${ADDR}` })).json();
  await app.close();
  return b;
};

test("positions are valued and netWorth is wallet + collateral - debt", async () => {
  const b = await portfolio({ price: { [JAAA]: "1.05" } });
  assert.deepEqual(b.lendingPositions[0].collateralValue, "105000000");
  assert.equal(b.lendingPositions[0].debtValue, "40000000");
  assert.equal(b.lendingPositions[0].ltvPct, "38.1"); // 38.095...% rounded up at two decimals
  assert.deepEqual(b.netWorth, { walletUsd: "30000000", collateralUsd: "105000000", debtUsd: "40000000", netUsd: "95000000", complete: true, valueDecimals: 7 });
  assert.equal((await portfolio({ price: { [JAAA]: "1" }, debt: "0" })).lendingPositions[0].ltvPct, "0");
});

test("unknown positions or prices make netUsd null, never a guess", async () => {
  for (const [o, status] of [[{}, "unavailable"], [{ price: { [JAAA]: "1" }, ageSec: 301 }, "stale"]] as const) {
    const b = await portfolio(o);
    assert.equal(b.lendingPositions[0].valuationStatus, status);
    assert.equal(b.lendingPositions[0].ltvPct, null);
    assert.equal(b.netWorth.netUsd, null);
  }
  for (const positions of ["none", "fail"] as const) {
    const { netWorth } = await portfolio({ positions });
    assert.deepEqual(netWorth, { walletUsd: "30000000", collateralUsd: null, debtUsd: null, netUsd: null, complete: false, valueDecimals: 7 });
  }
});

// ---- swap submit balances ----
test("after a Soroban token swap, submit reports that token's balance; a failed read leaves it out", async () => {
  const db = await registryDb();
  const [q] = await db.insert(quotes).values({ provider: "soroswap", side: "buy", assetId: JAAA, amountIn: "1", amountOut: "1", minOut: "1", priceImpactPct: "0", expiresAt: NOW }).returning();
  const run = async (getTokenBalance: () => Promise<bigint>) => {
    const stellar: any = { submitSigned: async () => ({ id: "x", hash: "h", status: "succeeded" }),
      getAccount: async () => ({ balances: [{ assetId: USDC, code: "USDC", balance: 5n, decimals: 7 }] }), getTokenBalance };
    return new SwapService(mainnet, {} as any, stellar, () => NOW).submit(db, { quoteId: q!.id, address: ADDR, signedXdr: "AAAA" });
  };
  assert.deepEqual((await run(async () => 99n)).balances!.find((b) => b.assetId === JAAA), { assetId: JAAA, code: "deJAAA", balance: "99", decimals: 18 });
  assert.deepEqual((await run(async () => { throw new Error("rpc"); })).balances!.map((b) => b.assetId), [USDC]);
});

// ---- depth script ----
test("depth: sells back exactly what was bought, and a failed quote does not stop the run", async () => {
  const asset = (code: string) => ({ id: `stellar:${code}`, code, decimals: 7, routes: { buy: { state: "unverified" }, sell: { state: "unverified" } } });
  const bodies: any[] = [];
  const rows = await depth(async (_m, path, body: any) => {
    if (path === "/v1/assets") return { assets: [asset("USDC"), asset("AAA"), asset("BAD")] };
    if (body.assetId === "stellar:BAD") throw new Error("no path");
    bodies.push(body);
    return body.side === "buy" ? { amountOut: "777", priceImpactPct: "0.1" } : { amountOut: "9900000", priceImpactPct: "0.2" };
  }, ["1", "50"], async () => {});
  assert.deepEqual(rows.map((r) => [r.code, r.usdc, !!r.error]), [["AAA", "1", false], ["AAA", "50", false], ["BAD", "1", true], ["BAD", "50", true]]);
  assert.deepEqual(bodies.slice(0, 2).map((b) => [b.side, b.amount]), [["buy", "10000000"], ["sell", "777"]]);
  assert.equal(rows[0]!.roundTripCostBps, "100");
  assert.equal(costBps(10_000_000n, 9_999_999n), "1"); // rounds up
  assert.equal(costBps(100n, 101n), "-100");
});

// ---- lending script ----
const step = (position: number, status: string, extra: object = {}) => ({ position, status, kind: "x", description: `step ${position}`, ...extra });
const flowOf = (status: string, currentStep: number, ...steps: object[]) => ({ id: "f1", type: "borrow", status, currentStep, steps });
const scripted = (log: string[], over: Partial<FlowIo>): FlowIo => ({
  get: async () => assert.fail("unexpected get"), refresh: async () => assert.fail("unexpected refresh"), sign: async () => assert.fail("unexpected sign"),
  askSignature: async (s) => { log.push(`ask ${s.kind}`); return "sig"; }, confirm: async () => true, sleep: async () => { log.push("sleep"); }, log: () => {}, ...over,
});

test("lending: driveFlow signs each kind with the right field, refreshes expired payloads and polls", async () => {
  const log: string[] = [];
  const sep53 = flowOf("active", 1, step(0, "succeeded"), step(1, "awaiting_signature", { signing: { kind: "sep53_message", message: "m" } }));
  let signs = 0;
  const done = await driveFlow(flowOf("active", 0, step(0, "awaiting_signature", { signing: { kind: "stellar_tx", xdr: "x", expired: true } })), scripted(log, {
    refresh: async () => { log.push("refresh"); return signs ? sep53 : flowOf("active", 0, step(0, "awaiting_signature", { signing: { kind: "stellar_tx", xdr: "y" } })); },
    sign: async (_id, body) => {
      log.push(`sign ${Object.keys(body)[0]}`);
      signs++;
      if (signs === 1) return flowOf("active", 0, step(0, "submitted"));
      if (signs === 2) throw new ApiError("expired", "signature_expired");
      return flowOf("succeeded", 2);
    },
    get: async () => sep53,
  }));
  assert.equal(done.status, "succeeded");
  assert.deepEqual(log, ["refresh", "ask stellar_tx", "sign signedXdr", "sleep", "ask sep53_message", "sign signature", "refresh", "ask sep53_message", "sign signature"]);
});

test("lending: nothing is sent without confirmation, and a failed flow throws its error", async () => {
  const waiting = flowOf("active", 0, step(0, "awaiting_signature", { signing: { kind: "stellar_tx", xdr: "x" } }));
  await assert.rejects(driveFlow(waiting, scripted([], { confirm: async () => false })), /not submitted; continue later with --flow f1/);
  await assert.rejects(driveFlow(flowOf("failed", 0, step(0, "failed", { error: { code: "deposit_failed" } })), scripted([], {})), /step 0.*deposit_failed/);
});

test("lending: hashes, repay margin and arguments", () => {
  assert.deepEqual(flowHashes(flowOf("succeeded", 3, step(0, "succeeded", { result: { hash: "a" } }),
    step(1, "succeeded", { result: { txHashes: ["b", "c"] } }), step(2, "succeeded", { result: { transferTxHash: "d", withdrawalHash: "c" } }), step(3, "succeeded"))), ["a", "b", "c", "d"]);
  assert.equal(repayAmount(10_000_000n), 10_010_000n);
  assert.equal(repayAmount(5n), 6n);
  const ok = ["--market", "m", "--address", "G", "--collateral", "10.5", "--borrow", "1"];
  assert.equal(parseLendingArgs(ok).from, "borrow");
  for (const bad of [ok.slice(0, 6), [...ok, "--from", "deposit"], [...ok.slice(0, 7), "0"], [...ok.slice(0, 5), "1e3", "--borrow", "1"]])
    assert.throws(() => parseLendingArgs(bad));
});

test("HOST defaults to every interface and can be limited to this machine", () => {
  const env = { NETWORK: "mainnet", DATABASE_URL: "postgres://x" };
  assert.equal(loadConfig(env).host, "0.0.0.0");
  assert.equal(loadConfig({ ...env, HOST: "127.0.0.1" }).host, "127.0.0.1");
});
