import type { Db } from "../db/client.ts";
import { AppError, badRequest } from "../errors.ts";
import type { XoxnoClient } from "../providers/xoxno.ts";
import { VALUE_DECIMALS } from "../valuation/service.ts";
import type { PriceSource } from "../valuation/service.ts";
import { assertNoActiveFlow } from "./engine.ts";
import type { FlowEngine, FlowView } from "./engine.ts";
import type { LendingFlowType, LendingInput } from "./lending.ts";
import { assertLtv, collateralValue } from "./policy.ts";

/** Starts loan actions at XOXNO. Everything that can be refused is refused here, before the user signs. */
export class XoxnoFlows {
  private readonly d: { xoxno: XoxnoClient; engine: FlowEngine; prices?: PriceSource; maxDeposit: bigint; now: () => Date };
  constructor(d: XoxnoFlows["d"]) { this.d = d; }

  async start(db: Db, type: LendingFlowType, input: LendingInput): Promise<FlowView> {
    const { xoxno, engine } = this.d;
    const market = (await xoxno.markets()).find((m) => m.marketId === input.marketId);
    if (!market) throw badRequest("unknown_market", "unknown XOXNO market", { marketId: input.marketId });
    if (input.fromAccount) throw badRequest("insufficient_balance", "XOXNO holds no loose money: use what is in the wallet");
    // One action at a time: two first deposits side by side would open two accounts.
    await assertNoActiveFlow(db, input.address);
    const positions = await xoxno.positions(input.address);
    const position = positions.find((p) => p.marketId === market.marketId);
    const deposit = type === "deposit" ? input.amount! : type === "borrow" ? input.collateralAmount ?? 0n : 0n;

    if (type === "deposit" || type === "borrow") {
      if (this.d.maxDeposit === 0n) throw badRequest("market_paused", "new XOXNO deposits and loans are switched off");
      if (market.state === "disabled") throw badRequest("market_paused", "XOXNO has paused this market", { marketId: market.marketId });
    }
    if (deposit > 0n) {
      if (deposit > BigInt(market.depositRoom))
        throw badRequest("market_full", "XOXNO does not accept that much more of this collateral right now", { available: market.depositRoom });
      const after = await this.value([
        ...positions.map((p) => ({ assetId: p.collateralAssetId, amount: BigInt(p.collateral.amount), decimals: p.collateral.decimals })),
        { assetId: market.collateralAssetId, amount: deposit, decimals: 7 },
      ]);
      if (after > this.d.maxDeposit)
        throw badRequest("deposit_limit", "this would put more in XOXNO than we allow for one wallet",
          { limit: this.d.maxDeposit.toString(), valueAfter: after.toString(), valueDecimals: VALUE_DECIMALS });
    }
    if (type === "borrow") {
      const amount = input.borrowAmount!;
      if (amount > BigInt(market.availableLiquidity))
        throw badRequest("insufficient_liquidity", "XOXNO does not have that much to lend right now", { available: market.availableLiquidity });
      const value = await this.value([{ assetId: market.collateralAssetId, amount: BigInt(position?.collateral.amount ?? 0) + deposit, decimals: 7 }]);
      if (value < BigInt(market.minCollateralValue))
        throw badRequest("below_minimum_collateral", "the collateral is worth less than XOXNO's minimum for a loan",
          { minimum: market.minCollateralValue, collateralValue: value.toString(), valueDecimals: VALUE_DECIMALS });
      assertLtv(value, BigInt(position?.debt.amount ?? 0) + amount, 7);
      await engine.assertCanReceive(db, input.address, market.borrowAssetId);
    }
    if (type === "repay" && !BigInt(position?.debt.amount ?? 0)) throw badRequest("nothing_to_repay", "there is no loan in this market");
    if (type === "withdraw") {
      if (!position) throw badRequest("nothing_to_withdraw", "there is no collateral in this market");
      await engine.assertCanReceive(db, input.address, market.collateralAssetId);
    }

    return engine.start(db, type, input.address, {
      provider: "xoxno", marketId: market.marketId, collateralRegistryId: market.collateralAssetId, borrowRegistryId: market.borrowAssetId,
      ...(input.amount !== undefined ? { amount: input.amount.toString() } : {}),
      ...(input.collateralAmount !== undefined ? { collateralAmount: input.collateralAmount.toString() } : {}),
      ...(input.borrowAmount !== undefined ? { borrowAmount: input.borrowAmount.toString() } : {}),
    });
  }

  private value(holdings: Parameters<typeof collateralValue>[2]): Promise<bigint> {
    if (!this.d.prices) throw new AppError(503, "provider_not_configured", "no price source is configured", { provider: "prices" });
    return collateralValue(this.d.prices, this.d.now, holdings);
  }
}
