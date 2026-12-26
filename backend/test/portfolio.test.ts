import test from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@stellar/stellar-sdk";
import { transactions } from "../src/db/schema.ts";
import { testApp, testConfig, testDb } from "./helpers.ts";
import { ValuationService } from "../src/valuation/service.ts";
import type { PriceSource } from "../src/valuation/service.ts";
import type { PositionsSource } from "../src/portfolio/service.ts";
import type { Config } from "../src/config.ts";

const mainnet: Config = { ...testConfig, network: "mainnet" };
const USDC = "stellar:CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const JAAA = "stellar:CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL";
const CETES = "stellar:CETES-placeholder";
const NOW = new Date("2026-12-16T12:00:00Z");
const ADDR = Keypair.random().publicKey();

const prices = (m: Record<string, { usd: string; at?: Date; maxAgeSec?: number }>): PriceSource => ({
  async prices(ids) {
    const out = new Map();
    for (const id of ids) if (m[id]) out.set(id, { usd: m[id].usd, source: "templar", at: m[id].at ?? NOW, maxAgeSec: m[id].maxAgeSec ?? 300 });
    return out;
  },
});

test("2 deJAAA (18dp) at 1.0234 values to 20468000 in 7dp USDC units", async () => {
  const v = new ValuationService(prices({ [JAAA]: { usd: "1.0234" } }), () => NOW, USDC);
  const r = await v.value([{ assetId: JAAA, amount: 2n * 10n ** 18n, decimals: 18 }]);
  assert.equal(r.items[0].value, "20468000");
  assert.equal(r.items[0].valuationStatus, "ok");
  assert.equal(r.items[0].priceSource, "templar");
  assert.equal(r.totalUsd, "20468000");
  assert.deepEqual(r.excludedFromTotal, []);
});

test("value floors and handles many-digit prices exactly", async () => {
  const v = new ValuationService(prices({ [JAAA]: { usd: "1.123456789012345678" } }), () => NOW, USDC);
  const r = await v.value([{ assetId: JAAA, amount: 3n, decimals: 0 }]);
  assert.equal(r.items[0].value, "33703703"); // 3.370370367... * 1e7 floored
});

test("USDC is valued at exactly 1 without a price", async () => {
  const v = new ValuationService(undefined, () => NOW, USDC);
  const r = await v.value([{ assetId: USDC, amount: 12_500_000n, decimals: 7 }]);
  assert.equal(r.items[0].value, "12500000");
  assert.equal(r.totalUsd, "12500000");
});

test("stale price is shown but excluded from the total", async () => {
  const old = new Date(NOW.getTime() - 301_000);
  const v = new ValuationService(prices({ [JAAA]: { usd: "1", at: old, maxAgeSec: 300 } }), () => NOW, USDC);
  const r = await v.value([
    { assetId: JAAA, amount: 10n ** 18n, decimals: 18 },
    { assetId: USDC, amount: 5_000_000n, decimals: 7 },
  ]);
  assert.equal(r.items[0].valuationStatus, "stale");
  assert.equal(r.items[0].value, "10000000");
  assert.equal(r.items[0].priceAt, old.toISOString());
  assert.equal(r.totalUsd, "5000000");
  assert.deepEqual(r.excludedFromTotal, [JAAA]);
});

test("price exactly at maxAge is still ok", async () => {
  const at = new Date(NOW.getTime() - 300_000);
  const v = new ValuationService(prices({ [JAAA]: { usd: "1", at } }), () => NOW, USDC);
  assert.equal((await v.value([{ assetId: JAAA, amount: 10n ** 18n, decimals: 18 }])).items[0].valuationStatus, "ok");
});

test("no price (or no source, or malformed price) is unavailable and excluded", async () => {
  for (const src of [prices({}), undefined, prices({ [CETES]: { usd: "1e3" } }), prices({ [CETES]: { usd: "0" } })]) {
    const r = await new ValuationService(src, () => NOW, USDC).value([{ assetId: CETES, amount: 10_000_000n, decimals: 7 }]);
    assert.equal(r.items[0].valuationStatus, "unavailable");
    assert.equal(r.items[0].value, null);
    assert.deepEqual(r.excludedFromTotal, [CETES]);
    assert.equal(r.totalUsd, "0");
  }
});

