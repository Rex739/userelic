import { parseAmount } from "../amounts.ts";
import type { Db } from "../db/client.ts";
import { badRequest } from "../errors.ts";
import { isStellarAccount } from "../http.ts";
import { TemplarPositionsSource, USDC_REGISTRY_ID, byTemplar, toMarketView } from "../providers/templar.ts";
import type { TemplarClient } from "../providers/templar.ts";
import type { PriceSource } from "../valuation/service.ts";
import { registry } from "../registry/service.ts";
import { assertMemoDepositable, assertNoActiveFlow } from "./engine.ts";
import type { FlowEngine, FlowView } from "./engine.ts";
import type { FlowParams } from "./plans.ts";
import { assertLtv, collateralValue } from "./policy.ts";

export type LendingFlowType = "deposit" | "borrow" | "repay" | "withdraw";
export interface LendingBody { address: string; marketId: string; amount?: string; collateralAmount?: string; borrowAmount?: string; fromAccount?: boolean }
export interface LendingInput { address: string; marketId: string; amount?: bigint; collateralAmount?: bigint; borrowAmount?: bigint; fromAccount?: boolean }

const INT64_MAX = 2n ** 63n - 1n;

/** Pure request validation; runs before any provider call (invalid_address, then invalid_amount). */
export function parseLendingBody(type: LendingFlowType, b: LendingBody): LendingInput {
  if (typeof b.address !== "string" || !isStellarAccount(b.address))
    throw badRequest("invalid_address", "expected a Stellar G... account address");
  const out: LendingInput = { address: b.address, marketId: b.marketId, ...(b.fromAccount ? { fromAccount: true } : {}) };
  if (type === "borrow") {
    out.borrowAmount = parseAmount(b.borrowAmount as string);
    if (b.collateralAmount !== undefined) out.collateralAmount = parseAmount(b.collateralAmount);
  } else {
    out.amount = parseAmount(b.amount as string);
  }
  return out;
}

export class LendingFlows {
  templar: TemplarClient;
  engine: FlowEngine;
  prices: PriceSource;
  now: () => Date;
  constructor(d: { templar: TemplarClient; engine: FlowEngine; prices?: PriceSource; now: () => Date }) {
    this.templar = d.templar;
    this.engine = d.engine;
    this.prices = d.prices ?? d.templar;
    this.now = d.now;
  }

  async start(db: Db, type: LendingFlowType, input: LendingInput): Promise<FlowView> {
    const m = (await this.templar.markets()).find((x) => x.marketId === input.marketId && (x.status === undefined || x.status === "active"));
    if (!m) throw badRequest("unknown_market", "unknown or inactive Templar market", { marketId: input.marketId });
    const col = byTemplar(m.collateralAsset);
    const debt = byTemplar(m.borrowAsset);
    if (!col || !debt || debt.registryId !== USDC_REGISTRY_ID)
      throw badRequest("unsupported_market", "this market's assets are not supported for Stellar flows", { marketId: m.marketId });
    // Fail before anything is created if a bridge deposit of this asset could not be attributed (see engine).
    const deposits = type === "deposit" || (type === "borrow" && input.collateralAmount !== undefined) ? col.registryId
      : type === "repay" ? debt.registryId : undefined;
    const sent = type === "borrow" ? input.collateralAmount : input.amount;
    const bridges = await this.templar.bridgeTokens();
    const collateralVia = bridges.get(col.registryId)?.via, borrowVia = bridges.get(debt.registryId)?.via;
    if (deposits && !input.fromAccount) await this.checkBridge(db, deposits, sent!);
    const ua = await this.templar.uaDerive(input.address);
    if (deposits && input.fromAccount) {
      await assertNoActiveFlow(db, input.address);
      const idle = ua.exists ? (await this.templar.idleFunds(ua.accountId)).find((f) => f.assetId === deposits) : undefined;
      if (BigInt(idle?.amount ?? "0") < sent!)
        throw badRequest("insufficient_balance", "the lending account does not hold that much", { assetId: deposits, available: idle?.amount ?? "0" });
    }

    if (type === "borrow") {
      const min = toMarketView(m).minBorrow;
      if (min !== null && input.borrowAmount! < BigInt(min))
        throw badRequest("below_minimum", "the borrow amount is below the market minimum", { minimum: min, decimals: debt.decimals });
      await this.checkLtv(input, m.marketId, ua.exists, col, debt);
    }

    if (type === "withdraw" || type === "borrow") await this.engine.assertCanReceive(db, input.address, type === "borrow" ? debt.registryId : col.registryId);

    const params: FlowParams = {
      accountId: ua.accountId, marketId: m.marketId, collateralAsset: m.collateralAsset, borrowAsset: m.borrowAsset,
      collateralRegistryId: col.registryId, borrowRegistryId: debt.registryId, collateralVia, borrowVia,
      ...(input.amount !== undefined ? { amount: input.amount.toString() } : {}),
      ...(input.collateralAmount !== undefined ? { collateralAmount: input.collateralAmount.toString() } : {}),
      ...(input.borrowAmount !== undefined ? { borrowAmount: input.borrowAmount.toString() } : {}),
      ...(input.fromAccount ? { fromAccount: true } : {}),
    };
    return this.engine.start(db, type, input.address, { ...params, accountExists: ua.exists });
  }

