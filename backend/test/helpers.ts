import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { after, getTestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { buildApp } from "../src/app.ts";
import type { Deps } from "../src/app.ts";
import type { Config } from "../src/config.ts";
import type { Db } from "../src/db/client.ts";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../src/db/schema.ts";
import { migrationsFolder } from "../src/db/client.ts";
import { syncRegistry } from "../src/registry/service.ts";
import { StellarClient } from "../src/stellar/client.ts";
import { SoroswapClient } from "../src/providers/soroswap.ts";
import { StrKey } from "@stellar/stellar-sdk";

export const TEST_USDC_CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 1));

type Handler = (req: Request) => Response | object | Promise<Response | object>;

export type FakeFetch = typeof fetch & { calls: Request[]; unmatched: string[] };

export function fakeFetch(routes: Record<string, Handler>): FakeFetch {
  const calls: Request[] = [];
  const unmatched: string[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    init?.signal?.throwIfAborted();
    const req = new Request(input, init);
    calls.push(req);
    const u = new URL(req.url);
    const key = `${req.method} ${u.origin}${u.pathname}`;
    const h = routes[key] ?? routes[`${req.method} ${req.url}`];
    if (!h) {
      unmatched.push(key);
      const err = new Error(`fakeFetch: unmatched request ${key}`);
      err.name = "FakeFetchUnmatched";
      throw err;
    }
    const out = await h(req);
    return out instanceof Response ? out : Response.json(out);
  }) as FakeFetch;
  fn.calls = calls;
  fn.unmatched = unmatched;
  return fn;
}

export const testConfig: Config = {
  network: "testnet",
  port: 0, host: "127.0.0.1",
  databaseUrl: "postgres://test",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  templarBaseUrl: "https://api.templarfi.org/v1",
  soroswapBaseUrl: "https://api.soroswap.finance",
  nearRpcUrl: "https://rpc.mainnet.near.org",
  blendPools: [],
  trustProxy: false,
  corsOrigins: ["*"],
  dbPoolMax: 20,
  accountFundingStroops: 25_000_000n,
  accountFundingDailyLimit: 50,
  setupFeeUnits: 3_000_000n,
  xoxnoMaxDeposit: 5_000_000_000n,
  usdcTestnetContract: TEST_USDC_CONTRACT,
};

/**
 * An empty, fully migrated database on disk: starting from it takes about 1 s, creating one about 6 s. The file name
 * covers the migrations and the PGlite version, so a change to either builds a new one. Safe to delete at any time.
 */
async function buildTemplate(): Promise<Blob> {
  const hash = createHash("sha256");
  for (const entry of readdirSync(migrationsFolder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => `${e.parentPath}/${e.name}`).sort())
    hash.update(entry.slice(migrationsFolder.length)).update("\0").update(readFileSync(entry)).update("\0");
  hash.update(readFileSync(new URL("../node_modules/@electric-sql/pglite/package.json", import.meta.url)));
  const folder = fileURLToPath(new URL("../node_modules/.cache/", import.meta.url));
  const file = `${folder}test-db-${hash.digest("hex").slice(0, 16)}.tar`;
  try {
    return new Blob([readFileSync(file)]);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  const client = new PGlite();
  await migrate(drizzle(client, { schema }), { migrationsFolder });
  const data = Buffer.from(await (await client.dumpDataDir("none")).arrayBuffer());
  await client.close();
  mkdirSync(folder, { recursive: true });
  // Test files run in parallel: rename so that none of them reads half a file.
  writeFileSync(`${file}.${process.pid}`, data);
  renameSync(`${file}.${process.pid}`, file);
  return new Blob([data]);
}

// Each database holds a whole Postgres in memory and keeps the process alive until it is closed. One opened inside a
// test is closed when that test ends; one opened at the top of a file is shared, so it is closed after the last test.
const shared: PGlite[] = [];
after(async () => { await Promise.all(shared.splice(0).map((c) => c.close())); });

let template: Promise<Blob> | undefined;
export async function testDb(): Promise<Db> {
  // Read before the await: after it, this is the context of whichever test first built the template.
  const t = getTestContext();
  const client = new PGlite({ loadDataDir: await (template ??= buildTemplate()) });
  if (t && "after" in t) {
    let opened: PGlite | undefined = client;
    // The runner keeps finished tests and their hooks, so let go of the database as well as closing it.
    t.after(async () => { const c = opened; opened = undefined; await c?.close(); });
  } else shared.push(client);
  await client.waitReady;
  return drizzle(client, { schema }) as unknown as Db;
}

export async function testApp(over: Partial<Deps> = {}) {
  const config = over.config ?? testConfig;
  const db = over.db ?? (await testDb());
  await syncRegistry(db, config.network, { usdcTestnetContract: config.usdcTestnetContract ?? TEST_USDC_CONTRACT, evidence: [] });
  const fetchFn = over.fetch ?? fakeFetch({});
  const app = buildApp({
    now: () => new Date(),
    db,
    ...over,
    fetch: fetchFn,
    clients: over.clients ?? { stellar: new StellarClient(config, fetchFn), soroswap: new SoroswapClient(config, fetchFn) },
    config,
  });
  await app.ready();
  return app;
}
