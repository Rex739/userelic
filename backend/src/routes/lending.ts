import { Type } from "@sinclair/typebox";
import type { FastifyInstance } from "fastify";
import type { Deps } from "../app.ts";
import type { RouteState } from "../db/schema.ts";
import { AppError, badRequest } from "../errors.ts";
import { isStellarAccount } from "../http.ts";
import type { BlendMarketView } from "../providers/blend.ts";
import { toMarketView } from "../providers/templar.ts";
import { registry } from "../registry/service.ts";
import { LendingFlows, parseLendingBody } from "../flows/lending.ts";
import type { LendingBody } from "../flows/lending.ts";
import { flowEngine } from "./flows.ts";

export const ACCOUNT_RATE_LIMIT_PER_MIN = 5;
const AccountBody = Type.Object({ address: Type.String() });
// Amounts are validated by parseAmount (invalid_amount) and the address by StrKey (invalid_address), not the schema.
const LendingBodySchema = Type.Object({
  address: Type.String(), marketId: Type.String({ minLength: 1 }), amount: Type.Optional(Type.String()),
  collateralAmount: Type.Optional(Type.String()), borrowAmount: Type.Optional(Type.String()),
});
const notConfigured = () => new AppError(503, "provider_not_configured", "templar API key is not configured", { provider: "templar" });

export function lendingRoutes(app: FastifyInstance, deps: Deps) {
  app.get("/v1/lending/markets", async (req) => {
    const templar = deps.clients.templar;
    const blend = deps.clients.blend;
    const pools = deps.config.blendPools;
    if (!templar && !(blend && pools.length)) throw notConfigured();
    const markets: object[] = [];
    if (templar) {
      for (const m of await templar.markets()) {
        if (m.status !== undefined && m.status !== "active") continue;
        const view = toMarketView(m);
        let state: RouteState = "unverified";
        if (view.collateralAssetId) {
          try {
            state = (await registry.get(deps.db, view.collateralAssetId)).capabilities.borrow_templar?.state ?? "unverified";
          } catch (e) {
            if (!(e instanceof AppError && e.code === "unknown_asset")) throw e; // not in this network's registry
          }
        }
        markets.push({ ...view, state });
      }
    }
    if (blend) {
      // Per pool, so one failing pool (or RPC outage) is skipped with a warning and never breaks the other markets.
      for (const pool of pools) {
        try {
          markets.push(...await blend.markets([pool]) satisfies BlendMarketView[]);
        } catch (err) {
          req.log.warn({ err, pool }, "blend discovery failed; skipping pool");
        }
      }
    }
    return { markets };
  });

  // Universal account for a Stellar key: exists, or an `account` flow whose one step is the SEP-53 create message.
  // Rate-limited: a missing account costs ~2^17 server-side hashes of proof-of-work.
  app.post("/v1/lending/account", {
    schema: { body: AccountBody },
    config: { rateLimit: { max: ACCOUNT_RATE_LIMIT_PER_MIN, timeWindow: 60_000 } },
  }, async (req) => {
    const { address } = req.body as { address: string };
    if (!isStellarAccount(address)) throw badRequest("invalid_address", "expected a Stellar G... account address");
    const templar = deps.clients.templar;
    if (!templar) throw notConfigured();
    const { accountId, exists } = await templar.uaDerive(address);
    if (exists) return { accountId, exists };
    const flow = await flowEngine(deps).start(deps.db, "account", address, { accountId, accountExists: false });
    const step = flow.steps.find((s) => s.position === flow.currentStep);
    return { accountId, exists: flow.status === "succeeded", flowId: flow.id, signing: step?.signing ? [step.signing] : [], flow };
  });

  for (const type of ["deposit", "borrow", "repay", "withdraw"] as const) {
    // Rate-limited like /account: starting a flow for an address without a universal account mines a proof-of-work.
    app.post(`/v1/lending/${type}`, {
      schema: { body: LendingBodySchema },
      config: { rateLimit: { max: ACCOUNT_RATE_LIMIT_PER_MIN, timeWindow: 60_000 } },
    }, async (req) => {
      const input = parseLendingBody(type, req.body as LendingBody);
      const templar = deps.clients.templar;
      if (!templar) throw notConfigured();
      return new LendingFlows({ templar, engine: flowEngine(deps), prices: deps.clients.prices, now: deps.now })
        .start(deps.db, type, input);
    });
  }
}
