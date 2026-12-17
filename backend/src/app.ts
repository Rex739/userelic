import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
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

export const POST_LIMIT_PER_MIN = 60;
export const GET_LIMIT_PER_MIN = 300;

export function buildApp(deps: Deps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false, trustProxy: deps.config.trustProxy });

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

  // Plugins first, then every route in a child scope: both plugins hook route registration (onRoute), so only
  // routes declared after them are documented and limited.
  app.register(swagger, {
    openapi: { info: { title: "userelic backend", version: "0.1.0" }, servers: [{ url: "/" }] },
  });
  app.register(rateLimit, {
    // Defaults for every route: 60/min per IP for POST, 300/min for everything else. Routes that set
    // config.rateLimit (the lending and refresh routes, 5/min) override these.
    global: true,
    max: (req) => (req.method === "POST" ? POST_LIMIT_PER_MIN : GET_LIMIT_PER_MIN),
    timeWindow: 60_000,
    keyGenerator: (req) => `${req.method === "POST" ? "post" : "get"}:${req.ip}`,
    errorResponseBuilder: (_req, ctx) =>
      new AppError(429, "rate_limited", "too many requests; retry later", { limit: ctx.max, retryAfter: ctx.after }),
  });
  app.register(async (scope) => {
    scope.get("/v1/openapi.json", { schema: { hide: true } }, async () => app.swagger());
    healthRoutes(scope, deps);
    assetRoutes(scope, deps);
    swapRoutes(scope, deps);
    portfolioRoutes(scope, deps);
    liquidityRoutes(scope, deps);
    lendingRoutes(scope, deps);
    flowRoutes(scope, deps);
  });
  return app;
}
