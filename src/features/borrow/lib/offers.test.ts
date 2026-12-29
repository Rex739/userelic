import { describe, expect, it } from "vitest";
import type { Asset } from "@/services/api/assets";
import type { LendingMarket } from "@/services/api/lending";
import { toOffers } from "./offers";

const asset = (id: string) => ({ id, code: id }) as Asset;
const cash = asset("usdc");
const bridge = { withdrawFee: "0", minDeposit: "1", minWithdraw: "1" };
const market = (marketId: string, over: Partial<LendingMarket> = {}) => ({
  marketId, provider: "templar", borrowingOpen: false, state: "unverified", collateralAssetId: "ustry", borrowAssetId: "usdc", collateralBridge: bridge, borrowBridge: bridge, ...over,
}) as LendingMarket;
const ids = (...markets: LendingMarket[]) => toOffers(markets, [asset("ustry"), cash], cash).map((offer) => offer.market.marketId);

describe("toOffers", () => {
  it("shows every lender's markets, open ones first", () => {
    expect(ids(market("no-bridge", { collateralBridge: null }), market("templar"), market("xoxno", { provider: "xoxno", borrowingOpen: true }))).toEqual(["xoxno", "templar", "no-bridge"]);
  });
  it("leaves out what we cannot explain or offer", () => {
    expect(ids(market("a", { collateralAssetId: "other" }), market("b", { borrowAssetId: "ustry" }), market("c", { state: "disabled" }), market("d", { provider: "new" as never }))).toEqual([]);
  });
});
