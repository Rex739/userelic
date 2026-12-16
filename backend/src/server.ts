import { loadConfig } from "./config.ts";
import { buildApp } from "./app.ts";
import { syncRegistry } from "./registry/service.ts";
import { StellarClient } from "./stellar/client.ts";
import { SoroswapClient } from "./providers/soroswap.ts";
import { createDb, runMigrations } from "./db/client.ts";

const config = loadConfig(process.env);
await runMigrations(config.databaseUrl);
const db = createDb(config.databaseUrl);
await syncRegistry(db, config.network, { usdcTestnetContract: process.env.USDC_TESTNET_CONTRACT });
const app = buildApp({ config, db, logger: true, fetch, now: () => new Date(), clients: { stellar: new StellarClient(config, fetch), soroswap: new SoroswapClient(config, fetch) } });
await app.listen({ port: config.port, host: "0.0.0.0" });
