import { Type } from "@sinclair/typebox";
import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";
import { AppError } from "../errors.ts";
import { CompareResponse, responses } from "../schemas.ts";
import { LiquidityService } from "../liquidity/compare.ts";
import { SwapService } from "../swap/service.ts";

const Body = Type.Object({ assetId: Type.String(), amount: Type.String() });

export function liquidityRoutes(app: FastifyInstance, deps: Deps) {
  app.post("/v1/liquidity/compare", { schema: { body: Body, response: responses(CompareResponse) } }, async (req) => {
    const { soroswap, stellar, prices, borrow, xoxno } = deps.clients;
    if (!soroswap) throw new AppError(503, "provider_not_configured", "soroswap client is not configured");
    if (!stellar) throw new AppError(503, "provider_not_configured", "stellar client is not configured");
    const maxCollateralValue = deps.config.xoxnoMaxDeposit;
    // Offered only while loans can be taken there, and never for more collateral than we allow one wallet.
    const xoxnoLoans = xoxno && maxCollateralValue > 0n && !deps.config.viewOnlyAddress
      ? { borrowOptions: async (id: string, amount: bigint) => (await xoxno.borrowOptions(id, amount)).map((o) => ({ ...o, maxCollateralValue })) } : undefined;
    const swap = new SwapService(deps.config, soroswap, stellar, deps.now);
    const log = (msg: string, err: unknown) => req.log.warn({ err }, msg);
    return new LiquidityService({ config: deps.config, swap, prices, borrow, xoxno: xoxnoLoans, now: deps.now, log })
      .compare(deps.db, req.body as { assetId: string; amount: string });
  });
}
