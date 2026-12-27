import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rankRoutes } from "../src/liquidity/compare.ts";
import type { BorrowOption, BorrowQuoteSource, RouteOption } from "../src/liquidity/compare.ts";
import { StellarClient } from "../src/stellar/client.ts";
import { SoroswapClient } from "../src/providers/soroswap.ts";
import type { PriceSource } from "../src/valuation/service.ts";
import { fakeFetch, testApp, testConfig, testDb } from "./helpers.ts";
import { assets } from "../src/db/schema.ts";
import { eq } from "drizzle-orm";
import type { Config } from "../src/config.ts";

const JAAA = "stellar:CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL";
const mainnet: Config = { ...testConfig, network: "mainnet", soroswapApiKey: "sk_test" };
const fx = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/soroswap/${n}.json`, import.meta.url), "utf8"));
const NOW = new Date("2026-12-16T12:00:00Z");
const QUOTE_KEY = "POST https://api.soroswap.finance/quote";
const ONE = 10n ** 18n;

const r = (o: Partial<RouteOption>): RouteOption => ({
  kind: "sell", provider: "p", available: true, usdcOut: "0", costUsdc: "0", settlement: "instant",
  risk: "low", state: "live", details: {}, ...o,
});

test("rankRoutes: available first, live before unverified, higher out, then lower risk", () => {
  const routes = [
    r({ provider: "unavail", available: false, usdcOut: "999" }),
    r({ provider: "unver", state: "unverified", usdcOut: "500" }),
    r({ provider: "low-out", usdcOut: "100" }),
    r({ provider: "hi-risk", usdcOut: "300", risk: "high" }),
    r({ provider: "lo-risk", usdcOut: "300", risk: "low" }),
    r({ provider: "big", usdcOut: "9000000000000000000000" }),
  ];
  assert.deepEqual(rankRoutes(routes).map((x) => x.provider),
    ["big", "lo-risk", "hi-risk", "low-out", "unver", "unavail"]);
  assert.equal(routes[0].provider, "unavail"); // input not mutated
});

const prices = (usd: string): PriceSource => ({
  async prices(ids) {
    return new Map(ids.map((id) => [id, { usd, source: "templar", at: NOW, maxAgeSec: 300 }]));
  },
});
const borrowSrc = (o: Partial<BorrowOption>): BorrowQuoteSource => ({
  async borrowOptions() {
    return [{ provider: "templar", marketId: "m1", maxBorrow: 10n ** 15n, aprPct: "4.5",
      liquidationRatio: "1.25", availableLiquidity: 10n ** 15n, ...o }];
  },
});

async function setup(handler: (r: Request) => Response | object, extra: Record<string, unknown> = {}) {
  const ff = fakeFetch({ [QUOTE_KEY]: handler });
  const app = await testApp({
    config: mainnet, fetch: ff, now: () => NOW,
    clients: { stellar: new StellarClient(mainnet, ff), soroswap: new SoroswapClient(mainnet, ff), ...extra },
  });
  return { app, ff };
}
const post = (app: any, payload: object) =>
  app.inject({ method: "POST", url: "/v1/liquidity/compare", payload });

test("compare returns sell, borrow (capped at 50% NAV) and redeem, ranked", async () => {
  const { app } = await setup(() => fx("quote-sell"), { prices: prices("1"), borrow: borrowSrc({}) });
  const res = await post(app, { assetId: JAAA, amount: ONE.toString() });
  assert.equal(res.statusCode, 200);
  const b = res.json();
  assert.equal(b.navValueUsdc, "10000000");
  assert.equal(b.routes.length, 3);
  const sell = b.routes.find((x: any) => x.kind === "sell");
  const borrow = b.routes.find((x: any) => x.kind === "borrow");
  const redeem = b.routes.find((x: any) => x.kind === "redeem");
  assert.equal(sell.usdcOut, "1012345");
  assert.equal(sell.costUsdc, "8987655");
  assert.equal(sell.settlement, "instant");
  assert.equal(borrow.usdcOut, "5000000");
  assert.equal(borrow.costUsdc, "unknown"); // interest over an unknown term; APR is in details
  assert.equal(borrow.settlement, "minutes");
  assert.equal(borrow.details.aprPct, "4.5");
  assert.equal(redeem.available, false);
  assert.equal(redeem.unavailableReason, "no_verified_redemption_api");
  assert.equal(redeem.settlement, "days");
  assert.equal(redeem.usdcOut, "0");
  assert.equal(redeem.costUsdc, "unknown");
  assert.equal(b.routes[2].kind, "redeem");
});

test("borrow is capped by available liquidity", async () => {
  const { app } = await setup(() => fx("quote-sell"), { prices: prices("1"), borrow: borrowSrc({ availableLiquidity: 1234n }) });
  const b = (await post(app, { assetId: JAAA, amount: ONE.toString() })).json();
  assert.equal(b.routes.find((x: any) => x.kind === "borrow").usdcOut, "1234");
});

test("soroswap 503 marks sell unavailable but borrow is still returned", async () => {
  const { app } = await setup(() => new Response("down", { status: 503 }), { prices: prices("1"), borrow: borrowSrc({}) });
  const res = await post(app, { assetId: JAAA, amount: ONE.toString() });
  assert.equal(res.statusCode, 200);
  const b = res.json();
  const sell = b.routes.find((x: any) => x.kind === "sell");
  assert.equal(sell.available, false);
  assert.equal(sell.unavailableReason, "provider_unavailable");
  assert.equal(sell.usdcOut, "0");
  assert.equal(b.routes[0].kind, "borrow");
  assert.equal(b.routes[0].available, true);
});

test("rejected borrow source yields unavailable borrow with error code; sell survives", async () => {
  const borrow: BorrowQuoteSource = { async borrowOptions() { const e: any = new Error("x"); e.code = "provider_unavailable"; throw e; } };
  const { app } = await setup(() => fx("quote-sell"), { prices: prices("1"), borrow });
  const b = (await post(app, { assetId: JAAA, amount: ONE.toString() })).json();
  const bo = b.routes.find((x: any) => x.kind === "borrow");
  assert.equal(bo.available, false);
  assert.equal(bo.unavailableReason, "provider_unavailable");
  assert.equal(b.routes[0].kind, "sell");
});

test("no price: NAV null, sell cost unknown, borrow nav_unavailable", async () => {
  const { app } = await setup(() => fx("quote-sell"), { borrow: borrowSrc({}) });
  const b = (await post(app, { assetId: JAAA, amount: ONE.toString() })).json();
  assert.equal(b.navValueUsdc, null);
  assert.equal(b.routes.find((x: any) => x.kind === "sell").costUsdc, "unknown");
  assert.equal(b.routes.find((x: any) => x.kind === "borrow").unavailableReason, "nav_unavailable");
});

test("no borrow source: borrow not_configured", async () => {
  const { app } = await setup(() => fx("quote-sell"), { prices: prices("1") });
  const b = (await post(app, { assetId: JAAA, amount: ONE.toString() })).json();
  assert.equal(b.routes.find((x: any) => x.kind === "borrow").unavailableReason, "not_configured");
});

test("validation: bad amount 400 and unknown asset 404 never call a provider", async () => {
  const { app, ff } = await setup(() => fx("quote-sell"));
  const a = await post(app, { assetId: JAAA, amount: "1.5" });
  assert.equal(a.statusCode, 400);
  assert.equal(a.json().error.code, "invalid_amount");
  const u = await post(app, { assetId: "stellar:CBOGUS", amount: "10" });
  assert.equal(u.statusCode, 404);
  assert.equal(u.json().error.code, "unknown_asset");
  assert.equal(ff.calls.length, 0);
});

test("borrow source with no market for the asset: one unavailable borrow route, no_market", async () => {
  const borrow: BorrowQuoteSource = { async borrowOptions() { return []; } };
  const { app } = await setup(() => fx("quote-sell"), { prices: prices("1"), borrow });
  const b = (await post(app, { assetId: JAAA, amount: ONE.toString() })).json();
  const bo = b.routes.filter((x: any) => x.kind === "borrow");
  assert.equal(bo.length, 1);
  assert.equal(bo[0].available, false);
  assert.equal(bo[0].unavailableReason, "no_market");
});

test("a disabled sell capability is route_disabled and Soroswap is not called", async () => {
  const db = await testDb();
  const ff = fakeFetch({ [QUOTE_KEY]: () => fx("quote-sell") });
  const app = await testApp({ config: mainnet, fetch: ff, db, now: () => NOW,
    clients: { stellar: new StellarClient(mainnet, ff), soroswap: new SoroswapClient(mainnet, ff), prices: prices("1"), borrow: borrowSrc({}) } });
  const [a] = await db.select().from(assets).where(eq(assets.id, JAAA));
  await db.update(assets).set({ capabilities: { ...a.capabilities, sell: { state: "disabled", evidence: [] } } }).where(eq(assets.id, JAAA));
  const b = (await post(app, { assetId: JAAA, amount: ONE.toString() })).json();
  const sell = b.routes.find((x: any) => x.kind === "sell");
  assert.equal(sell.available, false);
  assert.equal(sell.unavailableReason, "route_disabled");
  assert.equal(sell.state, "disabled");
  assert.equal(ff.calls.length, 0);
  assert.equal(b.routes.find((x: any) => x.kind === "borrow").available, true);
});

test("a disabled borrow_templar capability is route_disabled and the borrow source is not called", async () => {
  let called = 0;
  const borrow: BorrowQuoteSource = { async borrowOptions() { called++; return []; } };
  const db = await testDb();
  const ff = fakeFetch({ [QUOTE_KEY]: () => fx("quote-sell") });
  const app = await testApp({ config: mainnet, fetch: ff, db, now: () => NOW,
    clients: { stellar: new StellarClient(mainnet, ff), soroswap: new SoroswapClient(mainnet, ff), prices: prices("1"), borrow } });
  const [a] = await db.select().from(assets).where(eq(assets.id, JAAA));
  await db.update(assets).set({ capabilities: { ...a.capabilities, borrow_templar: { state: "disabled", evidence: [] } } }).where(eq(assets.id, JAAA));
  const b = (await post(app, { assetId: JAAA, amount: ONE.toString() })).json();
  const bo = b.routes.find((x: any) => x.kind === "borrow");
  assert.equal(bo.available, false);
  assert.equal(bo.unavailableReason, "route_disabled");
  assert.equal(called, 0);
});

test("a XOXNO loan is offered next to Templar's, on half of at most the collateral we allow", async () => {
  const xoxno = (o: Partial<BorrowOption> = {}): any => ({ async borrowOptions() {
    return [{ provider: "xoxno", marketId: "x1", aprPct: "3.06", liquidationRatio: "1.4286", availableLiquidity: 10n ** 15n, minCollateralValue: 5_000_000n, ...o }];
  } });
  const loans = async (extra: Record<string, unknown>, config = mainnet) => {
    const ff = fakeFetch({ [QUOTE_KEY]: () => fx("quote-sell") });
    const app = await testApp({ config, fetch: ff, now: () => NOW, clients: { stellar: new StellarClient(config, ff), soroswap: new SoroswapClient(config, ff), prices: prices("1"), ...extra } });
    return (await post(app, { assetId: JAAA, amount: ONE.toString() })).json().routes.filter((x: any) => x.kind === "borrow")
      .map((x: any) => [x.provider, x.available, x.usdcOut, x.unavailableReason]);
  };
  assert.deepEqual(await loans({ xoxno: xoxno() }), [["xoxno", true, "5000000", undefined]]); // Templar has no key here
  assert.deepEqual((await loans({ xoxno: xoxno(), borrow: borrowSrc({}) })).map((x: any) => x[0]).sort(), ["templar", "xoxno"]);
  assert.deepEqual(await loans({ xoxno: xoxno() }, { ...mainnet, xoxnoMaxDeposit: 4_000_000n }), [["xoxno", true, "2000000", undefined]]);
  assert.deepEqual(await loans({ xoxno: xoxno({ minCollateralValue: 20_000_000n }) }), [["xoxno", false, "0", "below_minimum_collateral"]]);
  assert.deepEqual(await loans({ xoxno: xoxno() }, { ...mainnet, xoxnoMaxDeposit: 0n }), [["templar", false, "0", "not_configured"]]);
  assert.deepEqual(await loans({ xoxno: { async borrowOptions() { return []; } } }), [["templar", false, "0", "not_configured"]]);
});
