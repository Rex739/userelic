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

// ---- price impact on Stellar's own exchange (sdex), where Soroswap's figure grows with the amount, not the price ----
const USTRY = "stellar:CBLV4ATSIWU67CFSQU2NVRKINQIKUZ2ODSZBUJTJ43VJVRSBTZYOPNUR";
const PATHS_KEY = `GET ${mainnet.horizonUrl}/paths/strict-send`;
const sdexQuote = (amountOut: string) => ({
  ...fx("quote-buy-1usdc"), platform: "sdex", priceImpactPct: "150.77", amountIn: "250000000", amountOut, otherAmountThreshold: amountOut,
  routePlan: [{ swapInfo: { protocol: "sdex", path: [] }, percent: "100" }],
});
async function sdexSetup(amountOut: string, paths: () => Response | object) {
  const ff = fakeFetch({ [QUOTE_KEY]: () => sdexQuote(amountOut), [PATHS_KEY]: paths });
  const app = await testApp({ config: mainnet, fetch: ff, now: () => NOW });
  return { ff, res: await post(app, { assetId: USTRY, side: "buy", amount: "250000000" }) };
}
const best = (...amounts: string[]) => () => ({ _embedded: { records: amounts.map((destination_amount) => ({ destination_amount })) } });

test("an sdex quote's impact is measured against the rate for a small amount", async () => {
  const { res, ff } = await sdexSetup("230221647", best("0.9000000", "0.9218083"));
  assert.equal(res.json().priceImpactPct, "0.09");
  assert.equal(res.json().risk.level, "low");
  const q = new URL(ff.calls[1]!.url).searchParams;
  assert.deepEqual([q.get("source_asset_code"), q.get("source_amount"), q.get("destination_assets")?.split(":")[0]], ["USDC", "1", "USTRY"]);
});

test("a poor sdex price is still high risk, and one better than the reference is not negative", async () => {
  const poor = (await sdexSetup("200000000", best("0.9218083"))).res.json();
  assert.deepEqual([poor.priceImpactPct, poor.risk.level], ["13.21", "high"]);
  assert.equal((await sdexSetup("240000000", best("0.9218083"))).res.json().priceImpactPct, "0.00");
});

test("an sdex quote without a reference rate is refused rather than guessed", async () => {
  for (const paths of [best(), () => new Response("down", { status: 503 })]) {
    const { res } = await sdexSetup("230221647", paths);
    assert.deepEqual([res.statusCode, res.json().error.code], [502, "provider_unavailable"]);
  }
});
