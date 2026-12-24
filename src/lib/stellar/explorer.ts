import type { Network } from "@/services/api/network";

export const transactionUrl = (network: Network, hash: string) =>
  `https://stellar.expert/explorer/${network === "mainnet" ? "public" : "testnet"}/tx/${hash}`;

export const shortAddress = (address: string) => `${address.slice(0, 6)}…${address.slice(-6)}`;
