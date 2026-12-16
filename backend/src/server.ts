import { loadConfig } from "./config.ts";
import { buildApp } from "./app.ts";

const config = loadConfig(process.env);
// Task 2 creates the database handle here and passes it as `db`.
const app = buildApp({ config, fetch, now: () => new Date(), clients: {} });
await app.listen({ port: config.port, host: "0.0.0.0" });
