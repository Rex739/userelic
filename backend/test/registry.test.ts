import test from "node:test";
import assert from "node:assert/strict";
import { StrKey } from "@stellar/stellar-sdk";
import { sacAddress } from "../src/stellar/assets.ts";
import { SEED_ASSETS, seedFor } from "../src/registry/seed.ts";
import { loadEvidence } from "../src/registry/evidence.ts";
import { RegistryService } from "../src/registry/service.ts";
import { testApp, testDb, testConfig } from "./helpers.ts";

const USDC_ID = "stellar:CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";
const DEJAAA_ID = "stellar:CC64WBDGS6QQP22QTTIACYIXT3WF7BBQEYOQPLTP7GTKYY7PZ74QYGSL";
const ev = (assetId: string, route: string, hashes: string[]) =>
  ({ assetId, route, network: "mainnet", hashes, at: "2026-12-16T00:00:00Z" }) as any;

test("sacAddress matches the known USDC mainnet SAC", () => {
  assert.equal(sacAddress("USDC", "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", "mainnet"),
    "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75");
});

test("seed has expected mainnet assets and capabilities", () => {
  assert.ok(SEED_ASSETS.find((a) => a.id === USDC_ID));
  const ustry = SEED_ASSETS.find((a) => a.code === "USTRY")!;
  assert.ok(StrKey.isValidContract(ustry.contractId));
  assert.equal(ustry.capabilities.borrow_templar, "unverified");
  assert.equal(ustry.capabilities.borrow_blend, "disabled");
  assert.equal(SEED_ASSETS.find((a) => a.code === "TESOURO")!.capabilities.borrow_templar, "disabled");
  assert.equal(SEED_ASSETS.find((a) => a.code === "USDC")!.capabilities.borrow_templar, "disabled");
});

test("testnet seed requires USDC_TESTNET_CONTRACT", () => {
  assert.throws(() => seedFor("testnet", undefined), /USDC_TESTNET_CONTRACT/);
  assert.equal(seedFor("testnet", StrKey.encodeContract(Buffer.alloc(32, 1))).length, 1);
});

test("loadEvidence throws on invalid JSON", async () => {
  const { writeFileSync, mkdtempSync } = await import("node:fs");
  const p = mkdtempSync("/tmp/ev-") + "/e.json";
  writeFileSync(p, "{nope");
  assert.throws(() => loadEvidence(p));
});

test("evidence promotes buy only with two hashes", async () => {
  const db = await testDb();
  const svc = new RegistryService();
  await svc.sync(db, SEED_ASSETS, [ev(DEJAAA_ID, "buy", ["h1"])], "mainnet");
  assert.equal((await svc.get(db, DEJAAA_ID)).capabilities.buy.state, "unverified");
  await svc.sync(db, SEED_ASSETS, [ev(DEJAAA_ID, "buy", ["h1", "h2"])], "mainnet");
  const a = await svc.get(db, DEJAAA_ID);
  assert.equal(a.capabilities.buy.state, "live");
  assert.equal(a.capabilities.buy.evidence.length, 2);
  await svc.sync(db, SEED_ASSETS, [ev(DEJAAA_ID, "redeem", ["h1"])], "mainnet");
  assert.equal((await svc.get(db, DEJAAA_ID)).capabilities.redeem.state, "live");
});

test("disabled routes are never promoted", async () => {
  const db = await testDb();
  const svc = new RegistryService();
  await svc.sync(db, SEED_ASSETS, [ev(DEJAAA_ID, "borrow_blend", ["h1", "h2"])], "mainnet");
  assert.equal((await svc.get(db, DEJAAA_ID)).capabilities.borrow_blend.state, "disabled");
});

test("get unknown asset is 404; byContract finds", async () => {
  const db = await testDb();
  const svc = new RegistryService();
  await svc.sync(db, SEED_ASSETS, [], "mainnet");
  await assert.rejects(svc.get(db, "stellar:nope"), (e: any) => e.status === 404 && e.code === "unknown_asset");
  assert.equal((await svc.byContract(db, DEJAAA_ID.slice(8)))?.code, "deJAAA");
});

test("GET /v1/assets lists seeded assets with route states", async () => {
  const app = await testApp({ config: { ...testConfig, network: "mainnet" } });
  const r = await app.inject("/v1/assets");
  const dejaaa = r.json().assets.find((a: any) => a.code === "deJAAA");
  assert.equal(dejaaa.id, DEJAAA_ID);
  assert.equal(dejaaa.routes.buy.state, "unverified");
  assert.equal(dejaaa.contractId, DEJAAA_ID.slice(8));
});

test("testnet testApp seeds USDC", async () => {
  const r = await (await testApp()).inject("/v1/assets");
  assert.equal(r.json().assets.length, 1);
});

test("sync drops the other network's rows; USDC resolves by its canonical id for the current network", async () => {
  const { assets } = await import("../src/db/schema.ts");
  const { registry, syncRegistry } = await import("../src/registry/service.ts");
  const { usdcAssetId } = await import("../src/registry/seed.ts");
  const testnetUsdc = StrKey.encodeContract(Buffer.alloc(32, 9));
  const db = await testDb();
  await syncRegistry(db, "testnet", { usdcTestnetContract: testnetUsdc, evidence: [] });
  assert.deepEqual((await db.select().from(assets)).map((a) => a.id), [`stellar:${testnetUsdc}`]);
  await syncRegistry(db, "mainnet", { evidence: [] });
  const ids = (await db.select().from(assets)).map((a) => a.id).sort();
  assert.deepEqual(ids, SEED_ASSETS.map((a) => a.id).sort()); // the testnet USDC row is gone
  const mainnet = { ...testConfig, network: "mainnet" as const };
  assert.equal(usdcAssetId(mainnet), USDC_ID);
  assert.equal((await registry.usdc(db, mainnet))?.id, USDC_ID);
  // and back: only the testnet seed remains
  const testnet = { ...testConfig, usdcTestnetContract: testnetUsdc };
  await syncRegistry(db, "testnet", { usdcTestnetContract: testnetUsdc, evidence: [] });
  assert.deepEqual((await db.select().from(assets)).map((a) => a.id), [`stellar:${testnetUsdc}`]);
  assert.equal(usdcAssetId(testnet), `stellar:${testnetUsdc}`);
  assert.equal((await registry.usdc(db, mainnet)), undefined); // never falls back to a row found by code
});
