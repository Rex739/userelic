import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AppError } from "../src/errors.ts";
import { TemplarClient, TemplarPositionsSource } from "../src/providers/templar.ts";
import { fakeFetch, testApp, testConfig } from "./helpers.ts";
import type { Config } from "../src/config.ts";

const fx = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/templar/${n}.json`, import.meta.url), "utf8"));
const B = "https://api.templarfi.org/v1";
const cfg: Config = { ...testConfig, network: "mainnet", templarApiKey: "tk_test" };
const G = "GB7XCTZULCHNLI2TX3P7V2DWEUJZ5QG2JRGFD6M37JOOATNECNRCWTRK";
const ACCT = "9bcb082caf66.user0.tmplr.near";
const JAAA = "stellar:CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL";
const USDC = "stellar:CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const MARKET = "ixlmdejaaa-ixlmusdc-1.v1.tmplr.near";
const JAAA_T = "nep245:v2_1.omni.hot.tg:1100_111bzQBB66Lr9d7WU1sDna78SqG5x1ZraFjkpPdiYXjHFRnZJUhuV";

const last = (ff: ReturnType<typeof fakeFetch>) => ff.calls[ff.calls.length - 1]!;
const client = (routes: Parameters<typeof fakeFetch>[0]) => {
  const ff = fakeFetch(routes);
  return { ff, c: new TemplarClient(cfg, ff) };
};

test("every read method hits the exact path, method and X-API-Key header", async () => {
  const { ff, c } = client({
    [`GET ${B}/markets`]: () => fx("markets"),
    [`GET ${B}/markets/${MARKET}`]: () => fx("market-dejaaa-1"),
    [`GET ${B}/accounts/${ACCT}/positions`]: () => fx("positions"),
    [`GET ${B}/prices`]: () => fx("prices"),
    [`GET ${B}/bridge/deposit/address`]: () => fx("deposit-address"),
    [`GET ${B}/bridge/deposit/status`]: () => fx("deposit-status"),
    [`GET ${B}/bridge/withdraw/estimate`]: () => fx("withdraw-estimate"),
    [`GET ${B}/bridge/withdraw/status`]: () => ({ status: "COMPLETED", withdrawalHash: "h" }),
    [`GET ${B}/relay/universal-account/config`]: () => fx("ua-config"),
    [`GET ${B}/relay/universal-account`]: () => fx("ua-derive"),
    [`GET ${B}/relay/accounts/${ACCT}/universal-account`]: () => fx("ua-state"),
    [`GET ${B}/relay/accounts/${ACCT}/universal-account/keys/Sep53%3A${G}/execution-parameters`]: () => fx("execution-parameters"),
    [`GET ${B}/relay/submissions/abc`]: () => fx("submission-200"),
  });
  const cases: [string, () => Promise<unknown>, string, Record<string, string>][] = [
    ["markets", () => c.markets(), "/markets", { limit: "100" }],
    ["market", () => c.market(MARKET), `/markets/${MARKET}`, {}],
    ["positions", () => c.positions(ACCT), `/accounts/${ACCT}/positions`, {}],
    ["prices", () => c.prices([JAAA]), "/prices", { assetIds: JAAA_T }],
    ["depositAddress", () => c.depositAddress(ACCT), "/bridge/deposit/address", { accountId: ACCT, chain: "stellar:mainnet", depositMode: "MEMO" }],
    ["depositStatus", () => c.depositStatus(ACCT), "/bridge/deposit/status", { accountId: ACCT, chain: "stellar:mainnet" }],
    ["withdrawEstimate", () => c.withdrawEstimate({ chain: "stellar:mainnet", token: "t", address: G }), "/bridge/withdraw/estimate", { chain: "stellar:mainnet", token: "t", address: G }],
    ["withdrawStatus", () => c.withdrawStatus({ withdrawalHash: "h" }), "/bridge/withdraw/status", { withdrawalHash: "h" }],
    ["uaConfig", () => c.uaConfig(), "/relay/universal-account/config", {}],
    ["uaDerive", () => c.uaDerive(G), "/relay/universal-account", { type: "Sep53", key: G }],
    ["executionParameters", () => c.executionParameters(ACCT, `Sep53:${G}`), `/relay/accounts/${ACCT}/universal-account/keys/Sep53%3A${G}/execution-parameters`, {}],
    ["submission", () => c.submission("abc"), "/relay/submissions/abc", {}],
  ];
  for (const [name, run, path, query] of cases) {
    const before = ff.calls.length;
    await run();
    const req = ff.calls[before]!;
    const u = new URL(req.url);
    assert.equal(req.method, "GET", name);
    assert.equal(u.pathname, `/v1${path}`, name);
    assert.equal(req.headers.get("x-api-key"), "tk_test", name);
    for (const [k, v] of Object.entries(query)) assert.equal(u.searchParams.get(k), v, `${name} ${k}`);
  }
  assert.deepEqual(ff.unmatched, []);
});

test("depositAddress returns address and memo", async () => {
  const { c } = client({ [`GET ${B}/bridge/deposit/address`]: () => fx("deposit-address") });
  assert.deepEqual(await c.depositAddress(ACCT), { address: fx("deposit-address").address, memo: "1234567890abcdef" });
});

test("prepare posts to each lending path with authMethod universal", async () => {
  const paths = {
    borrow: "/lending/borrow/prepare",
    repay: "/lending/borrow/repay/prepare",
    collateral_deposit: "/lending/borrow/collateral/deposit/prepare",
    collateral_withdraw: "/lending/borrow/collateral/withdraw/prepare",
  } as const;
  const { ff, c } = client(Object.fromEntries(Object.values(paths).map((p) => [`POST ${B}${p}`, () => fx("borrow-prepare")])));
  for (const [kind, path] of Object.entries(paths)) {
    const r = await c.prepare(kind as keyof typeof paths, { marketContract: MARKET, authMethod: "wallet", borrowAmount: "1" });
    const req = last(ff);
    assert.equal(req.method, "POST");
    assert.equal(new URL(req.url).pathname, `/v1${path}`);
    assert.equal(req.headers.get("x-api-key"), "tk_test");
    const body = await req.clone().json();
    assert.equal(body.authMethod, "universal"); // always overridden
    assert.equal(body.marketContract, MARKET);
    assert.equal(r.transactions[0]!.receiverId, "v2_1.omni.hot.tg");
    assert.equal(r.simulation!.estimatedGasCost, "90000000000000");
  }
});

test("withdrawPrepare posts the body", async () => {
  const { ff, c } = client({ [`POST ${B}/bridge/withdraw/prepare`]: () => ({ transactions: [] }) });
  await c.withdrawPrepare({ accountId: ACCT, amount: "1" });
  assert.equal(last(ff).method, "POST");
  assert.deepEqual(await last(ff).clone().json(), { accountId: ACCT, amount: "1" });
});

test("submit: 200 maps outcome and tx hashes; wait=15s, Idempotency-Key and body", async () => {
  const { ff, c } = client({ [`POST ${B}/relay/submissions`]: () => fx("submission-200") });
  const r = await c.submit({ kind: "ua_execute", payload: "e30=", storageDepositContracts: ["a.near"] }, "idem-1");
  assert.deepEqual(r, {
    id: "018f3c2a-0000-7000-8000-000000000001", outcome: "succeeded",
    txHashes: ["3xK9WgB1r7YQfV2mZpL4NcTd8sHj5EaXu6ByRnQwPvKt", "9pQ4TnR8vLcW2ZmYb6XsHd3JgEa5FuKyNo1BrVtQwMxP"],
  });
  const req = last(ff);
  assert.equal(req.method, "POST");
  assert.equal(new URL(req.url).searchParams.get("wait"), "15s");
  assert.equal(req.headers.get("idempotency-key"), "idem-1");
  assert.equal(req.headers.get("x-api-key"), "tk_test");
  assert.deepEqual(await req.clone().json(), { kind: "ua_execute", payload: "e30=", storage_deposit_contracts: ["a.near"] });
});

test("submit: HTTP 202 maps to pending and the same idempotency key is passed on every retry", async () => {
  const { ff, c } = client({
    [`POST ${B}/relay/submissions`]: () => Response.json(fx("submission-202"), { status: 202, headers: { location: "/v1/relay/submissions/x" } }),
  });
  const a = await c.submit({ kind: "ua_execute", payload: "e30=" }, "idem-same");
  const b = await c.submit({ kind: "ua_execute", payload: "e30=" }, "idem-same");
  assert.equal(a.outcome, "pending");
  assert.deepEqual(b, a);
  assert.deepEqual(ff.calls.map((r) => r.headers.get("idempotency-key")), ["idem-same", "idem-same"]);
});

test("submit: 202 is pending even if the body claims a terminal outcome", async () => {
  const { c } = client({ [`POST ${B}/relay/submissions`]: () => Response.json({ ...fx("submission-200"), outcome: "succeeded" }, { status: 202 }) });
  assert.equal((await c.submit({ kind: "ua_create", payload: "e30=" }, "k")).outcome, "pending");
});

test("submit: unknown outcome from provider is provider_unavailable", async () => {
  const { c } = client({ [`POST ${B}/relay/submissions`]: () => ({ ...fx("submission-200"), outcome: "weird" }) });
  await assert.rejects(c.submit({ kind: "ua_create", payload: "e30=" }, "k"), { code: "provider_unavailable", status: 502 });
});

test("uaDerive reports exists from the account state read; 404 means not yet created", async () => {
  const mk = (stateStatus: number) => client({
    [`GET ${B}/relay/universal-account`]: () => fx("ua-derive"),
    [`GET ${B}/relay/accounts/${ACCT}/universal-account`]: () =>
      stateStatus === 200 ? fx("ua-state") : Response.json({ title: "Not Found", status: 404 }, { status: 404 }),
  }).c;
  assert.deepEqual(await mk(200).uaDerive(G), { accountId: ACCT, exists: true });
  assert.deepEqual(await mk(404).uaDerive(G), { accountId: ACCT, exists: false });
});

test("provider 5xx and timeouts surface as provider_unavailable naming templar", async () => {
  const { c } = client({ [`GET ${B}/markets`]: () => new Response("boom", { status: 503 }) });
  await assert.rejects(c.markets(), (e: any) => e.status === 502 && e.code === "provider_unavailable" && e.details.provider === "templar");
});

test("without an API key public reads work, and accounts and transactions are 503 provider_not_configured", async () => {
  const ff = fakeFetch({ [`GET ${B}/markets`]: () => fx("markets") });
  const c = new TemplarClient({ ...cfg, templarApiKey: undefined }, ff);
  assert.ok((await c.markets()).length > 0);
  const refused = { status: 503, code: "provider_not_configured" };
  await assert.rejects(c.uaDerive(G), refused);
  await assert.rejects(c.uaConfig(), refused);
  await assert.rejects(c.prepare("borrow", {}), refused);
  await assert.rejects(c.submit({ kind: "ua_create", payload: "x" }, "key"), refused);
  assert.equal(ff.calls.length, 1); // refused before any request
});

test("prices maps templar ids to registry ids with exact decimal usd", async () => {
  const { c } = client({ [`GET ${B}/prices`]: () => fx("prices") });
  const m = await c.prices([JAAA, USDC, "stellar:CUNKNOWN"]);
  assert.deepEqual([...m.keys()].sort(), [JAAA, USDC].sort());
  const q = m.get(JAAA)!;
  assert.equal(q.usd, "1.0234");
  assert.equal(q.source, "templar:pyth");
  assert.equal(q.at.toISOString(), new Date(1792613300 * 1000).toISOString());
  assert.equal(m.get(USDC)!.usd, "1");
});

test("positions source: not-yet-created universal account yields no positions", async () => {
  const { ff, c } = client({
    [`GET ${B}/relay/universal-account`]: () => fx("ua-derive"),
    [`GET ${B}/relay/accounts/${ACCT}/universal-account`]: () => Response.json({}, { status: 404 }),
  });
  assert.deepEqual(await new TemplarPositionsSource(c).positions(G), []);
  assert.ok(!ff.calls.some((r) => r.url.includes("/positions")));
});

test("positions source maps borrow positions to registry ids", async () => {
  const { c } = client({
    [`GET ${B}/relay/universal-account`]: () => fx("ua-derive"),
    [`GET ${B}/relay/accounts/${ACCT}/universal-account`]: () => fx("ua-state"),
    [`GET ${B}/accounts/${ACCT}/positions`]: () => fx("positions"),
  });
  assert.deepEqual(await new TemplarPositionsSource(c).positions(G), [{
    marketId: MARKET, collateralAssetId: JAAA, collateral: { amount: "100000000000000000000", decimals: 18 },
    debtAssetId: USDC, debt: { amount: "7031840", decimals: 7 },
  }]);
});

test("positions source: provider failure is a 502 AppError, never a raw Error", async () => {
  const { c } = client({ [`GET ${B}/relay/universal-account`]: () => new Response("x", { status: 500 }) });
  await assert.rejects(new TemplarPositionsSource(c).positions(G), { status: 502, code: "provider_unavailable" });
});

test("borrowOptions: markets with the asset as collateral and Stellar USDC as borrow asset", async () => {
  const { c } = client({ [`GET ${B}/markets`]: () => fx("markets") });
  const o = await c.borrowOptions(JAAA, 5n);
  assert.deepEqual(o, [{
    provider: "templar", marketId: MARKET, maxBorrow: 1289599991520n, aprPct: "8.13",
    liquidationRatio: "1.05", availableLiquidity: 1289599991520n,
  }]);
  assert.deepEqual(await c.borrowOptions(USDC, 5n), []);
});

const mainnetApp = (routes: Parameters<typeof fakeFetch>[0], withKey = true) => {
  const ff = fakeFetch(routes);
  const config = withKey ? cfg : { ...cfg, templarApiKey: undefined };
  return testApp({ config, fetch: ff, clients: { templar: new TemplarClient(config, ff) } });
};

test("GET /v1/lending/markets shows exact ratios, apr, state and caps", async () => {
  const app = await mainnetApp({ [`GET ${B}/markets`]: () => fx("markets"), [`GET ${B}/bridge/tokens`]: () => fx("bridge-tokens") });
  const res = await app.inject({ method: "GET", url: "/v1/lending/markets" });
  assert.equal(res.statusCode, 200);
  const { markets } = res.json();
  assert.equal(markets.length, 2);
  const m = markets.find((x: any) => x.marketId === MARKET);
  assert.deepEqual(m, {
    provider: "templar", marketId: MARKET, collateralAssetId: JAAA, borrowAssetId: USDC,
    maintenanceRatio: "1.07", liquidationRatio: "1.05", borrowAprPct: "8.13",
    availableLiquidity: "1289599991520", minBorrow: "10000000",
    oracle: { accountId: "lst.oracle.tmplr.near", kind: "lst" }, state: "unverified",
    borrowingOpen: true, collateralBridge: { via: "hot", withdrawFee: "0", minDeposit: "1", minWithdraw: "1" }, borrowBridge: { via: "templar", withdrawFee: "0", minDeposit: "100000", minWithdraw: "1" },
  });
  const x = markets.find((y: any) => y.marketId === "ixlm-ixlmusdc-1.v1.tmplr.near");
  assert.equal(x.collateralAssetId, null); // unmapped collateral
  assert.equal(x.state, "unverified");
  assert.equal(x.liquidationRatio, "1.2"); // 38-digit ratio rounded exactly to 6 places
  assert.equal(x.borrowAprPct, "0.000012"); // 1.2e-7 expanded without floats
  assert.equal(x.minBorrow, null);
});

test("without a templar key markets are listed with borrowing closed, and lending is 503", async () => {
  const app = await mainnetApp({ [`GET ${B}/markets`]: () => fx("markets") }, false);
  const res = await app.inject({ method: "GET", url: "/v1/lending/markets" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().markets.length, 2);
  assert.equal(res.json().borrowingOpen, false);
  const start = await app.inject({ method: "POST", url: "/v1/lending/repay", payload: { address: G, marketId: MARKET, amount: "1" } });
  assert.deepEqual([start.statusCode, start.json().error.code], [503, "provider_not_configured"]);
});

test("borrowing is open with a key, and closed in view-only mode", async () => {
  for (const [viewOnlyAddress, open] of [[undefined, true], [G, false]] as const) {
    const config = { ...cfg, viewOnlyAddress };
    const ff = fakeFetch({ [`GET ${B}/markets`]: () => fx("markets") });
    const app = await testApp({ config, fetch: ff, clients: { templar: new TemplarClient(config, ff) } });
    assert.equal((await app.inject("/v1/lending/markets")).json().borrowingOpen, open);
  }
});

test("GET /v1/lending/markets upstream failure is 502 provider_unavailable", async () => {
  const app = await mainnetApp({ [`GET ${B}/markets`]: () => new Response("x", { status: 500 }) });
  const res = await app.inject({ method: "GET", url: "/v1/lending/markets" });
  assert.equal(res.statusCode, 502);
  assert.equal(res.json().error.code, "provider_unavailable");
});

test("submit uses a client timeout above the relayer wait (30s vs 15s); reads keep the default", async () => {
  const spy = mock.method(AbortSignal, "timeout");
  try {
    const { c } = client({
      [`POST ${B}/relay/submissions`]: () => fx("submission-200"),
      [`GET ${B}/markets`]: () => fx("markets"),
    });
    await c.submit({ kind: "ua_execute", payload: "e30=" }, "k");
    await c.markets();
    assert.deepEqual(spy.mock.calls.map((x) => x.arguments[0]), [30000, 10000]);
  } finally { spy.mock.restore(); }
});

test("submit: relayer 422 PolicyRejected returns outcome rejected instead of throwing", async () => {
  const body = { type: "x", title: "Relay Policy Rejected", status: 422, detail: "1 of 2 actions is not sponsored",
    rejections: [{ action_index: 1, contract: "unknown.near", method: "m", reason: "contract_not_sponsored" }] };
  const { c } = client({ [`POST ${B}/relay/submissions`]: () => Response.json(body, { status: 422 }) });
  const r = await c.submit({ kind: "ua_execute", payload: "e30=" }, "k");
  assert.equal(r.outcome, "rejected");
  assert.deepEqual(r.txHashes, []);
  assert.equal(r.detail, body.detail);
  assert.equal((r.rejections as unknown[]).length, 1);
  const withId = client({ [`POST ${B}/relay/submissions`]: () => Response.json({ ...body, id: "sid" }, { status: 422 }) }).c;
  assert.equal((await withId.submit({ kind: "ua_execute", payload: "e30=" }, "k")).id, "sid");
});

test("borrowOptions maxBorrow is min(per-borrow cap, availableLiquidity)", async () => {
  const m = fx("markets");
  m.data[0].borrowLiquidity.maxBorrowLimit = "100";
  const { c } = client({ [`GET ${B}/markets`]: () => m });
  assert.equal((await c.borrowOptions(JAAA, 1n))[0]!.maxBorrow, 100n);
  m.data[0].borrowLiquidity.maxBorrowLimit = "99999999999999999";
  assert.equal((await c.borrowOptions(JAAA, 1n))[0]!.maxBorrow, 1289599991520n);
});

for (const status of [401, 429, 404]) {
  test(`positions source: provider ${status} on the positions read is 502 provider_unavailable`, async () => {
    const { c } = client({
      [`GET ${B}/relay/universal-account`]: () => fx("ua-derive"),
      [`GET ${B}/relay/accounts/${ACCT}/universal-account`]: () => fx("ua-state"),
      [`GET ${B}/accounts/${ACCT}/positions`]: () => Response.json({}, { status }),
    });
    await assert.rejects(new TemplarPositionsSource(c).positions(G),
      (e: any) => e instanceof AppError && e.status === 502 && e.code === "provider_unavailable" && (e.details as any).provider === "templar");
  });
}

test("positions source: 401 on UA derive is 502 provider_unavailable", async () => {
  const { c } = client({ [`GET ${B}/relay/universal-account`]: () => Response.json({}, { status: 401 }) });
  await assert.rejects(new TemplarPositionsSource(c).positions(G), { status: 502, code: "provider_unavailable" });
});

test("positions source: non-empty unavailable is 502 listing what was unavailable", async () => {
  const p = fx("positions");
  p.data.unavailable = [{ marketId: MARKET, side: "borrow" }];
  const { c } = client({
    [`GET ${B}/relay/universal-account`]: () => fx("ua-derive"),
    [`GET ${B}/relay/accounts/${ACCT}/universal-account`]: () => fx("ua-state"),
    [`GET ${B}/accounts/${ACCT}/positions`]: () => p,
  });
  await assert.rejects(new TemplarPositionsSource(c).positions(G),
    (e: any) => e.status === 502 && e.code === "provider_unavailable" && e.details.unavailable[0].marketId === MARKET);
});

test("positions source: position on an unmapped asset is 502 listing the unmapped assets", async () => {
  const p = fx("positions");
  p.data.borrowPositions[0].collateralAssetId = "nep141:unknown.near";
  const { c } = client({
    [`GET ${B}/relay/universal-account`]: () => fx("ua-derive"),
    [`GET ${B}/relay/accounts/${ACCT}/universal-account`]: () => fx("ua-state"),
    [`GET ${B}/accounts/${ACCT}/positions`]: () => p,
  });
  await assert.rejects(new TemplarPositionsSource(c).positions(G),
    (e: any) => e.status === 502 && e.code === "provider_unavailable" && e.details.unmapped[0].collateralAssetId === "nep141:unknown.near");
});

test("GET /v1/lending/markets: a non-not-found registry error is not swallowed", async () => {
  const { registry } = await import("../src/registry/service.ts");
  const app = await mainnetApp({ [`GET ${B}/markets`]: () => fx("markets") });
  const m = mock.method(registry, "get", async () => { throw new Error("db down"); });
  try {
    const res = await app.inject({ method: "GET", url: "/v1/lending/markets" });
    assert.equal(res.statusCode, 500);
  } finally { m.mock.restore(); }
});

// ---- final review: network gating (#1), asset table (#4), malformed market (#7), provider 401/403 (#10) ----

test("on testnet every Templar lending route is 400 network_unsupported, even with a templar client wired", async () => {
  const testnet: Config = { ...testConfig, templarApiKey: "tk_test" };
  const ff = fakeFetch({ [`GET ${B}/markets`]: () => fx("markets") });
  const app = await testApp({ config: testnet, fetch: ff, clients: { templar: new TemplarClient(testnet, ff) } });
  const id = "00000000-0000-4000-8000-000000000000";
  const body = { address: G, marketId: MARKET, amount: "1" };
  const reqs = [
    { method: "GET", url: "/v1/lending/markets" },
    { method: "POST", url: "/v1/lending/account", payload: { address: G } },
    { method: "POST", url: "/v1/lending/deposit", payload: body },
    { method: "POST", url: "/v1/lending/borrow", payload: { ...body, borrowAmount: "1" } },
    { method: "POST", url: "/v1/flows/" + id + "/refresh", payload: {} },
    { method: "POST", url: "/v1/flows/" + id + "/sign", payload: { signature: "x" } },
  ] as const;
  for (const r of reqs) {
    const res = await app.inject(r as any);
    assert.equal(res.statusCode, 400, `${r.url}: ${res.body}`);
    assert.equal(res.json().error.code, "network_unsupported");
    assert.match(res.json().error.message, /mainnet-only/);
  }
  const app2 = await testApp({ config: testnet, fetch: ff, clients: { templar: new TemplarClient(testnet, ff) } }); // fresh 5/min budget
  for (const t of ["repay", "withdraw"]) {
    const res = await app2.inject({ method: "POST", url: `/v1/lending/${t}`, payload: body });
    assert.equal(res.json().error.code, "network_unsupported");
  }
  assert.equal(ff.calls.length, 0);
});

test("createClients wires Templar (and its price/borrow/positions sources) only on mainnet", async () => {
  const { createClients } = await import("../src/app.ts");
  const db = undefined as never;
  const t = createClients({ ...testConfig, templarApiKey: "tk" }, fakeFetch({}), db);
  assert.equal(t.templar, undefined);
  assert.equal(t.prices, undefined);
  assert.equal(t.borrow, undefined);
  assert.equal(t.positions, undefined);
  assert.ok(t.stellar && t.soroswap);
  const m = createClients({ ...cfg }, fakeFetch({}), db);
  assert.ok(m.templar && m.prices && m.borrow && m.positions);
  const noKey = createClients({ ...cfg, templarApiKey: undefined }, fakeFetch({}), db);
  assert.ok(noKey.templar && noKey.prices);
  assert.equal(noKey.borrow, undefined); // would promise something only a key can deliver
  assert.deepEqual([m.positions!.providers, noKey.positions!.providers], [["templar", "xoxno"], ["xoxno"]]);
});

test("ASSET_TABLE maps USTRY, CETES and deJTRSY to their Templar ids with registry decimals", async () => {
  const { byTemplar } = await import("../src/providers/templar.ts");
  const { SEED_ASSETS } = await import("../src/registry/seed.ts");
  const ids: Record<string, string> = {
    USTRY: "nep245:v2_1.omni.hot.tg:1100_111bzQBB5yT2A5maKJqJQsuNg7BA6VG4S4ZATpqmKYLwYBsfEfh6e",
    CETES: "nep245:v2_1.omni.hot.tg:1100_111bzQBB5uBD3Wrr7pthp8XhJsreEcwTVnmjQ1wpbzkvHLEQf3ygS",
    deJTRSY: "nep245:v2_1.omni.hot.tg:1100_111bzQBB5y5yhcUCbDKaCx4zNjEHQbwLAdvwucCecVzC5Ub7uNKEb",
  };
  for (const [code, tid] of Object.entries(ids)) {
    const seed = SEED_ASSETS.find((a) => a.code === code)!;
    for (const id of [tid, `nep245:intents.near:${tid}`]) {
      const row = byTemplar(id);
      assert.equal(row?.registryId, seed.id, code);
      assert.equal(row?.decimals, seed.decimals, code);
    }
  }
});

test("GET /v1/lending/markets skips one malformed market and still returns the others", async () => {
  const good = fx("markets");
  const bad = { ...good.data[1], marketId: "broken", configuration: { borrow_mcr_maintenance: 1.2 } };
  const app = await mainnetApp({ [`GET ${B}/markets`]: () => ({ ...good, data: [good.data[0], bad] }) });
  const res = await app.inject({ method: "GET", url: "/v1/lending/markets" });
  assert.equal(res.statusCode, 200, res.body);
  assert.deepEqual(res.json().markets.map((m: any) => m.marketId), [MARKET]);
});

test("a provider 401/403 is 502 provider_unavailable (our misconfiguration), not a client error", async () => {
  for (const status of [401, 403]) {
    const app = await mainnetApp({ [`GET ${B}/markets`]: () => new Response("{}", { status }) });
    const res = await app.inject({ method: "GET", url: "/v1/lending/markets" });
    assert.equal(res.statusCode, 502);
    assert.equal(res.json().error.code, "provider_unavailable");
    assert.equal(res.json().error.details.status, status);
  }
});
