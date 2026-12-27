import { test } from "node:test";
import assert from "node:assert/strict";
import { Account, Asset, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { eq } from "drizzle-orm";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { loadConfig } from "../src/config.ts";
import { users } from "../src/db/schema.ts";
import { PrivyClient } from "../src/providers/privy.ts";
import { TESTNET_USDC_ISSUER } from "../src/registry/seed.ts";
import { sacAddress } from "../src/stellar/assets.ts";
import { StellarClient } from "../src/stellar/client.ts";
import { fakeFetch, testApp, testConfig, testDb } from "./helpers.ts";

const APP = "app1";
const JWKS = `GET https://auth.privy.io/api/v1/apps/${APP}/jwks.json`;
const CREATE = "POST https://api.privy.io/v1/wallets";
const { privateKey, publicKey } = await generateKeyPair("ES256");
const jwk = { ...(await exportJWK(publicKey)), kid: "k", alg: "ES256", use: "sig" };
const db = await testDb(); // shared: every test uses its own Privy user

const token = (sub: string, o: { aud?: string; iss?: string; exp?: string | number; key?: CryptoKey } = {}) =>
  new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: "k" }).setSubject(sub).setIssuer(o.iss ?? "privy.io")
    .setAudience(o.aud ?? APP).setIssuedAt().setExpirationTime(o.exp ?? "1h").sign(o.key ?? privateKey);

/** Fake Privy that, like the real one, refuses a second wallet with the same external_id. */
function privy(over: Parameters<typeof fakeFetch>[0] = {}) {
  const wallets = new Map<string, object>();
  const bodies: any[] = [];
  const inner = fakeFetch({ [JWKS]: () => ({ keys: [jwk] }), ...over });
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    if (over[`${req.method} ${req.url}`] || !req.url.startsWith("https://api.privy.io/")) return inner(input, init);
    assert.equal(req.headers.get("authorization"), `Basic ${Buffer.from(`${APP}:shh`).toString("base64")}`);
    assert.equal(req.headers.get("privy-app-id"), APP);
    if (req.method === "GET") {
      const w = wallets.get(req.url.split("/ext_wal_")[1]!);
      return w ? Response.json(w) : Response.json({ error: "not found" }, { status: 404 });
    }
    const body: any = await req.json();
    bodies.push(body);
    if (wallets.has(body.external_id)) return Response.json({ error: "duplicate" }, { status: 400 });
    const w = { id: `w-${body.external_id}`, address: Keypair.random().publicKey(), chain_type: body.chain_type, external_id: body.external_id };
    wallets.set(body.external_id, w);
    return Response.json(w);
  }) as typeof fetch;
  return { fetchFn, wallets, bodies };
}
const appWith = (fetchFn: typeof fetch) => testApp({ db, clients: { privy: new PrivyClient(APP, "shh", fetchFn) } });
const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const signUp = (app: Awaited<ReturnType<typeof testApp>>, t: string) =>
  app.inject({ method: "POST", url: "/v1/me/wallet", headers: auth(t) });

test("sign-up creates one user-owned Stellar wallet and returns the same one on every login", async () => {
  const p = privy();
  const app = await appWith(p.fetchFn);
  const t = await token("did:privy:alice");
  const before = await app.inject({ method: "GET", url: "/v1/me", headers: auth(t) });
  assert.equal(before.statusCode, 404);
  assert.equal(before.json().error.code, "user_not_found");
  const first = await signUp(app, t);
  assert.equal(first.statusCode, 200, first.body);
  assert.deepEqual((await signUp(app, t)).json(), first.json());
  assert.deepEqual((await app.inject({ method: "GET", url: "/v1/me", headers: auth(t) })).json(), first.json());
  // owned by the user, and no additional signer that would let the backend sign
  assert.deepEqual(p.bodies, [{ chain_type: "stellar", owner: { user_id: "did:privy:alice" }, external_id: "userelic-alice" }]);
  await app.close();
});

