import { loadConfig } from "./config.ts";
import { buildApp } from "./app.ts";
import { createDb, runMigrations } from "./db/client.ts";

const config = loadConfig(process.env);
await runMigrations(config.databaseUrl);
const db = createDb(config.databaseUrl);
const app = buildApp({ config, db, logger: true, fetch, now: () => new Date(), clients: {} });
await app.listen({ port: config.port, host: "0.0.0.0" });
