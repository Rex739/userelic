import { fileURLToPath } from "node:url";
import { eq, notInArray } from "drizzle-orm";
import type { Config, Network } from "../config.ts";
import type { Db } from "../db/client.ts";
import { assets } from "../db/schema.ts";
import type { Capabilities, RouteName } from "../db/schema.ts";
import { notFound } from "../errors.ts";
import { loadEvidence } from "./evidence.ts";
import type { Evidence } from "./evidence.ts";
import { ROUTE_NAMES, seedFor, usdcAssetId } from "./seed.ts";
import type { SeedAsset } from "./seed.ts";

export type Asset = typeof assets.$inferSelect;

const required = (route: string) => (route === "buy" || route === "sell" ? 2 : 1);

export class RegistryService {
  /**
   * Upsert the network's seed and delete every other row, in one transaction: the registry only ever holds the
   * configured network's assets (a database once synced for testnet must not keep its rows on mainnet).
   */
  async sync(db: Db, seed: SeedAsset[], evidence: Evidence[], network: Network, now = new Date()): Promise<void> {
    await db.transaction(async (tx) => {
      if (seed.length) await tx.delete(assets).where(notInArray(assets.id, seed.map((s) => s.id)));
      else await tx.delete(assets);
      await this.upsert(tx as unknown as Db, seed, evidence, network, now);
    });
  }

  private async upsert(db: Db, seed: SeedAsset[], evidence: Evidence[], network: Network, now: Date): Promise<void> {
    for (const s of seed) {
      const capabilities = {} as Capabilities;
      for (const r of ROUTE_NAMES) {
        const ev = evidence.filter((e) => e.assetId === s.id && e.route === r && e.network === network);
        const hashes = ev.flatMap((e) => e.hashes.map((hash) => ({ hash, network, at: e.at })));
        const seedState = s.capabilities[r];
        const live = seedState !== "disabled" && new Set(hashes.map((h) => h.hash)).size >= required(r);
        capabilities[r] = { state: live ? "live" : seedState, evidence: seedState === "disabled" ? [] : hashes };
      }
      const row = {
        code: s.code, issuer: s.issuer, contractId: s.contractId, decimals: s.decimals, kind: s.kind,
        provider: s.provider, exposure: s.exposure, minBuy: s.minBuy ?? null, notes: s.notes, capabilities, updatedAt: now,
      };
      await db.insert(assets).values({ id: s.id, ...row }).onConflictDoUpdate({ target: assets.id, set: row });
    }
  }

  list(db: Db): Promise<Asset[]> {
    return db.select().from(assets).orderBy(assets.code);
  }

  async get(db: Db, id: string): Promise<Asset> {
    const [a] = await db.select().from(assets).where(eq(assets.id, id));
    if (!a) throw notFound("unknown_asset", `unknown asset ${id}`, { id });
    return a;
  }

  /** USDC for the configured network, looked up by its seeded canonical id (never by code). */
  async usdc(db: Db, config: Pick<Config, "network" | "usdcTestnetContract">): Promise<Asset | undefined> {
    const id = usdcAssetId(config);
    if (!id) return undefined;
    const [a] = await db.select().from(assets).where(eq(assets.id, id));
    return a;
  }

  async byContract(db: Db, contractId: string): Promise<Asset | undefined> {
    const [a] = await db.select().from(assets).where(eq(assets.contractId, contractId));
    return a;
  }
}

export const registry = new RegistryService();

export const EVIDENCE_PATH = fileURLToPath(new URL("../../evidence/routes.json", import.meta.url));

/** Seed + evidence sync used at startup (server.ts) and by testApp. */
export async function syncRegistry(
  db: Db, network: Network,
  opts: { usdcTestnetContract?: string; evidence?: Evidence[] } = {},
): Promise<void> {
  await registry.sync(db, seedFor(network, opts.usdcTestnetContract), opts.evidence ?? loadEvidence(EVIDENCE_PATH), network);
}

export type { RouteName };
