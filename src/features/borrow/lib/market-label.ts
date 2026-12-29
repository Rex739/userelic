import type { Offer } from "./offers";

/** Labels distinguish one lender's markets with the same collateral without exposing technical identifiers. The lender is shown beside them. */
export function marketLabel(offer: Offer, offers: Offer[]): string {
  const matches = offers.filter((item) => item.asset.code === offer.asset.code && item.market.provider === offer.market.provider)
    .map((item) => item.market.marketId).sort();
  const number = matches.indexOf(offer.market.marketId) + 1;
  return number > 1 ? `${offer.asset.code} (${number})` : offer.asset.code;
}