test("a failing price source degrades to unavailable and is reported", async () => {
  const logged: unknown[] = [];
  const bad: PriceSource = { async prices() { throw new Error("boom"); } };
  const v = new ValuationService(bad, () => NOW, USDC, (e) => logged.push(e));
  const r = await v.value([{ assetId: JAAA, amount: 1n, decimals: 0 }]);
  assert.equal(r.items[0].valuationStatus, "unavailable");
  assert.equal(logged.length, 1);
});

// ---- routes ----
const account = (balances: object[]) => ({ exists: true, balances, subentries: 0, sequence: "1" });
function fakeStellar(over: Record<string, unknown> = {}) {
  return {
    getAccount: async () => account([
      { assetId: USDC, code: "USDC", issuer: USDC_ISSUER, balance: 12_500_000n, decimals: 7, authorized: true },
      { assetId: "stellar:" + "C".repeat(56), code: "WEIRD", issuer: ADDR, balance: 5n, decimals: 7, authorized: true },
    ]),
    getTokenBalance: async (c: string) => (c === JAAA.slice(8) ? 2n * 10n ** 18n : 0n),
    refresh: async () => { throw new Error("no refresh"); },
    ...over,
  } as any;
}
async function app(stellar: any, extra: object = {}, db?: any) {
  return testApp({ config: mainnet, now: () => NOW, db: db ?? await testDb(), clients: { stellar, ...extra } });
}

test("GET /v1/portfolio/:address merges holdings, values them, lists unknown assets", async () => {
  const positions: PositionsSource = { positions: async () => [{
    marketId: "m1", collateralAssetId: JAAA, collateral: { amount: "5", decimals: 18 },
    debtAssetId: USDC, debt: { amount: "7", decimals: 7 } }] };
  const a = await app(fakeStellar(), { prices: prices({ [JAAA]: { usd: "1.0234" } }), positions });
  const res = await a.inject({ url: `/v1/portfolio/${ADDR}` });
  assert.equal(res.statusCode, 200);
  const b = res.json();
  assert.equal(b.address, ADDR);
  assert.equal(b.network, "mainnet");
  const by = Object.fromEntries(b.holdings.map((h: any) => [h.assetId, h]));
  assert.equal(by[USDC].amount, "12500000");
  assert.equal(by[USDC].known, true);
  assert.equal(by[JAAA].amount, "2000000000000000000");
  assert.equal(by[JAAA].decimals, 18);
  const weird = b.holdings.find((h: any) => h.code === "WEIRD");
  assert.equal(weird.known, false);
  assert.equal(b.valuation.totalUsd, String(12_500_000 + 20_468_000 ));
  assert.equal(b.valuation.excludedFromTotal.length, 1); // unknown asset has no price
  assert.equal(b.lendingPositions.length, 1);
  assert.deepEqual(b.openFlows, []);
});

test("portfolio without price/positions sources: USDC valued, rest unavailable, positions not_configured (null)", async () => {
  const a = await app(fakeStellar());
  const b = (await a.inject({ url: `/v1/portfolio/${ADDR}` })).json();
  assert.equal(b.valuation.totalUsd, "12500000");
  assert.equal(b.valuation.items.find((i: any) => i.assetId === JAAA).valuationStatus, "unavailable");
  assert.equal(b.lendingPositions, null); // mainnet without a source: unknown, never shown as empty
  assert.equal(b.positionsStatus, "not_configured");
});

test("zero Soroban balances are omitted; contract addresses skip Horizon", async () => {
  let horizon = 0;
  const a = await app(fakeStellar({ getTokenBalance: async () => 0n, getAccount: async () => { horizon++; return account([]); } }));
  const c = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
  const b = (await a.inject({ url: `/v1/portfolio/${c}` })).json();
  assert.deepEqual(b.holdings, []);
  assert.equal(horizon, 0);
});

test("malformed addresses are 400 invalid_address with no provider call", async () => {
  let calls = 0;
  const s = fakeStellar({ getAccount: async () => { calls++; return account([]); }, getTokenBalance: async () => { calls++; return 0n; } });
  const a = await app(s);
  const bad = [
    ADDR.slice(0, -1) + (ADDR.endsWith("A") ? "B" : "A"), // bad checksum
    "M" + "A".repeat(68), // muxed
    Keypair.random().secret(),
    "nope",
  ];
  for (const addr of bad) for (const p of ["portfolio", "transactions"]) {
    const res = await a.inject({ url: `/v1/${p}/${addr}` });
    assert.equal(res.statusCode, 400, `${p} ${addr}`);
    assert.equal(res.json().error.code, "invalid_address");
  }
  assert.equal(calls, 0);
});

