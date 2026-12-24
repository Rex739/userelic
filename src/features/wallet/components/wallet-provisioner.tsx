"use client";

import { useWallet } from "../hooks/use-wallet";

/** Makes sure every signed-in user has a wallet, whichever page they land on. */
export function WalletProvisioner() {
  useWallet();
  return null;
}
