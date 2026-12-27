import { loadConfig } from "./config.ts";
import { buildApp, createClients } from "./app.ts";
import { syncRegistry } from "./registry/service.ts";
import { verifyRegistry } from "./registry/verify.ts";
import { createDb, runMigrations } from "./db/client.ts";
import { FlowEngine } from "./flows/engine.ts";
import { startWorker } from "./flows/worker.ts";
import { PortfolioHistory } from "./portfolio/history.ts";
import { PortfolioService } from "./portfolio/service.ts";
import { AccountFunder } from "./funding/service.ts";

const config = loadConfig(process.env);
await runMigrations(config.databaseUrl);
const db = createDb(config.databaseUrl, config.dbPoolMax);
await syncRegistry(db, config.network, { usdcTestnetContract: config.usdcTestnetContract });
// Templar (lending, prices, positions) is wired on mainnet only; see createClients.
const clients = createClients(config, fetch, db);
const now = () => new Date();
// View-only mode runs no background work: nothing is funded, submitted or retried.
const funder = config.funderSecretKey && !config.viewOnlyAddress
  ? new AccountFunder(config, config.funderSecretKey, clients.stellar!, now, (msg, detail) => app.log.warn({ detail }, msg)) : undefined;
const app = buildApp({ config, db, logger: true, fetch, now, clients, funder });
const checked = await verifyRegistry(db, clients.stellar!, config.network, (msg, err) => app.log.warn({ err }, msg));
app.log.info({ verified: checked.verified.length, unreadable: checked.unreadable }, "asset registry checked against the chain");
const engine = new FlowEngine({ config, templar: clients.templar, stellar: clients.stellar, fetch, now });
if (funder) app.log.info({ funder: funder.address, dailyLimit: config.accountFundingDailyLimit }, "new accounts are funded by the platform");
const worker = config.viewOnlyAddress ? undefined : startWorker({ db, engine, funder, now, log: (msg, err) => app.log.warn({ err }, msg) });
const warn = (msg: string, err: unknown) => app.log.warn({ err }, msg);
const history = config.viewOnlyAddress ? undefined : new PortfolioHistory(
  new PortfolioService({ config, stellar: clients.stellar!, prices: clients.prices, positions: clients.positions, now, log: warn }), now, warn).start(db);
app.addHook("onClose", async () => { await Promise.all([worker?.stop(), history?.stop()]); });

// Graceful shutdown: stop accepting requests, let in-flight ones finish, stop the worker (onClose), then exit.
let closing = false;
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    app.log.info({ signal }, "shutting down");
    app.close().then(
      () => process.exit(0),
      (err) => { app.log.error({ err }, "shutdown failed"); process.exit(1); },
    );
  });
}

await app.listen({ port: config.port, host: config.host });
