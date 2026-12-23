import type { FastifyInstance } from "fastify";

const EXPOSED = "retry-after, x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset";

/**
 * CORS for the browser frontend. The API is cookie-less (`/v1/me` uses a bearer token), so credentials are never allowed. Must be
 * registered before the rate limiter: preflights are answered here and never spend a caller's budget, and a 429
 * still carries the headers the browser needs to show it.
 */
export function registerCors(app: FastifyInstance, origins: string[]): void {
  if (!origins.length) return;
  const any = origins.includes("*");
  app.addHook("onRequest", async (req, reply) => {
    const origin = req.headers.origin;
    if (!any) reply.header("vary", "Origin");
    if (!origin || !(any || origins.includes(origin))) return;
    reply.header("access-control-allow-origin", any ? "*" : origin).header("access-control-expose-headers", EXPOSED);
    if (req.method === "OPTIONS" && req.headers["access-control-request-method"])
      return reply.header("access-control-allow-methods", "GET, POST").header("access-control-allow-headers", "authorization, content-type")
        .header("access-control-max-age", "600").status(204).send();
  });
}
