/*
 * XOXNO Lending: loans on Stellar itself, with no key, bridge or second account. The user signs plain contract calls.
 * Interface pinned from github.com/XOXNO/rs-lending-xlm (contracts v2.1.0; interfaces/controller, interfaces/pool,
 * common/src/types), addresses and ids from its skills/xoxno-lending/addresses.md, checked on mainnet on 2026-12-27.
 *
 * XOXNO keeps each position in a numbered account owned through an NFT. We open one account per collateral asset, so
 * a loan is only ever secured by the asset it was taken against, as in a Templar market.
 */
import { Address, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { AppError, badRequest } from "../errors.ts";
import type { BorrowOption } from "../liquidity/compare.ts";
import type { LendingPositionView, PositionsSource } from "../portfolio/service.ts";
import { sacAddress } from "../stellar/assets.ts";
import type { StellarClient } from "../stellar/client.ts";
import { ETHERFUSE_ISSUER } from "../registry/seed.ts";
import { USDC_REGISTRY_ID } from "./templar.ts";

/** The only contract users call. */
export const XOXNO_CONTROLLER = "CAUCMIN5KSXEVZ7NMXR3LZATGD5EFIEUI5XWTFLYRO2R5OTXI22WE5JX";
const POOL = "CBXRNDQMAJFG4VUKMKFEMFS75UUXE2SPSNV4LEEFCSNBCN66PYRWBKXO";
const POSITION_NFT = "CAWCSG77AY2W24QZ6ZXLHZU4UXEFHZBM6EI4A4IF7JB5CTY4XND3TI6C";
const ETHERFUSE_SPOKE = 2; // XOXNO's rule set for loans against Etherfuse bonds

const RAY = 10n ** 27n;
const I128_MAX = 2n ** 127n - 1n;
const DECIMALS = 7; // USTRY, CETES and USDC
const TO_UNITS = 10n ** BigInt(27 - DECIMALS);
const MARKETS_TTL_MS = 60_000;
const MAX_ACCOUNTS = 20;

const ID_PREFIX = "xoxno:";
export const isXoxnoMarket = (marketId: string) => marketId.startsWith(ID_PREFIX);

interface HubAsset { hub: number; contract: string }
const USDC: HubAsset = { hub: 1, contract: USDC_REGISTRY_ID.slice("stellar:".length) };
const COLLATERAL: HubAsset[] = ["USTRY", "CETES"].map((code) => ({ hub: 2, contract: sacAddress(code, ETHERFUSE_ISSUER, "mainnet") }));
const marketIdOf = (a: HubAsset) => ID_PREFIX + a.contract;

export type XoxnoAction = "supply" | "borrow" | "repay" | "withdraw";

export interface XoxnoMarketView {
  provider: "xoxno";
  marketId: string;
  collateralAssetId: string;
  borrowAssetId: string;
  maintenanceRatio: string; // collateral / debt, as for Templar
  liquidationRatio: string;
  borrowAprPct: string;
  availableLiquidity: string; // USDC base units that can be borrowed now
  minBorrow: null;
  oracle: null;
  /** Collateral base units the market still accepts. */
  depositRoom: string;
  /** Collateral value a loan needs at least, USD with 7 decimals. */
  minCollateralValue: string;
  state: "unverified" | "disabled";
  unavailableReason?: "market_paused";
}
interface Account { id: bigint; market: HubAsset; collateral: bigint; debt: bigint }

type Obj = Record<string, any>;
const unexpected = (field: string) =>
  new AppError(502, "provider_unavailable", "xoxno returned an unexpected response", { provider: "xoxno", field });

const u32 = (n: number) => nativeToScVal(n, { type: "u32" });
const u64 = (n: bigint) => nativeToScVal(n, { type: "u64" });
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const key = (a: HubAsset) =>
  nativeToScVal({ asset: Address.fromString(a.contract), hub_id: a.hub }, { type: { asset: ["symbol", null], hub_id: ["symbol", "u32"] } });
const payment = (a: HubAsset, amount: bigint) => xdr.ScVal.scvVec([xdr.ScVal.scvVec([key(a), i128(amount)])]);

const big = (v: unknown, field: string): bigint => {
  if (typeof v !== "bigint" || v < 0n) throw unexpected(field);
  return v;
};
const min = (...v: bigint[]) => v.reduce((a, b) => (b < a ? b : a));
const atLeast0 = (v: bigint) => (v > 0n ? v : 0n);
/** `num / den` as a decimal string, rounded up. */
function ratio(num: bigint, den: bigint, places: number): string {
  const s = ((num * 10n ** BigInt(places) + den - 1n) / den).toString().padStart(places + 1, "0");
  return `${s.slice(0, -places)}.${s.slice(-places)}`;
}

/** Contract refusals (common/src/errors.rs) a user can understand or act on. */
const REFUSALS: [codes: number[], code: string, message: string][] = [
  [[100, 102], "insufficient_collateral", "the loan would not have enough collateral"],
  [[10], "insufficient_balance", "the wallet cannot spend that much; part of it may be locked in an open order"], // from the token contract
  [[126], "below_minimum_collateral", "the collateral is worth less than XOXNO's minimum for a loan"],
  [[112, 127, 312], "insufficient_liquidity", "XOXNO does not have that much to lend or pay out right now"],
  [[136, 311], "market_full", "XOXNO does not accept more of this collateral right now"],
  [[301, 315, 316], "market_paused", "XOXNO has paused this market"],
  [[205, 206, 210, 217, 223], "price_unavailable", "XOXNO has no reliable price for this asset right now"],
];
/** A refused simulation in our own terms; any other error unchanged. */
export function explainRefusal(e: unknown): unknown {
  const m = e instanceof AppError && e.code === "provider_rejected" ? /Error\(Contract, #(\d+)\)/.exec(String((e.details as Obj | undefined)?.error)) : null;
  const known = m && REFUSALS.find(([codes]) => codes.includes(Number(m[1])));
  return known ? badRequest(known[1], known[2], { provider: "xoxno", contractError: Number(m[1]) }) : e;
}

export class XoxnoClient implements PositionsSource {
  private readonly stellar: StellarClient;
  private readonly now: () => number;
  private cached?: { at: number; markets: XoxnoMarketView[] };
  constructor(stellar: StellarClient, now: () => number = Date.now) {
    this.stellar = stellar;
    this.now = now;
  }

  private async read(contract: string, method: string, ...args: xdr.ScVal[]): Promise<any> {
    return scValToNative(await this.stellar.simulateRead(contract, method, args));
  }

  /** The markets we offer, kept for a minute. XOXNO's contract checks everything again when a transaction is built. */
  async markets(): Promise<XoxnoMarketView[]> {
    if (!this.cached || this.now() - this.cached.at >= MARKETS_TTL_MS) this.cached = { at: this.now(), markets: await this.loadMarkets() };
    return this.cached.markets;
  }

  /** A loan against `amount` of an asset, for the route comparison. Empty when we have no market for it. */
  async borrowOptions(assetId: string, amount: bigint): Promise<BorrowOption[]> {
    const m = (await this.markets()).find((x) => x.collateralAssetId === assetId);
    if (!m) return [];
    if (m.state === "disabled") throw badRequest("market_paused", "XOXNO has paused this market");
    if (amount > BigInt(m.depositRoom)) throw badRequest("market_full", "XOXNO does not accept that much more of this collateral right now");
    return [{ provider: "xoxno", marketId: m.marketId, aprPct: m.borrowAprPct, liquidationRatio: m.liquidationRatio,
      availableLiquidity: BigInt(m.availableLiquidity), minCollateralValue: BigInt(m.minCollateralValue) }];
  }

  private listing(a: HubAsset) {
    return Promise.all([
      this.read(XOXNO_CONTROLLER, "get_spoke_asset", u32(ETHERFUSE_SPOKE), key(a)) as Promise<Obj>,
      this.read(XOXNO_CONTROLLER, "get_spoke_usage", u32(ETHERFUSE_SPOKE), key(a)) as Promise<Obj>,
      this.read(POOL, "get_sync_data", key(a)) as Promise<Obj>,
    ]);
  }

  private async loadMarkets(): Promise<XoxnoMarketView[]> {
    const [spoke, minCollateral, rate, [usdc, usdcUsage, usdcPool], ...collateral] = await Promise.all([
      this.read(XOXNO_CONTROLLER, "get_spoke", u32(ETHERFUSE_SPOKE)) as Promise<Obj>,
      this.read(XOXNO_CONTROLLER, "get_min_borrow_collateral_usd"),
      this.read(POOL, "get_borrow_rate", key(USDC)),
      this.listing(USDC),
      ...COLLATERAL.map((a) => this.listing(a)),
    ]);
    const s = usdcPool.state as Obj, pool = (f: string) => big(s?.[f], `state.${f}`);
    const lent = (pool("borrowed") * pool("borrow_index")) / RAY, supplied = (pool("supplied") * pool("supply_index")) / RAY;
    const underUtilizationCap = (supplied * big(usdcPool.params?.max_utilization, "max_utilization")) / RAY - lent;
    const usdcUsed = (big(usdcUsage.borrowed_scaled_ray, "usage") * pool("borrow_index")) / RAY / TO_UNITS;
    const available = atLeast0(min(pool("cash"), underUtilizationCap / TO_UNITS, big(usdc.borrow_cap, "borrow_cap") - usdcUsed));
    const halted = (x: Obj) => x.paused !== false || x.frozen !== false;

    return COLLATERAL.map((a, i): XoxnoMarketView => {
      const [c, usage, p] = collateral[i]!;
      const ltv = BigInt(c.loan_to_value), threshold = BigInt(c.liquidation_threshold);
      if (ltv <= 0n || threshold < ltv) throw unexpected("loan_to_value");
      const used = (big(usage.supplied_scaled_ray, "usage") * big(p.state?.supply_index, "supply_index")) / RAY / TO_UNITS;
      const closed = spoke.is_deprecated !== false || halted(c) || halted(usdc) || !c.is_collateralizable || !usdc.is_borrowable;
      return {
        provider: "xoxno", marketId: marketIdOf(a), collateralAssetId: `stellar:${a.contract}`, borrowAssetId: USDC_REGISTRY_ID,
        maintenanceRatio: ratio(10_000n, ltv, 4), liquidationRatio: ratio(10_000n, threshold, 4),
        borrowAprPct: ratio(big(rate, "borrow_rate") * 100n, RAY, 2), availableLiquidity: available.toString(), minBorrow: null, oracle: null,
        depositRoom: atLeast0(big(c.supply_cap, "supply_cap") - used).toString(),
        // XOXNO's minimum (18 decimals) applies to the part of the collateral that can be borrowed against.
        minCollateralValue: ((big(minCollateral, "min_borrow_collateral") * 10_000n) / ltv / 10n ** 11n + 1n).toString(),
        ...(closed ? { state: "disabled", unavailableReason: "market_paused" } : { state: "unverified" }),
      };
    });
  }

  /** The user's accounts in our markets. Fails on any other: a debt we cannot show must not look like no debt. */
  private async accounts(address: string): Promise<Account[]> {
    const owner = Address.fromString(address).toScVal();
    const count = Number(await this.read(POSITION_NFT, "balance", owner));
    if (!Number.isInteger(count) || count > MAX_ACCOUNTS) throw unexpected("balance");
    const all = await Promise.all(Array.from({ length: count }, async (_, i): Promise<Account | undefined> => {
      const id = BigInt(await this.read(POSITION_NFT, "get_owner_token_id", owner, u32(i)));
      const [attributes, positions] = await Promise.all([
        this.read(XOXNO_CONTROLLER, "get_account_attributes", u64(id)) as Promise<Obj>,
        this.stellar.simulateRead(XOXNO_CONTROLLER, "get_account_positions", [u64(id)]),
      ]);
      const [supplies, debts] = heldAssets(positions);
      if (!supplies!.length && !debts!.length) return undefined;
      const market = COLLATERAL.find((a) => same(a, supplies![0]));
      if (!market || supplies!.length > 1 || debts!.length > 1 || (debts![0] && !same(USDC, debts![0])) || attributes.spoke_id !== ETHERFUSE_SPOKE)
        throw new AppError(502, "provider_unavailable", "this wallet has an XOXNO position that is not one of our markets", { provider: "xoxno", accountId: id.toString() });
      const [collateral, debt] = await Promise.all([
        this.read(XOXNO_CONTROLLER, "get_collateral_amount", u64(id), key(market)),
        debts!.length ? this.read(XOXNO_CONTROLLER, "get_borrow_amount", u64(id), key(USDC)) : 0n,
      ]);
      return { id, market, collateral: big(collateral, "collateral"), debt: big(debt, "debt") };
    }));
    return all.filter((a) => a !== undefined).sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  async positions(address: string): Promise<LendingPositionView[]> {
    return (await this.accounts(address)).map((a) => ({
      marketId: marketIdOf(a.market),
      collateralAssetId: `stellar:${a.market.contract}`, collateral: { amount: a.collateral.toString(), decimals: DECIMALS },
      debtAssetId: USDC_REGISTRY_ID, debt: { amount: a.debt.toString(), decimals: DECIMALS },
    }));
  }

  /**
   * The controller call for one action, on the user's oldest account in the market. `pays` is what leaves the wallet.
   * Undefined when the action needs a position and there is none.
   */
  async call(address: string, marketId: string, action: XoxnoAction, amount: bigint, usdcHeld: bigint): Promise<{ args: xdr.ScVal[]; pays: bigint } | undefined> {
    const market = COLLATERAL.find((a) => marketIdOf(a) === marketId);
    if (!market) throw unexpected("market");
    const account = (await this.accounts(address)).find((a) => a.market === market);
    const caller = Address.fromString(address).toScVal();
    if (action === "supply")
      return { args: [caller, u64(account?.id ?? 0n), u32(ETHERFUSE_SPOKE), payment(market, amount)], pays: amount }; // 0 opens an account
    if (!account) return undefined;
    const id = u64(account.id);
    if (action === "repay") {
      if (account.debt === 0n) return undefined;
      // Interest grows until the payment lands. To clear the debt, send slightly more: the contract returns the rest.
      const pays = amount < account.debt ? amount : min(account.debt + account.debt / 1000n + 10n, usdcHeld > account.debt ? usdcHeld : account.debt);
      return { args: [caller, id, payment(USDC, pays)], pays };
    }
    const all = action === "withdraw" && amount >= account.collateral; // the contract reads the maximum as everything
    return { args: [caller, id, payment(action === "borrow" ? USDC : market, all ? I128_MAX : amount), xdr.ScVal.scvVoid()], pays: 0n };
  }
}

const same = (a: HubAsset, b: HubAsset | undefined) => a.hub === b?.hub && a.contract === b.contract;

/** The assets in each map of `get_account_positions`: (supplies, debts), keyed by { asset, hub_id }. */
function heldAssets(v: xdr.ScVal): HubAsset[][] {
  const maps = v.type === "scvVec" ? v.vec : undefined;
  if (maps?.length !== 2) throw unexpected("positions");
  return maps.map((m) => {
    if (m.type !== "scvMap" || !m.map) throw unexpected("positions");
    return m.map.map((e) => {
      const k = scValToNative(e.key) as Obj;
      if (typeof k?.asset !== "string" || typeof k.hub_id !== "number") throw unexpected("positions.key");
      return { hub: k.hub_id, contract: k.asset };
    });
  });
}
