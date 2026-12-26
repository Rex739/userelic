import { Type } from "@sinclair/typebox";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Deps, RouteHook } from "../app.ts";
import { assertLendingNetwork } from "./lending.ts";
import { FlowResponse, responses } from "../schemas.ts";
import { assertOwner } from "./owner.ts";
import { FlowEngine, flowAddress } from "../flows/engine.ts";

const Params = Type.Object({ id: Type.String() });
const SignBody = Type.Object({ signedXdr: Type.Optional(Type.String()), signature: Type.Optional(Type.String()) });

export const flowEngine = (deps: Deps) => new FlowEngine({
  config: deps.config, templar: deps.clients.templar, stellar: deps.clients.stellar, fetch: deps.fetch, now: deps.now,
});

/** A refresh can cost a proof-of-work: it shares the lending routes' per-IP budget (app.ts POW_LIMIT_PER_MIN). */
export const FLOW_REFRESH_RATE_LIMIT_PER_MIN = 5;

// Every flow type (account, deposit, borrow, repay, withdraw) is a Templar lending flow, so refresh and sign are
// mainnet-only like the lending routes.
export function flowRoutes(app: FastifyInstance, deps: Deps, powLimit: RouteHook) {
  /** The flow id, once the caller is known to be allowed to change it. */
  const ownFlow = async (req: FastifyRequest) => {
    assertLendingNetwork(deps.config);
    const { id } = req.params as { id: string };
    await assertOwner(deps, req, await flowAddress(deps.db, id));
    return id;
  };

  // Reading a flow runs backend work that is due, without queueing behind a request that holds the flow (falls back
  // to the stored view) and without rebuilding an expired signing payload (shown with `expired: true`).
  app.get("/v1/flows/:id", { schema: { params: Params, response: responses(FlowResponse) } }, async (req) =>
    flowEngine(deps).advance(deps.db, (req.params as { id: string }).id, { wait: false, refresh: false }));

  // Explicitly rebuild an expired message or transaction to sign (new block reference + proof-of-work).
  app.post("/v1/flows/:id/refresh", {
    schema: { params: Params, response: responses(FlowResponse) }, config: { rateLimit: false }, onRequest: powLimit,
  }, async (req) => {
    const id = await ownFlow(req);
    return flowEngine(deps).advance(deps.db, id);
  });

  // Stop an action that waits for a signature. Money already moved can then be returned (POST /v1/lending/return).
  app.post("/v1/flows/:id/cancel", { schema: { params: Params, response: responses(FlowResponse) } }, async (req) =>
    flowEngine(deps).cancel(deps.db, await ownFlow(req)));

  app.post("/v1/flows/:id/sign", { schema: { params: Params, body: SignBody, response: responses(FlowResponse) } }, async (req) => {
    return flowEngine(deps).sign(deps.db, await ownFlow(req), req.body as { signedXdr?: string; signature?: string });
  });
}
