import type { Offer } from "./offers";

/** A live market is not necessarily available for a new loan on this server. */
export function marketStatus(offer: Offer, borrowingOpen: boolean): string | undefined {
  if (!borrowingOpen) return offer.market.availableLiquidity === "0" ? "Borrowing not open yet · no market liquidity" : "Borrowing not open yet";
  if (offer.market.state === "unverified") return "Market unverified";
  if (offer.market.state !== "live") return "Verification status unavailable";
  if (!offer.canDeposit || !offer.market.borrowBridge) return "Transfer route unavailable";
  if (offer.market.availableLiquidity === null) return "Liquidity unknown";
  if (BigInt(offer.market.availableLiquidity) <= 0n) return "No market liquidity";
  return undefined;
}
