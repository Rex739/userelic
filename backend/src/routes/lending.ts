import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";
import type { RouteState } from "../db/schema.ts";
import { AppError } from "../errors.ts";
import { toMarketView } from "../providers/templar.ts";
import { registry } from "../registry/service.ts";

export function lendingRoutes(app: FastifyInstance, deps: Deps) {
  app.get("/v1/lending/markets", async () => {
    const templar = deps.clients.templar;
    if (!templar) throw new AppError(503, "provider_not_configured", "templar API key is not configured", { provider: "templar" });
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
}
