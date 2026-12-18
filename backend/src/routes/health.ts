import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";

export function healthRoutes(app: FastifyInstance, deps: Deps) {
  app.get("/v1/health", async () => ({
    ok: true,
    network: deps.config.network,
    providers: {
      soroswap: deps.config.soroswapApiKey ? "configured" : "missing_key",
      // Templar lending is mainnet-only (see createClients); on testnet it is never wired, key or not.
      templar: deps.config.network !== "mainnet" ? "unsupported_network" : deps.config.templarApiKey ? "configured" : "missing_key",
    },
  }));
}
