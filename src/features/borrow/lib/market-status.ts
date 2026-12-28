import type { Offer } from "./offers";

/** Why no new loan can be taken in a market, if so. A market with live figures is not necessarily open on this server. */
export function marketStatus({ market, canDeposit }: Offer): string | undefined {
  if (!market.borrowingOpen) return market.availableLiquidity === "0" ? "Borrowing not open yet · no market liquidity" : "Borrowing not open yet";
  // XOXNO has no verified state: the server opens it with a limit per wallet, and the form explains the risk.
  if (market.provider !== "xoxno" || market.state !== "unverified") {
    if (market.state === "unverified") return "Market unverified";
    if (market.state !== "live") return "Verification status unavailable";
  }
  if (!canDeposit || !market.borrowBridge) return "Transfer route unavailable";
  if (market.availableLiquidity === null) return "Liquidity unknown";
  if (BigInt(market.availableLiquidity) <= 0n) return "No market liquidity";
  return undefined;
}
