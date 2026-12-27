import { Type } from "@sinclair/typebox";
import type { FastifyInstance } from "fastify";
import type { Deps, RouteHook } from "../app.ts";
import type { Config } from "../config.ts";
import type { RouteState } from "../db/schema.ts";
import { AppError, badRequest } from "../errors.ts";
import { isStellarAccount } from "../http.ts";
import type { BlendMarketView } from "../providers/blend.ts";
import { toMarketView } from "../providers/templar.ts";
import { AccountResponse, FlowResponse, MarketsResponse, responses } from "../schemas.ts";
import { registry } from "../registry/service.ts";
import { isXoxnoMarket } from "../providers/xoxno.ts";
import { XoxnoFlows } from "../flows/xoxno.ts";
import { LendingFlows, parseLendingBody } from "../flows/lending.ts";
import type { LendingBody } from "../flows/lending.ts";
import { flowEngine } from "./flows.ts";
import { assertOwner } from "./owner.ts";

/** Kept for callers/tests: the shared proof-of-work budget (app.ts POW_LIMIT_PER_MIN). */
export const ACCOUNT_RATE_LIMIT_PER_MIN = 5;
const AccountBody = Type.Object({ address: Type.String() });
// Amounts are validated by parseAmount (invalid_amount) and the address by StrKey (invalid_address), not the schema.
const LendingBodySchema = Type.Object({
  address: Type.String(),
  marketId: Type.String({ minLength: 1, description: "A `marketId` from `GET /v1/lending/markets`. Never hardcode it." }),
  amount: Type.Optional(Type.String()),
  collateralAmount: Type.Optional(Type.String()), borrowAmount: Type.Optional(Type.String()),
  fromAccount: Type.Optional(Type.Boolean()),
});
const ReturnBody = Type.Object({ address: Type.String(), assetId: Type.String() });
/**
 * Templar lends on NEAR mainnet against Stellar mainnet assets; its bridge is hard-wired to stellar:mainnet and the
 * universal account derived from a G key is the same on both networks. On testnet every lending route refuses.
 */
export function assertLendingNetwork(config: Config): void {
  if (config.network !== "mainnet")
    throw new AppError(400, "network_unsupported", "lending is mainnet-only", { network: config.network });
}
const notConfigured = () => new AppError(503, "provider_not_configured", "templar API key is not configured", { provider: "templar" });

