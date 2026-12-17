import { Type } from "@sinclair/typebox";
import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";
import { AppError } from "../errors.ts";
import { SwapService } from "../swap/service.ts";

const QuoteBody = Type.Object({
  assetId: Type.String(),
  side: Type.Union([Type.Literal("buy"), Type.Literal("sell")]),
  amount: Type.String(), // validated by parseAmount (invalid_amount) before any provider call
  address: Type.Optional(Type.String()),
});

const BuildBody = Type.Object({ quoteId: Type.String(), address: Type.String() });
const SubmitBody = Type.Object({ quoteId: Type.String(), address: Type.String(), signedXdr: Type.String({ minLength: 1 }) });

export function swapRoutes(app: FastifyInstance, deps: Deps) {
  const service = () => {
    const { soroswap, stellar } = deps.clients;
    if (!soroswap) throw new AppError(503, "provider_not_configured", "soroswap client is not configured");
    if (!stellar) throw new AppError(503, "provider_not_configured", "stellar client is not configured");
    return new SwapService(deps.config, soroswap, stellar, deps.now);
  };
  app.post("/v1/swap/quote", { schema: { body: QuoteBody } }, async (req) => service().quote(deps.db, req.body as any));
  app.post("/v1/swap/build", { schema: { body: BuildBody } }, async (req) => service().build(deps.db, req.body as any));
  app.post("/v1/swap/submit", { schema: { body: SubmitBody } }, async (req) => service().submit(deps.db, req.body as any));
}
