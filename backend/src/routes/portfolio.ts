import { Type } from "@sinclair/typebox";
import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";
import { AppError } from "../errors.ts";
import { PortfolioResponse, TransactionsResponse, responses } from "../schemas.ts";
import { chainActivity } from "../portfolio/chain-activity.ts";
import { PortfolioService, TransactionsService } from "../portfolio/service.ts";

const Params = Type.Object({ address: Type.String() });
const TxQuery = Type.Object({
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
  cursor: Type.Optional(Type.String()),
});

export function portfolioRoutes(app: FastifyInstance, deps: Deps) {
  app.get("/v1/portfolio/:address", { schema: { params: Params, response: responses(PortfolioResponse) } }, async (req) => {
    const { stellar, prices, positions } = deps.clients;
    if (!stellar) throw new AppError(503, "provider_not_configured", "stellar client is not configured");
    const log = (msg: string, err: unknown) => req.log.warn({ err }, msg);
    return new PortfolioService({ config: deps.config, stellar, prices, positions, now: deps.now, log })
      .get(deps.db, (req.params as { address: string }).address);
  });

  app.get("/v1/transactions/:address", { schema: { params: Params, querystring: TxQuery, response: responses(TransactionsResponse) } }, async (req) => {
    const q = req.query as { limit?: number; cursor?: string };
    const log = (msg: string, err: unknown) => req.log.warn({ err }, msg);
    const { address } = req.params as { address: string };
    if (deps.clients.stellar && address === deps.config.viewOnlyAddress)
      return chainActivity(deps.clients.stellar, address, q.limit ?? 50, q.cursor);
    return new TransactionsService(deps.clients.stellar, log).list(deps.db, address, q.limit ?? 50, q.cursor);
  });
}
