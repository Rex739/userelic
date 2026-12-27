import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "./config.ts";
import type { Db } from "./db/client.ts";
import type { FetchLike } from "./http.ts";
import { registerCors } from "./cors.ts";
import { registerViewOnly } from "./view-only.ts";
import { registerDocs, swaggerOptions } from "./docs.ts";
import { AppError } from "./errors.ts";
import { assetRoutes } from "./routes/assets.ts";
import { healthRoutes } from "./routes/health.ts";
import { portfolioRoutes } from "./routes/portfolio.ts";
import { liquidityRoutes } from "./routes/liquidity.ts";
import { lendingRoutes } from "./routes/lending.ts";
import { flowRoutes } from "./routes/flows.ts";
import { swapRoutes } from "./routes/swap.ts";
import { userRoutes } from "./routes/users.ts";
import { purchaseRoutes } from "./routes/purchases.ts";
import type { BorrowQuoteSource } from "./liquidity/compare.ts";
import type { PositionsSource } from "./portfolio/service.ts";
import type { PriceSource } from "./valuation/service.ts";
import { StellarClient } from "./stellar/client.ts";
import { SoroswapClient } from "./providers/soroswap.ts";
import { PrivyClient } from "./providers/privy.ts";
import { BlendDiscovery } from "./providers/blend.ts";
import { TemplarClient, TemplarPositionsSource } from "./providers/templar.ts";
import { MoonPayClient } from "./providers/moonpay.ts";
import { XoxnoClient } from "./providers/xoxno.ts";
import { AllPositions } from "./portfolio/positions.ts";

export interface Clients {
  stellar?: StellarClient;
  soroswap?: SoroswapClient;
  templar?: TemplarClient;
  xoxno?: XoxnoClient;
  blend?: BlendDiscovery;
  privy?: PrivyClient;
  moonpay?: MoonPayClient;
  prices?: PriceSource; // createClients wires the Templar implementations on mainnet when a key is configured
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
  /** Opens accounts with the platform's XLM; absent without a funder key. */
  funder?: { readonly stalled: boolean };
}

/**
 * Production clients. Templar (and the price, borrow and positions sources built on it) is wired only on mainnet
 * (its markets and prices without an API key, as those reads are public; accounts and transactions need the key):
 * Templar lends on NEAR mainnet against Stellar mainnet assets, and the universal account derived from a G key is the
 * same on both networks, so a testnet deployment must never reach it.
 */
export function createClients(config: Config, fetchFn: FetchLike, db: Db): Clients {
  const stellar = new StellarClient(config, fetchFn);
  const clients: Clients = { stellar, soroswap: new SoroswapClient(config, fetchFn) };
  if (config.network === "mainnet") {
    const templar = new TemplarClient(config, fetchFn);
    const xoxno = new XoxnoClient(stellar);
    Object.assign(clients, {
      templar, xoxno, prices: templar,
      positions: new AllPositions({ ...(config.templarApiKey ? { templar: new TemplarPositionsSource(templar) } : {}), xoxno }),
    });
    if (config.templarApiKey) clients.borrow = templar;
  }
  if (config.privyAppId && config.privyAppSecret)
    clients.privy = new PrivyClient(config.privyAppId, config.privyAppSecret, fetchFn);
  if (config.moonpay) clients.moonpay = new MoonPayClient(config.network, config.moonpay, fetchFn);
  if (config.blendPools.length) clients.blend = new BlendDiscovery(config, stellar, db);
  return clients;
}

/** Per-IP budget shared by every proof-of-work-heavy route (lending account/deposit/borrow/repay/withdraw, refresh). */
export const POW_LIMIT_PER_MIN = 5;
export type RouteHook = (req: FastifyRequest, reply: FastifyReply) => Promise<void>;

/**
 * One fixed-window counter per IP shared by a group of routes. @fastify/rate-limit gives each route-level config its
 * own store (LocalStore.child), so per-route limits (even with groupId) cannot share a budget across routes.
 */
export function sharedLimit(max: number, windowMs: number): RouteHook {
  const hits = new Map<string, { n: number; start: number }>();
  return async (req, reply) => {
    const now = Date.now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (now - v.start >= windowMs) hits.delete(k);
    let h = hits.get(req.ip);
    if (!h || now - h.start >= windowMs) { h = { n: 0, start: now }; hits.set(req.ip, h); }
    h.n++;
    reply.header("x-ratelimit-limit", max).header("x-ratelimit-remaining", Math.max(0, max - h.n));
    if (h.n > max) {
      const retryAfterSec = Math.ceil((h.start + windowMs - now) / 1000);
      reply.header("retry-after", retryAfterSec);
      throw new AppError(429, "rate_limited", "too many requests; retry later", { limit: max, retryAfter: `${retryAfterSec} seconds` });
    }
  };
}

export const POST_LIMIT_PER_MIN = 60;
export const GET_LIMIT_PER_MIN = 300;

export function buildApp(deps: Deps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false, trustProxy: deps.config.trustProxy });

  registerCors(app, deps.config.corsOrigins);
  if (deps.config.viewOnlyAddress) registerViewOnly(app);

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
  app.register(swagger, swaggerOptions);
  registerDocs(app);
  app.register(rateLimit, {
    // Defaults for every route: 60/min per IP for POST, 300/min for everything else. The proof-of-work routes opt out
    // (config.rateLimit: false) and share the stricter `powLimit` budget instead.
    global: true,
    max: (req) => (req.method === "POST" ? POST_LIMIT_PER_MIN : GET_LIMIT_PER_MIN),
    timeWindow: 60_000,
    keyGenerator: (req) => `${req.method === "POST" ? "post" : "get"}:${req.ip}`,
    errorResponseBuilder: (_req, ctx) =>
      new AppError(429, "rate_limited", "too many requests; retry later", { limit: ctx.max, retryAfter: ctx.after }),
  });
  const powLimit = sharedLimit(POW_LIMIT_PER_MIN, 60_000); // per app, so each instance (and test) has its own
  app.register(async (scope) => {
    scope.get("/v1/openapi.json", { schema: { hide: true } }, async () => app.swagger());
    healthRoutes(scope, deps);
    userRoutes(scope, deps);
    purchaseRoutes(scope, deps);
    assetRoutes(scope, deps);
    swapRoutes(scope, deps);
    portfolioRoutes(scope, deps);
    liquidityRoutes(scope, deps);
    lendingRoutes(scope, deps, powLimit);
    flowRoutes(scope, deps, powLimit);
  });
  return app;
}
