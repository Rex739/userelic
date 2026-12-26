import type { ViewOnlyAccount } from "../types/api";

/** The preview must never be mistaken for the signed-in user's real wallet. */
export function isViewOnlyAccount(account: ViewOnlyAccount): boolean {
  return account?.wallet?.status === "view_only" && typeof account.wallet.address === "string" && /^G[A-Z2-7]{55}$/.test(account.wallet.address);
}
