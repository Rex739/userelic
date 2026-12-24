"use client";

import { useNetwork } from "../hooks/use-network";

const labels = { testnet: "Testnet", mainnet: "Mainnet" };

/** Shows which Stellar network the app is using on every page. */
export function NetworkBadge() {
  const network = useNetwork().data;
  return network ? <span className="sample-badge">{labels[network]}</span> : null;
}
