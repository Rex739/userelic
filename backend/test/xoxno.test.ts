import test from "node:test";
import assert from "node:assert/strict";
import { Address, Keypair, Networks, SorobanDataBuilder, Transaction, TransactionBuilder, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import type { Config } from "../src/config.ts";
import { transactions } from "../src/db/schema.ts";
import { AllPositions } from "../src/portfolio/positions.ts";
import { XoxnoClient, explainRefusal } from "../src/providers/xoxno.ts";
import { USDC_REGISTRY_ID } from "../src/providers/templar.ts";
import { AppError } from "../src/errors.ts";
import { sacAddress } from "../src/stellar/assets.ts";
import { StellarClient } from "../src/stellar/client.ts";
import { fakeFetch, testApp, testConfig, testDb } from "./helpers.ts";

const ISSUER = "GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC";
const USTRY = sacAddress("USTRY", ISSUER, "mainnet"), CETES = sacAddress("CETES", ISSUER, "mainnet");
const USDC = USDC_REGISTRY_ID.slice("stellar:".length);
const M = `xoxno:${USTRY}`;
const RAY = 10n ** 27n, UNIT = 10n ** 20n; // one 7-decimal base unit in ray
const I128_MAX = 2n ** 127n - 1n;
const T0 = Date.parse("2026-12-27T00:00:00Z");

const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const key = (hub: number, contract: string) =>
  nativeToScVal({ asset: Address.fromString(contract), hub_id: hub }, { type: { asset: ["symbol", null], hub_id: ["symbol", "u32"] } });
const held = (keys: xdr.ScVal[]) => keys.length
  ? xdr.ScVal.scvMap(keys.map((k) => new xdr.ScMapEntry({ key: k, val: i128(1n) }))) : nativeToScVal({});
const obj = (o: Record<string, bigint | boolean | number>) =>
  nativeToScVal(o, { type: Object.fromEntries(Object.entries(o).map(([k, v]) => [k, ["symbol", typeof v === "bigint" ? "i128" : typeof v === "number" ? "u32" : null]])) });
interface Position { id: number; spoke?: number; supplies: Record<string, bigint>; debts: Record<string, bigint>; hub?: number }

/** A fake Stellar with XOXNO on it. Signed transactions "land" at `s.ledger`. */
async function world(over: Partial<Config> = {}) {
  const kp = Keypair.random(), G = kp.publicKey();
  const cfg: Config = { ...testConfig, network: "mainnet", ...over };
  const clock = { ms: T0 };
  const s = {
    accounts: [] as Position[], ledger: 50, horizonLedger: 100, xlm: "10.0000000", usdc: "100.0000000", ustry: "1000.0000000",
    frozen: false, refuse: undefined as number | undefined, cash: 500n * 10n ** 7n, price: "1.00", acceptsUsdc: true,
  };
  const built: { method: string; args: any[] }[] = [];
  const answers: Record<string, (args: any[]) => xdr.ScVal> = {
    get_spoke: () => obj({ is_deprecated: false }),
    get_min_borrow_collateral_usd: () => i128(5n * 10n ** 18n),
    get_borrow_rate: () => i128(RAY * 3n / 100n),
    get_spoke_asset: ([, k]) => obj({
      paused: false, frozen: s.frozen, loan_to_value: 6000, liquidation_threshold: 7000,
      is_collateralizable: k.hub_id === 2, is_borrowable: k.hub_id === 1, supply_cap: 10n ** 12n, borrow_cap: 10n ** 12n,
    }),
    get_spoke_usage: () => obj({ supplied_scaled_ray: 10n ** 10n * UNIT, borrowed_scaled_ray: 0n }),
    get_sync_data: () => xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: nativeToScVal("params", { type: "symbol" }), val: obj({ max_utilization: RAY * 9n / 10n }) }),
      new xdr.ScMapEntry({ key: nativeToScVal("state", { type: "symbol" }), val: obj({ borrow_index: RAY, borrowed: 10n ** 10n * UNIT, cash: s.cash, supplied: 2n * 10n ** 10n * UNIT, supply_index: RAY }) }),
    ]),
    balance: () => nativeToScVal(s.accounts.length, { type: "u32" }),
    get_owner_token_id: ([, i]) => nativeToScVal(s.accounts[i]!.id, { type: "u32" }),
    get_account_attributes: ([id]) => obj({ mode: 0, spoke_id: find(id).spoke ?? 2 }),
    get_account_positions: ([id]) => xdr.ScVal.scvVec([
      held(Object.keys(find(id).supplies).map((c) => key(find(id).hub ?? 2, c))), held(Object.keys(find(id).debts).map((c) => key(1, c)))]),
    get_collateral_amount: ([id, k]) => i128(find(id).supplies[k.asset]!),
    get_borrow_amount: ([id, k]) => i128(find(id).debts[k.asset]!),
  };
  const find = (id: bigint) => s.accounts.find((a) => BigInt(a.id) === BigInt(id))!;
  const reply = (result: object) => Response.json({ jsonrpc: "2.0", id: 1, result });
  const routes = fakeFetch({
    [`GET ${cfg.horizonUrl}/accounts/${G}`]: () => ({
      id: G, sequence: "100", sequence_ledger: s.horizonLedger, subentry_count: 2, balances: [
        { asset_type: "native", balance: s.xlm },
        ...(s.acceptsUsdc ? [{ asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", balance: s.usdc, is_authorized: true }] : []),
        { asset_type: "credit_alphanum12", asset_code: "USTRY", asset_issuer: ISSUER, balance: s.ustry, is_authorized: true },
      ],
    }),
    [`POST ${cfg.rpcUrl}/`]: async (r) => {
      const { method, params } = await r.clone().json();
      if (method === "sendTransaction") return reply({ status: "PENDING", hash: "h" });
      if (method === "getTransaction") return reply({ status: "SUCCESS", ledger: s.ledger });
      const call = ((TransactionBuilder.fromXDR(params.transaction, Networks.PUBLIC) as Transaction).operations[0] as any).func.invokeContract;
      const name = String(call.functionName), args = call.args.map((a: xdr.ScVal) => { try { return scValToNative(a); } catch { return a; } });
      if (answers[name]) return reply({ latestLedger: 200, results: [{ auth: [], xdr: answers[name](args).toXDR("base64") }] });
      if (s.refuse) return reply({ latestLedger: 200, error: `HostError: Error(Contract, #${s.refuse})` });
      built.push({ method: name, args });
      return reply({ latestLedger: 200, minResourceFee: "2653642", transactionData: new SorobanDataBuilder().setResourceFee(2653642).build().toXDR("base64"),
        results: [{ auth: [], xdr: xdr.ScVal.scvVoid().toXDR("base64") }] });
    },
  });
  const now = () => new Date(clock.ms);
  const db = await testDb();
  const stellar = new StellarClient(cfg, routes, { pollIntervalMs: 0, pollCapMs: 20 });
  const xoxno = new XoxnoClient(stellar, () => clock.ms);
  const prices = { prices: async (ids: string[]) => new Map(ids.map((id) => [id, { usd: s.price, source: "nav", at: now(), maxAgeSec: 60 }])) };
  const app = await testApp({ config: cfg, db, fetch: routes, now, clients: { stellar, xoxno, prices, positions: new AllPositions({ xoxno }) } });
  const post = async (url: string, payload: object) => (await app.inject({ method: "POST", url, payload })).json() as any;
  const act = (type: string, body: object) => post(`/v1/lending/${type}`, { address: G, marketId: M, ...body });
  const sign = (v: any) => {
    const tx = TransactionBuilder.fromXDR(current(v).signing.xdr, Networks.PUBLIC) as Transaction;
    tx.sign(kp);
    return post(`/v1/flows/${v.id}/sign`, { signedXdr: tx.toXDR() });
  };
  return { G, s, clock, built, db, app, act, post, sign, xoxno, get: async (url: string) => (await app.inject({ method: "GET", url })).json() as any };
}
const current = (v: any) => v.steps?.find((x: any) => x.position === v.currentStep);
const usd = (n: number) => (BigInt(n) * 10n ** 7n).toString(); // also tokens: the test price is 1.00
const mine = (ustry: number, debt = 0): Position => ({ id: 7, supplies: { [USTRY]: BigInt(usd(ustry)) }, debts: debt ? { [USDC]: BigInt(usd(debt)) } : {} });

test("markets show XOXNO's live terms, our limit, and that no bridge is involved", async () => {
  const w = await world();
  const { markets, borrowingOpen } = await w.get("/v1/lending/markets");
  assert.equal(borrowingOpen, true);
  assert.deepEqual(markets.map((m: any) => m.collateralAssetId), [`stellar:${USTRY}`, `stellar:${CETES}`]);
  const m = markets[0];
  assert.deepEqual([m.provider, m.marketId, m.borrowAprPct, m.maintenanceRatio, m.liquidationRatio, m.minCollateralValue, m.maxDepositValue, m.collateralBridge.via, m.borrowingOpen, m.state],
    ["xoxno", M, "3.00", "1.6667", "1.4286", "83333334", usd(500), "stellar", true, "unverified"]);
  assert.equal(m.availableLiquidity, usd(500)); // the cash; 90% of 2000 supplied less 1000 lent would be 800
  w.s.cash = 10n ** 12n;
  w.clock.ms += 61_000;
  assert.equal((await w.get("/v1/lending/markets")).markets[0].availableLiquidity, usd(800));
  w.s.frozen = true;
  w.clock.ms += 61_000;
  const paused = (await w.get("/v1/lending/markets")).markets[0];
  assert.deepEqual([paused.state, paused.unavailableReason, paused.borrowingOpen], ["disabled", "market_paused", false]);
  assert.equal((await w.act("deposit", { amount: usd(10) })).error.code, "market_paused");
});

test("borrow with collateral: deposit, then borrow from the account it opened, once the network shows it", async () => {
  const w = await world();
  let f = await w.act("borrow", { collateralAmount: usd(100), borrowAmount: usd(40) });
  assert.deepEqual(f.steps.map((x: any) => x.kind), ["stellar_tx", "stellar_tx"], JSON.stringify(f));
  assert.equal(w.built[0]!.method, "supply");
  assert.deepEqual(w.built[0]!.args, [w.G, 0n, 2, [[{ asset: USTRY, hub_id: 2 }, BigInt(usd(100))]]]);
  assert.ok(Date.parse(current(f).signing.expiresAt) - T0 <= 5 * 60_000);

  w.s.ledger = 150; // the deposit lands here, but Horizon is still at 100
  f = await w.sign(f);
  assert.deepEqual([f.currentStep, current(f).status, w.built.length], [1, "pending", 1]);
  w.s.horizonLedger = 150; // caught up, but the new account is not visible yet
  w.clock.ms += 30_000;
  f = await w.get(`/v1/flows/${f.id}`);
  assert.deepEqual([f.status, current(f).status], ["active", "pending"]);
  w.s.accounts = [mine(100)];
  w.clock.ms += 60_000;
  f = await w.get(`/v1/flows/${f.id}`);
  assert.equal(current(f).status, "awaiting_signature");
  assert.deepEqual([w.built[1]!.method, w.built[1]!.args], ["borrow", [w.G, 7n, [[{ asset: USDC, hub_id: 1 }, BigInt(usd(40))]], null]]);
  f = await w.sign(f);
  assert.equal(f.status, "succeeded");
  assert.deepEqual((await w.db.select().from(transactions)).map((t) => t.kind).sort(), ["lending_borrow", "lending_supply"]);
});

test("one wallet can put at most the limit in XOXNO, counting every market", async () => {
  const w = await world();
  const over = await w.act("deposit", { amount: usd(501) });
  assert.deepEqual([over.error.code, over.error.details.limit, over.error.details.valueAfter], ["deposit_limit", usd(500), usd(501)]);
  w.s.accounts = [{ id: 3, supplies: { [CETES]: BigInt(usd(450)) }, debts: {} }];
  assert.equal((await w.act("deposit", { amount: usd(51) })).error.code, "deposit_limit");
  assert.equal((await w.act("borrow", { collateralAmount: usd(51), borrowAmount: usd(1) })).error.code, "deposit_limit");
  assert.equal(current(await w.act("deposit", { amount: usd(50) })).status, "awaiting_signature");
  assert.equal(w.built.at(-1)!.args[1], 0n); // the CETES account is not used for USTRY
  assert.equal((await w.act("deposit", { amount: usd(1) })).error.code, "flow_in_progress");
});

test("a limit of zero stops new deposits and loans, but not leaving", async () => {
  const w = await world({ xoxnoMaxDeposit: 0n });
  w.s.accounts = [mine(100, 10)];
  assert.equal((await w.get("/v1/lending/markets")).borrowingOpen, false);
  assert.equal((await w.act("deposit", { amount: usd(1) })).error.code, "market_paused");
  assert.equal((await w.act("borrow", { borrowAmount: usd(1) })).error.code, "market_paused");
  assert.equal(current(await w.act("repay", { amount: usd(10) })).status, "awaiting_signature");
});

test("a loan is refused before signing when it is too large, too small or not possible", async () => {
  const w = await world();
  w.s.accounts = [mine(100, 30)];
  const code = async (body: object) => (await w.act("borrow", body)).error.code;
  assert.equal(await code({ borrowAmount: usd(21) }), "ltv_above_policy"); // 51 owed on 100
  assert.equal(await code({ borrowAmount: usd(501) }), "insufficient_liquidity");
  w.s.accounts = [mine(8)];
  assert.equal(await code({ borrowAmount: usd(1) }), "below_minimum_collateral");
  w.s.accounts = [mine(100)];
  w.s.acceptsUsdc = false;
  assert.equal(await code({ borrowAmount: usd(1) }), "destination_cannot_receive");
  assert.equal(w.built.length, 0);
  const none = await world();
  assert.equal((await none.act("withdraw", { amount: usd(1) })).error.code, "nothing_to_withdraw");
  none.s.accounts = [mine(100)];
  assert.equal((await none.act("repay", { amount: usd(1) })).error.code, "nothing_to_repay");
});

test("repaying in full sends a little more than the debt, and never more than needed", async () => {
  const paid = async (amount: string, usdc = "100.0000000") => {
    const w = await world();
    w.s.accounts = [mine(100, 40)];
    w.s.usdc = usdc;
    const f = await w.act("repay", { amount });
    return w.built.length ? w.built[0]!.args[2][0][1] : f.steps[0].error.code;
  };
  assert.equal(await paid(usd(15)), BigInt(usd(15)));
  assert.equal(await paid(usd(40)), 400_400_010n); // + 0.1%: interest until it lands; XOXNO returns the rest
  assert.equal(await paid(usd(90)), 400_400_010n);
  assert.equal(await paid(usd(40), "40.0100000"), 400_100_000n);
  assert.equal(await paid(usd(40), "39.0000000"), "insufficient_balance");
});

test("taking everything back closes the position; part of it sends that part", async () => {
  for (const [amount, sent] of [[usd(100), I128_MAX], [usd(60), BigInt(usd(60))]] as const) {
    const w = await world();
    w.s.accounts = [mine(100)];
    await w.act("withdraw", { amount });
    assert.deepEqual([w.built[0]!.method, w.built[0]!.args[2][0]], ["withdraw", [{ asset: USTRY, hub_id: 2 }, sent]]);
  }
});

test("contract refusals and a wallet without XLM for the fee are explained", async () => {
  const w = await world();
  w.s.refuse = 311;
  const full = await w.act("deposit", { amount: usd(10) });
  assert.deepEqual([full.status, full.steps[0].error.code], ["failed", "market_full"]);
  w.s.refuse = undefined;
  w.s.xlm = "2.2000000"; // 2 are locked for the account and its two assets; the fee is 0.265
  const poor = await w.act("deposit", { amount: usd(10) });
  assert.deepEqual([poor.steps[0].error.code, poor.steps[0].error.details.available], ["insufficient_xlm", "2000000"]);
  const other = new AppError(502, "provider_rejected", "x", { error: "HostError: Error(Contract, #33)" });
  assert.equal(explainRefusal(other), other);
});

test("the portfolio includes XOXNO loans, and never hides a position it does not understand", async () => {
  const w = await world();
  w.s.accounts = [mine(100, 40)];
  const p = await w.get(`/v1/portfolio/${w.G}`);
  assert.deepEqual([p.positionsStatus, p.positionsFrom], ["ok", ["xoxno"]]);
  assert.deepEqual([p.lendingPositions[0].provider, p.lendingPositions[0].marketId, p.lendingPositions[0].ltvPct], ["xoxno", M, "40"]);
  assert.equal(p.idleFunds, null); // only a Templar key can tell
  assert.deepEqual((await w.xoxno.borrowOptions(`stellar:${USTRY}`, BigInt(usd(100)))).map((o) => [o.provider, o.marketId, o.aprPct, o.minCollateralValue]), [["xoxno", M, "3.00", 83333334n]]);
  assert.deepEqual(await w.xoxno.borrowOptions(USDC_REGISTRY_ID, 1n), []);
  await assert.rejects(w.xoxno.borrowOptions(`stellar:${USTRY}`, 10n ** 15n), { code: "market_full" });
  assert.equal((await w.act("repay", { amount: usd(10) })).provider, "xoxno");
  for (const odd of [
    { ...mine(100), spoke: 1 }, { ...mine(100), hub: 3 },
    { id: 7, supplies: { [USTRY]: 1n, [CETES]: 1n }, debts: {} }, { id: 7, supplies: { [USTRY]: 1n }, debts: { [CETES]: 1n } },
  ]) {
    w.s.accounts = [odd];
    const q = await w.get(`/v1/portfolio/${w.G}`);
    assert.deepEqual([q.positionsStatus, q.lendingPositions, q.netWorth.netUsd], ["unavailable", null, null]);
  }
});
