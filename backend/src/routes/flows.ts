import { Type } from "@sinclair/typebox";
import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";
import { FlowEngine } from "../flows/engine.ts";

const Params = Type.Object({ id: Type.String() });
const SignBody = Type.Object({ signedXdr: Type.Optional(Type.String()), signature: Type.Optional(Type.String()) });

export const flowEngine = (deps: Deps) => new FlowEngine({
  config: deps.config, templar: deps.clients.templar, stellar: deps.clients.stellar, fetch: deps.fetch, now: deps.now,
});

export function flowRoutes(app: FastifyInstance, deps: Deps) {
  // Reading a flow also runs whatever is due (and refreshes an expired message or transaction to sign).
  app.get("/v1/flows/:id", { schema: { params: Params } }, async (req) =>
    flowEngine(deps).advance(deps.db, (req.params as { id: string }).id));

  app.post("/v1/flows/:id/sign", { schema: { params: Params, body: SignBody } }, async (req) =>
    flowEngine(deps).sign(deps.db, (req.params as { id: string }).id, req.body as { signedXdr?: string; signature?: string }));
}