test("concurrent sign-ups end with one wallet and one row; different users get different wallets", async () => {
  const p = privy();
  const app = await appWith(p.fetchFn);
  const t = await token("did:privy:bob");
  const all = await Promise.all(Array.from({ length: 5 }, () => signUp(app, t)));
  assert.deepEqual(all.map((r) => r.statusCode), [200, 200, 200, 200, 200]);
  assert.equal(new Set(all.map((r) => r.json().wallet.address)).size, 1);
  assert.equal(p.wallets.size, 1);
  assert.equal((await db.select().from(users)).filter((u) => u.privyUserId === "did:privy:bob").length, 1);
  const other = await signUp(app, await token("did:privy:carol"));
  assert.notEqual(other.json().wallet.address, all[0]!.json().wallet.address);
  await app.close();
});

test("a wallet whose create response was lost is recovered, not duplicated", async () => {
  const p = privy();
  let lose = true;
  const app = await appWith((async (input: any, init?: any) => {
    const res = await p.fetchFn(input, init);
    if (lose && init?.method === "POST") { lose = false; throw new TypeError("socket closed"); }
    return res;
  }) as typeof fetch);
  const t = await token("did:privy:dave");
  assert.equal((await signUp(app, t)).statusCode, 502);
  const retry = await signUp(app, t);
  assert.equal(retry.statusCode, 200, retry.body);
  assert.equal(p.wallets.size, 1);
  await app.close();
});

test("missing, forged, expired and foreign tokens are 401 and create nothing", async () => {
  const p = privy();
  const app = await appWith(p.fetchFn);
  const sub = "did:privy:eve";
  const bad = [
    await token(sub, { key: (await generateKeyPair("ES256")).privateKey }),
    await token(sub, { exp: Math.floor(Date.now() / 1000) - 60 }),
    await token(sub, { aud: "other-app" }),
    await token(sub, { iss: "evil.example" }),
    await token("eve"),
    "garbage",
  ];
  for (const t of bad) assert.equal((await signUp(app, t)).statusCode, 401, t);
  const none = await app.inject({ method: "POST", url: "/v1/me/wallet" });
  assert.equal(none.json().error.code, "unauthorized");
  assert.equal(p.bodies.length, 0);
  await app.close();
});

test("Privy failures are 5xx, never a bad-token error, and store no user", async () => {
  const t = await token("did:privy:frank");
  const cases: [Parameters<typeof fakeFetch>[0], string][] = [
    [{ [JWKS]: () => new Response("", { status: 500 }) }, "provider_unavailable"],
    [{ [CREATE]: () => new Response("{}", { status: 422 }) }, "wallet_creation_failed"],
    [{ [CREATE]: () => ({ id: "w", address: "0xabc", chain_type: "ethereum" }) }, "provider_unavailable"],
  ];
  for (const [over, code] of cases) {
    const app = await appWith(privy(over).fetchFn);
    const r = await signUp(app, t);
    assert.equal(r.statusCode, 502, r.body);
    assert.equal(r.json().error.code, code);
    await app.close();
  }
  assert.equal((await db.select().from(users)).filter((u) => u.privyUserId === "did:privy:frank").length, 0);
});

test("Privy settings: 503 when absent, and both must be set together", async () => {
  const app = await testApp({ db });
  const r = await app.inject({ method: "GET", url: "/v1/me" });
  assert.equal(r.statusCode, 503);
  assert.equal(r.json().error.code, "provider_not_configured");
  await app.close();
  const env = { NETWORK: "testnet", DATABASE_URL: "postgres://x" };
  assert.throws(() => loadConfig({ ...env, PRIVY_APP_ID: "a" }), /PRIVY_APP_SECRET/);
  assert.equal(loadConfig({ ...env, PRIVY_APP_ID: "a", PRIVY_APP_SECRET: "b" }).privyAppId, "a");
});

