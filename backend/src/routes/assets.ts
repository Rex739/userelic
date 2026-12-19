import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";
import { AssetsResponse, responses } from "../schemas.ts";
import { registry } from "../registry/service.ts";
import type { Asset } from "../registry/service.ts";

export const assetView = (a: Asset) => ({
  id: a.id, code: a.code, issuer: a.issuer, contractId: a.contractId, decimals: a.decimals,
  provider: a.provider, exposure: a.exposure, minBuy: a.minBuy, notes: a.notes, routes: a.capabilities,
});

export function assetRoutes(app: FastifyInstance, deps: Deps) {
  app.get("/v1/assets", { schema: { response: responses(AssetsResponse) } }, async () => ({ assets: (await registry.list(deps.db)).map(assetView) }));
}
