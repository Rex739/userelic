import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import type { Config } from "./config.ts";
import type { Db } from "./db/client.ts";
import type { FetchLike } from "./http.ts";
import { AppError } from "./errors.ts";
import { assetRoutes } from "./routes/assets.ts";
import { healthRoutes } from "./routes/health.ts";
import { portfolioRoutes } from "./routes/portfolio.ts";
import { liquidityRoutes } from "./routes/liquidity.ts";
import { lendingRoutes } from "./routes/lending.ts";
import { flowRoutes } from "./routes/flows.ts";
import { swapRoutes } from "./routes/swap.ts";
import type { BorrowQuoteSource } from "./liquidity/compare.ts";
import type { PositionsSource } from "./portfolio/service.ts";
import type { PriceSource } from "./valuation/service.ts";
import type { StellarClient } from "./stellar/client.ts";
import type { SoroswapClient } from "./providers/soroswap.ts";
import type { BlendDiscovery } from "./providers/blend.ts";
import type { TemplarClient } from "./providers/templar.ts";

export interface Clients {
  stellar?: StellarClient;
  soroswap?: SoroswapClient;
  templar?: TemplarClient;
  blend?: BlendDiscovery;
  prices?: PriceSource; // server.ts wires the Templar implementations when a key is configured
  positions?: PositionsSource;
  borrow?: BorrowQuoteSource;
}

export interface Deps {
  config: Config;
  db: Db;
  logger?: boolean | object; // Fastify logger option; default off
  fetch: FetchLike;
  now: () => Date;
  clients: Clients; // later tasks add fields
}

export function buildApp(deps: Deps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.status).send({
        error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
      });
    }
    if (err?.validation) {
      return reply.status(400).send({
        error: { code: "invalid_request", message: err.message, details: { validation: err.validation } },
      });
    }
    if (err?.statusCode && err.statusCode < 500) {
      return reply.status(err.statusCode).send({
        error: { code: "invalid_request", message: err.message },
      });
    }
    req.log.error({ err }, "unhandled error");
    return reply.status(500).send({ error: { code: "internal_error", message: "internal error" } });
  });

  app.setNotFoundHandler((_req, reply) =>
    reply.status(404).send({ error: { code: "not_found", message: "route not found" } }));

  healthRoutes(app, deps);
  assetRoutes(app, deps);
  swapRoutes(app, deps);
  portfolioRoutes(app, deps);
  liquidityRoutes(app, deps);
  // Per-route limits only (routes opt in with config.rateLimit); Task 13 adds the global limiter. The limiter's
  // onRoute hook must exist before a limited route is declared, so those routes are registered after it.
  app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_req, ctx) =>
      new AppError(429, "rate_limited", "too many requests; retry later", { limit: ctx.max, retryAfter: ctx.after }),
  });
  app.register(async (scope) => {
    lendingRoutes(scope, deps);
    flowRoutes(scope, deps);
  });
  return app;
}
