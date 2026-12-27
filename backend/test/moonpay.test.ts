import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Keypair } from "@stellar/stellar-sdk";
import { ConfigError, loadConfig } from "../src/config.ts";
import { users } from "../src/db/schema.ts";
import { AppError } from "../src/errors.ts";
import { MoonPayClient, canonicalIp } from "../src/providers/moonpay.ts";
import type { PrivyClient } from "../src/providers/privy.ts";
import { StellarClient } from "../src/stellar/client.ts";
import { fakeFetch, testApp, testConfig, testDb } from "./helpers.ts";

const USDC_ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const LIST = "GET https://api.moonpay.com/v3/currencies";
const currency = (code: string, minBuyAmount: number, over = {}) => ({ code, minBuyAmount, isSuspended: false, metadata: { networkCode: "stellar" }, ...over });
const hmac = (text: string) => createHmac("sha256", "sk_live_s").update(text).digest("base64");

async function world(o: { usdc?: boolean; list?: object[] } = {}) {
  const address = Keypair.random().publicKey();
  const config = { ...testConfig, network: "mainnet" as const, trustProxy: true, corsOrigins: ["https://www.example.com", "http://localhost:3001"] };
  const f = fakeFetch({
    [LIST]: () => o.list ?? [currency("xlm", 43.43), currency("usdc_xlm", 5.01), currency("usdc", 5)],
    [`GET ${config.horizonUrl}/accounts/${address}`]: () => ({ id: address, sequence: "1", balances: [
      { asset_type: "native", balance: "5" },
      ...(o.usdc ? [{ asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC_ISSUER, balance: "0", is_authorized: true }] : []),
    ] }),
  });
  const db = await testDb();
  const [user] = await db.insert(users).values({ privyUserId: "u", walletId: "w", address }).returning();
  const privy = { authenticate: async (h?: string) => {
    if (!h) throw new AppError(401, "unauthorized", "no token");
    return h;
  } } as unknown as PrivyClient;
  const moonpay = new MoonPayClient("mainnet", { publishable: "pk_live_p", secret: "sk_live_s" }, f);
  const app = await testApp({ db, config, fetch: f, clients: { privy, moonpay, stellar: new StellarClient(config, f) } });
  const buy = (code: string, headers: Record<string, string> = {}) =>
    app.inject({ method: "POST", url: "/v1/me/purchase", headers: { authorization: "u", "x-forwarded-for": "203.0.113.42", ...headers }, payload: { code } });
  return { app, buy, address, user: user!, f };
}

test("the payment page is signed, bound to the user's wallet and IP address, and leads back to our own site", async () => {
  const w = await world({ usdc: true });
  const url = new URL((await w.buy("USDC", { origin: "https://www.example.com" })).json().url);
  assert.equal(url.origin, "https://buy.moonpay.com");
  const q = Object.fromEntries(url.searchParams);
  assert.deepEqual(q, {
    apiKey: "pk_live_p", currencyCode: "usdc_xlm", walletAddress: w.address, externalCustomerId: w.user.id,
    redirectURL: "https://www.example.com/wallet", allowedIpAddress: hmac("203.0.113.42"), signature: q.signature,
  });
  const [signed] = url.search.split("&signature=");
  assert.equal(q.signature, hmac(signed!));
  for (const origin of ["https://evil.example", "http://localhost:3001"])
    assert.equal(new URL((await w.buy("USDC", { origin })).json().url).searchParams.has("redirectURL"), false, origin);
});

test("MoonPay's own signing example gives the signature it publishes", () => {
  const c = new MoonPayClient("testnet", { publishable: "pk_test_DocsVector00", secret: "sk_test_DocsVector00" }, fakeFetch({}));
  assert.equal((c as any).hmac("?apiKey=pk_test_DocsVector00&currencyCode=eth&walletAddress=0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe"),
    "oIJxSghyzll/BLhUFdQZhkxf7DAS8REFaWr/ibO+K8Q=");
  assert.match(c.checkoutUrl({ code: "XLM", address: "G", customerId: "1", ip: "1.2.3.4" }), /^https:\/\/buy-sandbox\.moonpay\.com\/\?/);
});

test("USDC is refused until the wallet can receive it; XLM never is", async () => {
  const w = await world();
  assert.equal((await w.buy("USDC")).json().error.code, "usdc_not_ready");
  assert.equal((await w.buy("XLM")).statusCode, 200);
  assert.equal((await w.app.inject({ method: "POST", url: "/v1/me/purchase", payload: { code: "XLM" } })).statusCode, 401);
  assert.equal((await w.buy("BTC")).statusCode, 400);
});

test("only what MoonPay sells on Stellar right now is offered, with its minimum", async () => {
  const w = await world();
  const get = async (app = w.app) => (await app.inject({ url: "/v1/purchases" })).json();
  assert.deepEqual(await get(), { provider: "moonpay", options: [{ code: "USDC", min: "50100000", decimals: 7 }, { code: "XLM", min: "434300000", decimals: 7 }] });
  await get();
  assert.equal(w.f.calls.length, 1); // cached
  const paused = await world({ usdc: true, list: [currency("xlm", 1), currency("usdc_xlm", 5, { isSuspended: true })] });
  assert.deepEqual((await get(paused.app)).options.map((x: any) => x.code), ["XLM"]);
  assert.equal((await paused.buy("USDC")).json().error.code, "purchase_unavailable");
  const off = await testApp();
  assert.deepEqual(await get(off), { provider: null, options: [] });
});

test("IP addresses are written the way MoonPay compares them", () => {
  assert.equal(canonicalIp("::ffff:203.0.113.42"), "203.0.113.42");
  assert.equal(canonicalIp("2001:0DB8:0000:0000:0000:0000:0000:0001"), "2001:db8::1");
  assert.throws(() => canonicalIp("unknown"));
});

test("live keys belong to mainnet and test keys to testnet, always as a pair", () => {
  const load = (network: string, p?: string, s?: string) => loadConfig({ NETWORK: network, DATABASE_URL: "x", USDC_TESTNET_CONTRACT: testConfig.usdcTestnetContract, MOONPAY_PUBLISHABLE_KEY: p, MOONPAY_SECRET_KEY: s }).moonpay;
  assert.equal(load("mainnet"), undefined);
  assert.deepEqual(load("mainnet", "pk_live_a", "sk_live_b"), { publishable: "pk_live_a", secret: "sk_live_b" });
  for (const [n, p, s] of [["mainnet", "pk_test_a", "sk_test_b"], ["testnet", "pk_live_a", "sk_live_b"], ["mainnet", "pk_live_a", undefined], ["mainnet", "sk_live_b", "pk_live_a"]] as const)
    assert.throws(() => load(n, p, s), (e: any) => e instanceof ConfigError && !/pk_live_a|sk_live_b|sk_test_b/.test(e.message));
});
