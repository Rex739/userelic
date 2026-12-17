import { loadConfig } from "./config.ts";
import { buildApp } from "./app.ts";
import { syncRegistry } from "./registry/service.ts";
import { StellarClient } from "./stellar/client.ts";
import { SoroswapClient } from "./providers/soroswap.ts";
import { TemplarClient, TemplarPositionsSource } from "./providers/templar.ts";
import { BlendDiscovery } from "./providers/blend.ts";
import type { Clients } from "./app.ts";
import { createDb, runMigrations } from "./db/client.ts";
import { FlowEngine } from "./flows/engine.ts";
import { startWorker } from "./flows/worker.ts";

const config = loadConfig(process.env);
await runMigrations(config.databaseUrl);
const db = createDb(config.databaseUrl);
await syncRegistry(db, config.network, { usdcTestnetContract: process.env.USDC_TESTNET_CONTRACT });
const clients: Clients = { stellar: new StellarClient(config, fetch), soroswap: new SoroswapClient(config, fetch) };
if (config.templarApiKey) {
  const templar = new TemplarClient(config, fetch);
  Object.assign(clients, { templar, prices: templar, borrow: templar, positions: new TemplarPositionsSource(templar) });
}
if (config.blendPools.length) clients.blend = new BlendDiscovery(config, clients.stellar!, db);
const now = () => new Date();
const app = buildApp({ config, db, logger: true, fetch, now, clients });
const engine = new FlowEngine({ config, templar: clients.templar, stellar: clients.stellar, fetch, now });
const worker = startWorker({ db, engine, now, log: (msg, err) => app.log.warn({ err }, msg) });
app.addHook("onClose", () => worker.stop());
await app.listen({ port: config.port, host: "0.0.0.0" });