test("USDC setup: refused until the wallet is open, one trustline to sign, then ready", async () => {
  const config = { ...testConfig, usdcTestnetContract: sacAddress("USDC", TESTNET_USDC_ISSUER, "testnet") };
  const key = Keypair.random(); // stands in for the user's Privy wallet
  const line = { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: TESTNET_USDC_ISSUER, balance: "0.0000000", is_authorized: true };
  const chain = { exists: false, lines: [] as object[] };
  const p = privy();
  const own = await testDb();
  const f = fakeFetch({
    [`GET ${config.horizonUrl}/accounts/${key.publicKey()}`]: () => chain.exists
      ? { sequence: "7", subentry_count: chain.lines.length, balances: [...chain.lines, { asset_type: "native", balance: "2.5" }] }
      : new Response("{}", { status: 404 }),
    "POST https://soroban-testnet.stellar.org/": () => { chain.lines = [line]; return { result: { status: "SUCCESS", ledger: 1 } }; },
  });
  const app = await testApp({ db: own, config, clients: { privy: new PrivyClient(APP, "shh", p.fetchFn), stellar: new StellarClient(config, f, { pollIntervalMs: 0 }) } });
  const headers = auth(await token("did:privy:gina"));
  const post = (url: string, payload?: object) => app.inject({ method: "POST", url, headers, ...(payload ? { payload } : {}) });
  assert.equal((await post("/v1/me/wallet/usdc")).json().error.code, "user_not_found");
  await post("/v1/me/wallet");
  await own.update(users).set({ address: key.publicKey() }).where(eq(users.privyUserId, "did:privy:gina"));
  assert.equal((await post("/v1/me/wallet/usdc")).json().error.code, "wallet_not_active");
  assert.equal((await post("/v1/me/wallet")).json().wallet.status, "unfunded");
  chain.exists = true; // the user sent XLM to the address
  assert.equal((await post("/v1/me/wallet")).json().wallet.status, "active");
  const missing = (await post("/v1/me/wallet/setup")).json();
  assert.deepEqual([missing.missing, missing.signing], ["25000000", []]);
  const setup = (await post("/v1/me/wallet/usdc")).json();
  assert.equal(setup.ready, false);
  const tx: any = TransactionBuilder.fromXDR(setup.signing[0].xdr, Networks.TESTNET);
  assert.equal(tx.source, key.publicKey());
  assert.deepEqual(tx.operations.map((o: any) => [o.type, o.line.code, o.line.issuer]), [["changeTrust", "USDC", TESTNET_USDC_ISSUER]]);
  // anything other than that trustline is refused before it reaches the network
  const other = new TransactionBuilder(new Account(key.publicKey(), "7"), { fee: "100", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: TESTNET_USDC_ISSUER, asset: Asset.native(), amount: "1" })).setTimeout(60).build();
  other.sign(key);
  assert.equal((await post("/v1/me/wallet/usdc/submit", { signedXdr: other.toXDR() })).json().error.code, "unexpected_transaction");
  tx.sign(key);
  const done = await post("/v1/me/wallet/usdc/submit", { signedXdr: tx.toXDR() });
  assert.equal(done.json().transaction.status, "succeeded", done.body);
  assert.deepEqual((await post("/v1/me/wallet/usdc")).json(), { ready: true, signing: [] });
  assert.equal((await app.inject({ method: "POST", url: "/v1/me/wallet/usdc" })).statusCode, 401);
  await app.close();
});

test("wallet status: activating while the platform can pay, unfunded when it cannot, activating once a payment is sent", async () => {
  const p = privy();
  const funder = { stalled: false };
  const app = await testApp({ db, funder, config: { ...testConfig, funderSecretKey: Keypair.random().secret() }, clients: { privy: new PrivyClient(APP, "shh", p.fetchFn) } });
  const headers = auth(await token("did:privy:hana"));
  const status = async () => (await app.inject({ method: "POST", url: "/v1/me/wallet", headers })).json().wallet.status;
  assert.equal(await status(), "activating");
  funder.stalled = true;
  assert.equal(await status(), "unfunded");
  await db.update(users).set({ fundingHash: "h", fundingStroops: "25000000" }).where(eq(users.privyUserId, "did:privy:hana"));
  assert.equal(await status(), "activating");
  await app.close();
});
