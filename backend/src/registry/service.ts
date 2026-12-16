import { eq } from "drizzle-orm";
import type { Network } from "../config.ts";
import type { Db } from "../db/client.ts";
import { assets } from "../db/schema.ts";
import type { Capabilities, RouteName } from "../db/schema.ts";
import { notFound } from "../errors.ts";
import { loadEvidence } from "./evidence.ts";
import type { Evidence } from "./evidence.ts";
import { ROUTE_NAMES, seedFor } from "./seed.ts";
import type { SeedAsset } from "./seed.ts";

export type Asset = typeof assets.$inferSelect;

const required = (route: string) => (route === "buy" || route === "sell" ? 2 : 1);

export class RegistryService {
  async sync(db: Db, seed: SeedAsset[], evidence: Evidence[], network: Network, now = new Date()): Promise<void> {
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
        provider: s.provider, exposure: s.exposure, notes: s.notes, capabilities, updatedAt: now,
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

  async byContract(db: Db, contractId: string): Promise<Asset | undefined> {
    const [a] = await db.select().from(assets).where(eq(assets.contractId, contractId));
    return a;
  }
}

export const registry = new RegistryService();

export const EVIDENCE_PATH = new URL("../../evidence/routes.json", import.meta.url).pathname;

/** Seed + evidence sync used at startup (server.ts) and by testApp. */
export async function syncRegistry(
  db: Db, network: Network,
  opts: { usdcTestnetContract?: string; evidence?: Evidence[] } = {},
): Promise<void> {
  await registry.sync(db, seedFor(network, opts.usdcTestnetContract), opts.evidence ?? loadEvidence(EVIDENCE_PATH), network);
}

export type { RouteName };
