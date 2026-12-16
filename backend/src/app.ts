import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import type { Config } from "./config.ts";
import type { FetchLike } from "./http.ts";
import { AppError } from "./errors.ts";
import { healthRoutes } from "./routes/health.ts";

export interface Deps {
  config: Config;
  db?: unknown; // Task 2 adds the typed database handle
  fetch: FetchLike;
  now: () => Date;
  clients: Record<string, unknown>; // filled by later tasks
}

export function buildApp(deps: Deps): FastifyInstance {
  const app = Fastify({ logger: false });

  app.setErrorHandler((err: any, _req, reply) => {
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
    return reply.status(500).send({ error: { code: "internal_error", message: "internal error" } });
  });

  app.setNotFoundHandler((_req, reply) =>
    reply.status(404).send({ error: { code: "not_found", message: "route not found" } }));

  healthRoutes(app, deps);
  return app;
}
