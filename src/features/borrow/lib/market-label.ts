import type { Offer } from "./offers";

/** Labels distinguish markets with the same collateral without exposing technical identifiers. */
export function marketLabel(offer: Offer, offers: Offer[]): string {
  const matches = offers.filter((item) => item.asset.code === offer.asset.code)
    .map((item) => item.market.marketId).sort();
  const number = matches.indexOf(offer.market.marketId) + 1;
  return number > 1 ? `${offer.asset.code} (${number})` : offer.asset.code;
}
