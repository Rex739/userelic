import { Type } from "@sinclair/typebox";
import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";
import { FlowEngine } from "../flows/engine.ts";

const Params = Type.Object({ id: Type.String() });
const SignBody = Type.Object({ signedXdr: Type.Optional(Type.String()), signature: Type.Optional(Type.String()) });

export const flowEngine = (deps: Deps) => new FlowEngine({
  config: deps.config, templar: deps.clients.templar, stellar: deps.clients.stellar, fetch: deps.fetch, now: deps.now,
});

/** Same per-IP budget as account creation: a refresh can cost a proof-of-work. */
export const FLOW_REFRESH_RATE_LIMIT_PER_MIN = 5;

export function flowRoutes(app: FastifyInstance, deps: Deps) {
  // Reading a flow runs backend work that is due, without queueing behind a request that holds the flow (falls back
  // to the stored view) and without rebuilding an expired signing payload (shown with `expired: true`).
  app.get("/v1/flows/:id", { schema: { params: Params } }, async (req) =>
    flowEngine(deps).advance(deps.db, (req.params as { id: string }).id, { wait: false, refresh: false }));

  // Explicitly rebuild an expired message or transaction to sign (new block reference + proof-of-work).
  app.post("/v1/flows/:id/refresh", {
    schema: { params: Params },
    config: { rateLimit: { max: FLOW_REFRESH_RATE_LIMIT_PER_MIN, timeWindow: 60_000 } },
  }, async (req) => flowEngine(deps).advance(deps.db, (req.params as { id: string }).id));

  app.post("/v1/flows/:id/sign", { schema: { params: Params, body: SignBody } }, async (req) =>
    flowEngine(deps).sign(deps.db, (req.params as { id: string }).id, req.body as { signedXdr?: string; signature?: string }));
}