  /** Send all of one asset that is loose in the lending account back to the user's Stellar address. */
  async returnFunds(db: Db, address: string, assetId: string): Promise<FlowView> {
    if (!isStellarAccount(address)) throw badRequest("invalid_address", "expected a Stellar G... account address");
    await assertNoActiveFlow(db, address);
    const ua = await this.templar.uaDerive(address);
    const idle = ua.exists ? (await this.templar.idleFunds(ua.accountId)).find((f) => f.assetId === assetId) : undefined;
    if (!idle) throw badRequest("nothing_to_return", "the lending account holds none of this asset", { assetId });
    await this.engine.assertCanReceive(db, address, assetId);
    const returnVia = (await this.templar.bridgeTokens()).get(assetId)?.via;
    return this.engine.start(db, "return", address, { accountId: ua.accountId, returnAsset: idle.templarAssetId, amount: idle.amount, returnVia, accountExists: true });
  }

  /** Only what a bridge carries, and at least its minimum, may be sent to it: anything else would not be credited. */
  private async checkBridge(db: Db, assetId: string, amount: bigint): Promise<void> {
    const asset = await registry.get(db, assetId);
    const token = (await this.templar.bridgeTokens()).get(assetId);
    if (!token) throw badRequest("deposit_unsupported", `no bridge accepts ${asset.code} from Stellar`, { assetId });
    if (token.via === "templar") assertMemoDepositable(asset);
    if (asset.kind === "classic" && amount > INT64_MAX) throw badRequest("invalid_amount", "amount exceeds what a Stellar payment can carry");
    if (amount < BigInt(token.minDeposit))
      throw badRequest("below_bridge_minimum", "the amount is below the bridge's minimum", { minimum: token.minDeposit, decimals: asset.decimals });
  }

  /**
   * (existing debt + borrow) must be at most MAX_LTV of the NAV of (existing collateral + new collateral) in this
   * market. A NAV that is missing or stale refuses the borrow (fail safe).
   */
  private async checkLtv(input: LendingInput, marketId: string, accountExists: boolean,
    col: { registryId: string; decimals: number }, debt: { decimals: number }): Promise<void> {
    let collateral = input.collateralAmount ?? 0n;
    let owed = input.borrowAmount!;
    if (accountExists) {
      for (const p of await new TemplarPositionsSource(this.templar).positions(input.address)) {
        if (p.marketId !== marketId) continue;
        collateral += BigInt(p.collateral.amount);
        owed += BigInt(p.debt.amount);
      }
    }
    assertLtv(await collateralValue(this.prices, this.now, [{ assetId: col.registryId, amount: collateral, decimals: col.decimals }]), owed, debt.decimals);
  }
}
