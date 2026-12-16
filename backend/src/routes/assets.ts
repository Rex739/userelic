import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";
import { registry } from "../registry/service.ts";
import type { Asset } from "../registry/service.ts";

export const assetView = (a: Asset) => ({
  id: a.id, code: a.code, issuer: a.issuer, contractId: a.contractId, decimals: a.decimals,
  provider: a.provider, exposure: a.exposure, notes: a.notes, routes: a.capabilities,
});

export function assetRoutes(app: FastifyInstance, deps: Deps) {
  app.get("/v1/assets", async () => ({ assets: (await registry.list(deps.db)).map(assetView) }));
}
