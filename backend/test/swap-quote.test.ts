import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { quotes } from "../src/db/schema.ts";
import { SoroswapClient } from "../src/providers/soroswap.ts";
import { fakeFetch, testApp, testConfig, testDb } from "./helpers.ts";
import type { Config } from "../src/config.ts";

const USDC = "stellar:CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const JAAA = "stellar:CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL";
const mainnet: Config = { ...testConfig, network: "mainnet", soroswapApiKey: "sk_test" };
const fx = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/soroswap/${n}.json`, import.meta.url), "utf8"));
const NOW = new Date("2026-12-16T12:00:00Z");
const QUOTE_KEY = "POST https://api.soroswap.finance/quote";

async function setup(handler: (r: Request) => Response | object, config = mainnet) {
  const ff = fakeFetch({ [QUOTE_KEY]: handler });
  const app = await testApp({ config, fetch: ff, now: () => NOW });
  return { app, ff };
}
const post = (app: any, payload: object) => app.inject({ method: "POST", url: "/v1/swap/quote", payload });

test("buy quote maps fixture, sends bearer + string amount, stores row", async () => {
  const { app, ff } = await setup(() => fx("quote-buy-1usdc"));
  const res = await post(app, { assetId: JAAA, side: "buy", amount: "10000000" });
  assert.equal(res.statusCode, 200);
  const b = res.json();
  assert.equal(b.provider, "soroswap");
  assert.equal(b.network, "mainnet");
  assert.equal(b.amountIn, "10000000");
  assert.equal(b.amountOut, "987654321098765432");
  assert.equal(b.minOut, "977777777777777777");
  assert.equal(b.decimalsIn, 7);
  assert.equal(b.decimalsOut, 18);
  assert.equal(b.status, "quoted");
  assert.equal(b.expiresAt, new Date(NOW.getTime() + 30_000).toISOString());
  assert.deepEqual(b.fees, { platformBps: 50, networkFeeEstimate: "variable" });
  assert.equal(b.risk.level, "low");
  assert.equal(b.route[0].protocol, "soroswap");

  const req = ff.calls[0];
  assert.equal(req.headers.get("authorization"), "Bearer sk_test");
  assert.equal(new URL(req.url).searchParams.get("network"), "mainnet");
  const body = await req.json();
  assert.equal(body.amount, "10000000");
  assert.equal(body.assetIn, USDC.slice(8));
  assert.equal(body.assetOut, JAAA.slice(8));
  assert.equal(body.tradeType, "EXACT_IN");
  assert.equal(body.slippageBps, 100);
  assert.deepEqual(body.protocols, ["soroswap", "aqua", "sushi", "comet", "curve", "sdex"]);
});

test("sell swaps assets, accepts numeric provider amounts, row persisted", async () => {
  const { app, ff } = await setup(() => fx("quote-sell"));
  const res = await post(app, { assetId: JAAA, side: "sell", amount: "1000000000000000000", address: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN" });
  assert.equal(res.statusCode, 200);
  const b = res.json();
  assert.equal(b.decimalsIn, 18);
  assert.equal(b.decimalsOut, 7);
  assert.equal(b.amountIn, "1000000000000000000");
  assert.equal(b.amountOut, "1012345");
  assert.equal(b.minOut, "1002221");
  const body = await ff.calls[0].json();
  assert.equal(body.assetIn, JAAA.slice(8));
  assert.equal(body.assetOut, USDC.slice(8));
});

test("quotes row is stored with raw quote and fees", async () => {
  const db = await testDb();
  const ff = fakeFetch({ [QUOTE_KEY]: () => fx("quote-buy-1usdc") });
  const app = await testApp({ config: mainnet, fetch: ff, now: () => NOW, db });
  const b = (await post(app, { assetId: JAAA, side: "buy", amount: "10000000" })).json();
  const [row] = await db.select().from(quotes).where(eq(quotes.id, b.quoteId));
  assert.equal(row.amountOut, "987654321098765432");
  assert.equal(row.expiresAt.toISOString(), b.expiresAt);
  assert.equal((row.raw as any).platform, "aggregator");
  assert.equal((row.fees as any).platformBps, 50);
});

test("invalid amount is rejected before any provider call", async () => {
  const { app, ff } = await setup(() => fx("quote-buy-1usdc"));
  const res = await post(app, { assetId: JAAA, side: "buy", amount: "1.5" });
  assert.equal(res.statusCode, 400);
  assert.equal(res.json().error.code, "invalid_amount");
  assert.equal(ff.calls.length, 0);
  const r2 = await post(app, { assetId: JAAA, side: "buy", amount: "10000000", address: "nope" });
  assert.equal(r2.statusCode, 400);
  assert.equal(ff.calls.length, 0);
});

test("unknown asset is 404", async () => {
  const { app, ff } = await setup(() => fx("quote-buy-1usdc"));
  const res = await post(app, { assetId: "stellar:CAAAA", side: "buy", amount: "1" });
  assert.equal(res.statusCode, 404);
  assert.equal(res.json().error.code, "unknown_asset");
  assert.equal(ff.calls.length, 0);
});

test("provider 503 becomes 502 provider_unavailable", async () => {
  const { app } = await setup(() => new Response("down", { status: 503 }));
  const res = await post(app, { assetId: JAAA, side: "buy", amount: "10000000" });
  assert.equal(res.statusCode, 502);
  assert.equal(res.json().error.code, "provider_unavailable");
});

test("price impact drives risk level and thin liquidity", async () => {
  const { app } = await setup(() => ({ ...fx("quote-buy-1usdc"), priceImpactPct: "4.2" }));
  const b = (await post(app, { assetId: JAAA, side: "buy", amount: "10000000" })).json();
  assert.equal(b.risk.level, "high");
  assert.ok(b.risk.reasons.includes("price_impact"));
  const m = await setup(() => ({ ...fx("quote-buy-1usdc"), priceImpactPct: "1.5" }));
  assert.equal((await post(m.app, { assetId: JAAA, side: "buy", amount: "10000000" })).json().risk.level, "medium");
  const t = await setup(() => ({ ...fx("quote-buy-1usdc"), amountOut: "0", otherAmountThreshold: "0" }));
  assert.ok((await post(t.app, { assetId: JAAA, side: "buy", amount: "10000000" })).json().risk.reasons.includes("thin_liquidity"));
});

test("missing api key is 503 provider_not_configured", async () => {
  const { app, ff } = await setup(() => fx("quote-buy-1usdc"), { ...mainnet, soroswapApiKey: undefined });
  const res = await post(app, { assetId: JAAA, side: "buy", amount: "10000000" });
  assert.equal(res.statusCode, 503);
  assert.equal(res.json().error.code, "provider_not_configured");
  assert.equal(ff.calls.length, 0);
});

test("client.build posts quote, from and to", async () => {
  const ff = fakeFetch({ "POST https://api.soroswap.finance/quote/build": () => ({ xdr: "AAAA", action: "swap", description: "d" }) });
  const c = new SoroswapClient(mainnet, ff);
  const raw = fx("quote-buy-1usdc");
  const out = await c.build({ raw } as any, "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN");
  assert.equal(out.xdr, "AAAA");
  const body = await ff.calls[0].json();
  assert.deepEqual(body.quote, raw);
  assert.equal(body.from, body.to);
  assert.equal(new URL(ff.calls[0].url).searchParams.get("network"), "mainnet");
  assert.equal(ff.calls[0].headers.get("authorization"), "Bearer sk_test");
});

test("a non-numeric price impact is treated as high risk", async () => {
  for (const priceImpactPct of ["n/a", "Infinity"]) {
    const { app } = await setup(() => ({ ...fx("quote-buy-1usdc"), priceImpactPct }));
    const b = (await post(app, { assetId: JAAA, side: "buy", amount: "10000000" })).json();
    assert.equal(b.risk.level, "high", priceImpactPct);
    assert.ok(b.risk.reasons.includes("price_impact"));
  }
});
