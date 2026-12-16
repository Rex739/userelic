import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";

export function healthRoutes(app: FastifyInstance, deps: Deps) {
  app.get("/v1/health", async () => ({
    ok: true,
    network: deps.config.network,
    providers: {
      soroswap: deps.config.soroswapApiKey ? "configured" : "missing_key",
      templar: deps.config.templarApiKey ? "configured" : "missing_key",
    },
  }));
}
