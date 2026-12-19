import { Address, scValToNative } from "@stellar/stellar-sdk";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { AppError } from "../errors.ts";
import { registry } from "../registry/service.ts";
import type { StellarClient } from "../stellar/client.ts";

/**
 * Blend v2 pool interface, pinned from blend-capital/blend-contracts-v2 @ 0bf9b74d22affa230554c0422d29936011c61e75
 * (main, 2026-10-26):
 *  - pool/src/contract.rs, trait Pool:
 *      fn get_reserve_list(e: Env) -> Vec<Address>;          // underlying asset contract ids
 *      fn get_reserve(e: Env, asset: Address) -> Reserve;
 *  - pool/src/pool/reserve.rs: struct Reserve { asset: Address, config: ReserveConfig, data: ReserveData, scalar: i128 }
 *  - pool/src/storage.rs: struct ReserveConfig { index, decimals, c_factor, l_factor, util, max_util, r_base, r_one,
 *      r_two, r_three, reactivity: u32; supply_cap: i128; enabled: bool }. c_factor / l_factor are fixed point with
 *      7 decimals (1e7 == 1.0). Contract structs encode as ScMap with symbol keys (scValToNative -> plain object).
 *
 *  - pool/src/storage.rs: struct PoolConfig { oracle, min_collateral, bstop_rate, status: u32, max_positions }, read with
 *      get_config. pool/src/pool/pool.rs require_action_allowed: status > 1 rejects borrows; status > 3 (frozen) also
 *      rejects supplying collateral.
 *
 * A pool that rejects borrows is listed as "disabled" with the reason, so it is never mistaken for a usable route.
 *
 * Interpretation: a market is "USDC borrowable" when the USDC reserve is in the pool, `enabled`, and `l_factor > 0`
 * (l_factor 0 means liabilities are weighted infinitely, i.e. the reserve cannot be borrowed). An RWA is collateral
 * when its reserve is `enabled` and `c_factor > 0`. Discovery only: nothing here builds transactions, and every
 * open entry stays "unverified" until route evidence exists. Templar-only fields are null (no numbers are invented).
 */

export interface BlendMarketView {
  provider: "blend";
  marketId: string; // pool contract id; one entry per collateral asset
  collateralAssetId: string;
  borrowAssetId: string;
  collateralFactor: string; // exact decimal from the 1e7 fixed point
  liabilityFactor: string;
  maintenanceRatio: null;
  liquidationRatio: null;
  borrowAprPct: null;
  availableLiquidity: null;
  minBorrow: null;
  oracle: null;
  state: "unverified" | "disabled";
  unavailableReason?: "pool_on_ice" | "pool_frozen" | "pool_in_setup";
}

const unexpected = (field: string) =>
  new AppError(502, "provider_unavailable", "blend returned an unexpected response", { provider: "blend", field });

/** 7-decimal fixed point -> exact decimal string (no floats). */
export function fixed7(n: number): string {
  const s = String(n).padStart(8, "0");
  const frac = s.slice(-7).replace(/0+$/, "");
  return frac ? `${s.slice(0, -7)}.${frac}` : s.slice(0, -7);
}

/** Why a pool in this status rejects borrows; undefined when it accepts them (0 and 1 are active). */
export function blockedReason(status: number): BlendMarketView["unavailableReason"] {
  if (status <= 1) return undefined;
  if (status <= 3) return "pool_on_ice";
  return status === 6 ? "pool_in_setup" : "pool_frozen";
}

interface ReserveCfg { cFactor: number; lFactor: number; enabled: boolean }

export class BlendDiscovery {
  config: Config;
  stellar: StellarClient;
  db: Db;
  constructor(config: Config, stellar: StellarClient, db: Db) {
    this.config = config;
    this.stellar = stellar;
    this.db = db;
  }

  private async reserveConfig(pool: string, asset: string): Promise<ReserveCfg> {
    const r = scValToNative(await this.stellar.simulateRead(pool, "get_reserve", [Address.fromString(asset).toScVal()])) as any;
    const c = r?.config;
    if (!c || !Number.isInteger(c.c_factor) || !Number.isInteger(c.l_factor) || typeof c.enabled !== "boolean")
      throw unexpected("get_reserve.config");
    return { cFactor: c.c_factor, lFactor: c.l_factor, enabled: c.enabled };
  }

  private async blocked(pool: string): Promise<BlendMarketView["unavailableReason"]> {
    const c = scValToNative(await this.stellar.simulateRead(pool, "get_config")) as any;
    if (!Number.isInteger(c?.status) || c.status < 0) throw unexpected("get_config.status");
    return blockedReason(c.status);
  }

  async markets(poolIds: string[]): Promise<BlendMarketView[]> {
    if (poolIds.length === 0) return [];
    const all = await registry.list(this.db);
    const usdc = await registry.usdc(this.db, this.config);
    if (!usdc) return [];
    const rwas = all.filter((a) => a.id !== usdc.id);
    const out: BlendMarketView[] = [];
    for (const pool of poolIds) {
      const list = scValToNative(await this.stellar.simulateRead(pool, "get_reserve_list"));
      if (!Array.isArray(list)) throw unexpected("get_reserve_list");
      const inPool = new Set(list.map(String));
      if (!inPool.has(usdc.contractId)) continue;
      const u = await this.reserveConfig(pool, usdc.contractId);
      if (!u.enabled || u.lFactor <= 0) continue;
      let status: { reason: BlendMarketView["unavailableReason"] } | undefined; // read once, only if there is an entry to show
      for (const rwa of rwas) {
        if (!inPool.has(rwa.contractId)) continue;
        const c = await this.reserveConfig(pool, rwa.contractId);
        if (!c.enabled || c.cFactor <= 0) continue;
        status ??= { reason: await this.blocked(pool) };
        out.push({
          provider: "blend", marketId: pool, collateralAssetId: rwa.id, borrowAssetId: usdc.id,
          collateralFactor: fixed7(c.cFactor), liabilityFactor: fixed7(u.lFactor),
          maintenanceRatio: null, liquidationRatio: null, borrowAprPct: null, availableLiquidity: null, minBorrow: null,
          oracle: null, state: status.reason ? "disabled" : "unverified",
          ...(status.reason ? { unavailableReason: status.reason } : {}),
        });
      }
    }
    return out;
  }
}