// ---- transactions ----
async function seedTxs(db: any, n: number, address = ADDR, sameInstant = false) {
  const base = NOW.getTime();
  const rows = Array.from({ length: n }, (_, i) => ({
    address, chain: "stellar" as const, kind: "swap", hash: `h${address.slice(0, 4)}${i}`.padStart(64, "0"),
    xdrHash: `x${address.slice(0, 4)}${i}`.padStart(64, "0"), status: "succeeded" as const,
    createdAt: new Date(sameInstant ? base : base + i * 1000),
  }));
  await db.insert(transactions).values(rows);
}

test("transactions: newest first, 50 then the rest via cursor, no gaps or dupes", async () => {
  const db = await testDb();
  await seedTxs(db, 70);
  await seedTxs(db, 3, Keypair.random().publicKey());
  const a = await app(fakeStellar(), {}, db);
  const p1 = (await a.inject({ url: `/v1/transactions/${ADDR}` })).json();
  assert.equal(p1.items.length, 50);
  assert.ok(p1.nextCursor);
  assert.ok(p1.items[0].createdAt > p1.items[49].createdAt);
  const p2 = (await a.inject({ url: `/v1/transactions/${ADDR}?cursor=${encodeURIComponent(p1.nextCursor)}` })).json();
  assert.equal(p2.items.length, 20);
  assert.equal(p2.nextCursor, null);
  const ids = [...p1.items, ...p2.items].map((i: any) => i.id);
  assert.equal(new Set(ids).size, 70);
});

