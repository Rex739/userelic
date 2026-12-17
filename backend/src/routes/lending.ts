import { Type } from "@sinclair/typebox";
import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";
import type { RouteState } from "../db/schema.ts";
import { AppError, badRequest } from "../errors.ts";
import { isStellarAccount } from "../http.ts";
import { toMarketView } from "../providers/templar.ts";
import { registry } from "../registry/service.ts";
import { AccountService } from "../templar/account.ts";

export const ACCOUNT_RATE_LIMIT_PER_MIN = 5;
const AccountBody = Type.Object({ address: Type.String() });
const notConfigured = () => new AppError(503, "provider_not_configured", "templar API key is not configured", { provider: "templar" });

export function lendingRoutes(app: FastifyInstance, deps: Deps) {
  app.get("/v1/lending/markets", async () => {
    const templar = deps.clients.templar;
    if (!templar) throw notConfigured();
    const markets = [];
    for (const m of await templar.markets()) {
      if (m.status !== undefined && m.status !== "active") continue;
      const view = toMarketView(m);
      let state: RouteState = "unverified";
      if (view.collateralAssetId) {
        try {
          state = (await registry.get(deps.db, view.collateralAssetId)).capabilities.borrow_templar?.state ?? "unverified";
        } catch (e) {
          if (!(e instanceof AppError && e.code === "unknown_asset")) throw e; // not in this network's registry
        }
      }
      markets.push({ ...view, state });
    }
    return { markets };
  });

  // Universal account for a Stellar key: exists, or the SEP-53 create message to sign (Task 11 wraps this in a flow).
  // Rate-limited: a missing account costs ~2^17 server-side hashes of proof-of-work.
  app.post("/v1/lending/account", {
    schema: { body: AccountBody },
    config: { rateLimit: { max: ACCOUNT_RATE_LIMIT_PER_MIN, timeWindow: 60_000 } },
  }, async (req) => {
    const { address } = req.body as { address: string };
    if (!isStellarAccount(address)) throw badRequest("invalid_address", "expected a Stellar G... account address");
    const templar = deps.clients.templar;
    if (!templar) throw notConfigured();
    return new AccountService(templar, deps.config, deps.fetch).ensure(deps.db, address);
  });
}