export function lendingRoutes(app: FastifyInstance, deps: Deps, powLimit: RouteHook) {
  // Proof-of-work routes: one shared 5/min per-IP budget (powLimit) instead of the global defaults.
  const pow = { config: { rateLimit: false as const }, onRequest: powLimit };
  // Anyone may read markets; at Templar, opening accounts and moving money needs our key.
  const templarOpen = !!deps.config.templarApiKey && !deps.config.viewOnlyAddress;
  const xoxnoOpen = !!deps.clients.xoxno && deps.config.xoxnoMaxDeposit > 0n && !deps.config.viewOnlyAddress;
  const lendingClient = () => {
    if (!deps.clients.templar || !deps.config.templarApiKey) throw notConfigured();
    return deps.clients.templar;
  };

  const lendingFlows = () => new LendingFlows({ templar: lendingClient(), engine: flowEngine(deps), prices: deps.clients.prices, now: deps.now });

  const xoxnoFlows = () => {
    if (!deps.clients.xoxno) throw new AppError(503, "provider_not_configured", "xoxno is not configured", { provider: "xoxno" });
    return new XoxnoFlows({ xoxno: deps.clients.xoxno, engine: flowEngine(deps), prices: deps.clients.prices, maxDeposit: deps.config.xoxnoMaxDeposit, now: deps.now });
  };

  app.get("/v1/lending/markets", { schema: { response: responses(MarketsResponse) } }, async (req) => {
    assertLendingNetwork(deps.config);
    const templar = deps.clients.templar;
    const { blend, xoxno } = deps.clients;
    const pools = deps.config.blendPools;
    if (!templar && !xoxno && !(blend && pools.length)) throw notConfigured();
    const markets: object[] = [];
    if (templar) {
      // Null for an asset means it cannot be moved in or out right now.
      const bridge = await templar.bridgeTokens().catch((err) => { req.log.warn({ err }, "bridge tokens unavailable"); });
      const transfer = (id: string | null) => (id && bridge?.get(id)) || null;
      for (const m of await templar.markets()) {
        if (m.status !== undefined && m.status !== "active") continue;
        let view;
        try {
          view = toMarketView(m);
        } catch (err) {
          if (!(err instanceof AppError && err.code === "provider_unavailable")) throw err;
          req.log.warn({ err, marketId: m.marketId }, "malformed templar market; skipping it");
          continue;
        }
        let state: RouteState = "unverified";
        if (view.collateralAssetId) {
          try {
            state = (await registry.get(deps.db, view.collateralAssetId)).capabilities.borrow_templar?.state ?? "unverified";
          } catch (e) {
            if (!(e instanceof AppError && e.code === "unknown_asset")) throw e; // not in this network's registry
          }
        }
        markets.push({ ...view, state, borrowingOpen: templarOpen, collateralBridge: transfer(view.collateralAssetId), borrowBridge: transfer(view.borrowAssetId) });
      }
    }
    if (xoxno) {
      try {
        // Nothing crosses a bridge: the wallet pays XOXNO directly.
        const direct = { via: "stellar", withdrawFee: "0", minDeposit: "1", minWithdraw: "1" };
        for (const m of await xoxno.markets())
          markets.push({ ...m, borrowingOpen: xoxnoOpen && m.state !== "disabled", maxDepositValue: deps.config.xoxnoMaxDeposit.toString(), collateralBridge: direct, borrowBridge: direct });
      } catch (err) {
        req.log.warn({ err }, "xoxno markets unavailable; skipping them");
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
    return { markets, borrowingOpen: templarOpen || xoxnoOpen };
  });

  // Universal account for a Stellar key: exists, or an `account` flow whose one step is the SEP-53 create message.
  // Rate-limited: a missing account costs ~2^17 server-side hashes of proof-of-work.
  app.post("/v1/lending/account", {
    schema: { body: AccountBody, response: responses(AccountResponse) }, ...pow,
  }, async (req) => {
    assertLendingNetwork(deps.config);
    const { address } = req.body as { address: string };
    if (!isStellarAccount(address)) throw badRequest("invalid_address", "expected a Stellar G... account address");
    const templar = lendingClient();
    await assertOwner(deps, req, address);
    const { accountId, exists } = await templar.uaDerive(address);
    if (exists) return { accountId, exists };
    const flow = await flowEngine(deps).start(deps.db, "account", address, { accountId, accountExists: false });
    const step = flow.steps.find((s) => s.position === flow.currentStep);
    return { accountId, exists: flow.status === "succeeded", flowId: flow.id, signing: step?.signing ? [step.signing] : [], flow };
  });

  for (const type of ["deposit", "borrow", "repay", "withdraw"] as const) {
    // Rate-limited like /account: starting a flow for an address without a universal account mines a proof-of-work.
    app.post(`/v1/lending/${type}`, {
      schema: { body: LendingBodySchema, response: responses(FlowResponse) }, ...pow,
    }, async (req) => {
      assertLendingNetwork(deps.config);
      const input = parseLendingBody(type, req.body as LendingBody);
      const flows = isXoxnoMarket(input.marketId) ? xoxnoFlows() : lendingFlows();
      await assertOwner(deps, req, input.address);
      return flows.start(deps.db, type, input);
    });
  }

  // Money loose in the lending account (portfolio `idleFunds`) goes back to the user's Stellar address.
  app.post("/v1/lending/return", { schema: { body: ReturnBody, response: responses(FlowResponse) }, ...pow }, async (req) => {
    assertLendingNetwork(deps.config);
    const { address, assetId } = req.body as { address: string; assetId: string };
    const flows = lendingFlows();
    await assertOwner(deps, req, address);
    return flows.returnFunds(deps.db, address, assetId);
  });
}
