import type { Asset } from "@/services/api/assets";
import type { LendingMarket } from "@/services/api/lending";
import { lenders } from "./lenders";

/** A loan market with the assets it is about. */
export interface Offer { market: LendingMarket; asset: Asset; cash: Asset; canDeposit: boolean }

/** The markets we can show: USDC loans against an asset we know, those that are open first. */
export function toOffers(markets: LendingMarket[], assets: Asset[], cash: Asset): Offer[] {
  const rank = ({ market, canDeposit }: Offer) => Number(market.borrowingOpen) * 2 + Number(canDeposit);
  return markets.flatMap((market) => {
    const asset = assets.find(({ id }) => id === market.collateralAssetId);
    if (!asset || !(market.provider in lenders) || market.borrowAssetId !== cash.id || market.state === "disabled") return [];
    return [{ market, asset, cash, canDeposit: !!market.collateralBridge }];
  }).sort((a, b) => rank(b) - rank(a));
}
