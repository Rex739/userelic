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

export async function testDb(): Promise<Db> {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder });
  return db as unknown as Db;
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
