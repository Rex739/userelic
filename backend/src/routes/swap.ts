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

export function swapRoutes(app: FastifyInstance, deps: Deps) {
  app.post("/v1/swap/quote", { schema: { body: QuoteBody } }, async (req) => {
    const soroswap = deps.clients.soroswap;
    if (!soroswap) throw new AppError(503, "provider_not_configured", "soroswap client is not configured");
    const svc = new SwapService(deps.config, soroswap, deps.now);
    return svc.quote(deps.db, req.body as any);
  });
}