test("transactions: rows with identical created_at are neither dropped nor duplicated across pages", async () => {
  const db = await testDb();
  await seedTxs(db, 7, ADDR, true);
  const a = await app(fakeStellar(), {}, db);
  const seen: string[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 10; i++) {
    const q: string = `limit=3${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const p = (await a.inject({ url: `/v1/transactions/${ADDR}?${q}` })).json();
    seen.push(...p.items.map((x: any) => x.id));
    cursor = p.nextCursor;
    if (!cursor) break;
  }
  assert.equal(seen.length, 7);
  assert.equal(new Set(seen).size, 7);
});

test("transactions: invalid limit or cursor is 400 invalid_request", async () => {
  const a = await app(fakeStellar());
  for (const q of ["limit=0", "limit=101", "limit=abc", "limit=1.5", "limit=-1", "cursor=garbage", `cursor=2026-12-16T12:00:00.000Z_${"-".repeat(36)}`]) {
    const res = await a.inject({ url: `/v1/transactions/${ADDR}?${q}` });
    assert.equal(res.statusCode, 400, q);
    assert.equal(res.json().error.code, "invalid_request", q);
  }
  assert.equal((await a.inject({ url: `/v1/transactions/${ADDR}?limit=100` })).statusCode, 200);
});

test("transactions: submitted rows are refreshed; a failing refresh returns the row as-is", async () => {
  const db = await testDb();
  const [ok, bad] = await db.insert(transactions).values([
    { address: ADDR, chain: "stellar", kind: "swap", hash: "a".repeat(64), xdrHash: "1".repeat(64), status: "submitted", createdAt: new Date(NOW.getTime() + 1000) },
    { address: ADDR, chain: "stellar", kind: "swap", hash: "b".repeat(64), xdrHash: "2".repeat(64), status: "submitted", createdAt: new Date(NOW.getTime() + 2000) },
  ]).returning();
  const refresh = async (d: any, id: string) => {
    if (id === bad.id) throw new Error("rpc down");
    await d.update(transactions).set({ status: "succeeded", result: { ledger: 9 } }).where((await import("drizzle-orm")).eq(transactions.id, id));
    return {} as any;
  };
  const a = await app(fakeStellar({ refresh }), {}, db);
  const items = (await a.inject({ url: `/v1/transactions/${ADDR}` })).json().items;
  assert.equal(items.find((i: any) => i.id === ok.id).status, "succeeded");
  assert.equal(items.find((i: any) => i.id === ok.id).result.ledger, 9);
  assert.equal(items.find((i: any) => i.id === bad.id).status, "submitted");
});

// ---- final review #3 / #1: per-holding and per-section degradation ----

test("a failing token balance lists the holding as unavailable and keeps it out of the totals", async () => {
  const stellar = fakeStellar({
    getTokenBalance: async (c: string) => { if (c === JAAA.slice(8)) throw new Error("rpc trap"); return 0n; },
  });
  const a = await testApp({ config: mainnet, now: () => NOW, db: await testDb(), logger: false,
    clients: { stellar, prices: prices({ [JAAA]: { usd: "1.0234" } }), positions: { positions: async () => [] } } });
  const res = await a.inject({ url: `/v1/portfolio/${ADDR}` });
  assert.equal(res.statusCode, 200, res.body);
  const b = res.json();
  const jaaa = b.holdings.find((h: any) => h.assetId === JAAA);
  assert.equal(jaaa.amount, null);
  assert.equal(jaaa.balanceStatus, "unavailable");
  assert.equal(b.holdings.find((h: any) => h.assetId === USDC).balanceStatus, "ok");
  assert.equal(b.valuation.totalUsd, "12500000");
  assert.ok(b.valuation.excludedFromTotal.includes(JAAA));
  assert.equal(b.valuation.items.some((i: any) => i.assetId === JAAA), false);
  assert.equal(b.positionsStatus, "ok");
  assert.deepEqual(b.lendingPositions, []);
});

test("a failing positions source is lendingPositions null + positionsStatus unavailable, never an empty list", async () => {
  const { AppError } = await import("../src/errors.ts");
  const positions: PositionsSource = { positions: async () => { throw new AppError(502, "provider_unavailable", "templar is unavailable"); } };
  const a = await app(fakeStellar(), { positions });
  const res = await a.inject({ url: `/v1/portfolio/${ADDR}` });
  assert.equal(res.statusCode, 200, res.body);
  const b = res.json();
  assert.equal(b.lendingPositions, null);
  assert.equal(b.positionsStatus, "unavailable");
  assert.equal(b.positionsError.code, "provider_unavailable");
  assert.equal(b.valuation.totalUsd, String(12_500_000)); // holdings still valued (deJAAA has no price here)
});

test("on testnet the portfolio reports lending positions as unsupported_network", async () => {
  const stellar = fakeStellar({ getAccount: async () => account([]), getTokenBalance: async () => 0n });
  const a = await testApp({ now: () => NOW, clients: { stellar } });
  const b = (await a.inject({ url: `/v1/portfolio/${ADDR}` })).json();
  assert.deepEqual(b.lendingPositions, []);
  assert.equal(b.positionsStatus, "unsupported_network");
});

test("positionsError.code passes through only AppError codes; any other error is provider_unavailable", async () => {
  const weird: PositionsSource = { positions: async () => { throw Object.assign(new Error("boom"), { code: "ECONNRESET" }); } };
  const a = await app(fakeStellar(), { positions: weird });
  const b = (await a.inject({ url: `/v1/portfolio/${ADDR}` })).json();
  assert.equal(b.positionsStatus, "unavailable");
  assert.equal(b.positionsError.code, "provider_unavailable");
  assert.equal(b.positionsError.message, "lending positions are unavailable");
  const { AppError } = await import("../src/errors.ts");
  const typed: PositionsSource = { positions: async () => { throw new AppError(502, "provider_rejected", "templar said no"); } };
  const c = (await (await app(fakeStellar(), { positions: typed })).inject({ url: `/v1/portfolio/${ADDR}` })).json();
  assert.equal(c.positionsError.code, "provider_rejected");
});

test("money left in the lending account is listed with its value, and null (never empty) when it cannot be read", async () => {
  const get = async (idle?: () => Promise<any>) => {
    const a = await testApp({ config: mainnet, now: () => NOW, db: await testDb(), logger: false,
      clients: { stellar: fakeStellar(), prices: prices({ [JAAA]: { usd: "2" } }), positions: { positions: async () => [], ...(idle ? { idle } : {}) } } });
    return (await a.inject({ url: `/v1/portfolio/${ADDR}` })).json();
  };
  const b = await get(async () => [{ assetId: JAAA, amount: "3000000000000000000", decimals: 18, templarAssetId: "x" }]);
  assert.deepEqual(b.idleFunds, [{ assetId: JAAA, amount: "3000000000000000000", decimals: 18, value: "60000000" }]);
  assert.equal((await get(async () => { throw new Error("down"); })).idleFunds, null);
  assert.equal((await get()).idleFunds, null);
  assert.deepEqual((await get(async () => [])).idleFunds, []);
});
