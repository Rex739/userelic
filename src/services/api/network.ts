import { apiRequest } from "./client";

export type Network = "mainnet" | "testnet";

export const getNetwork = async () => (await apiRequest<{ network: Network }>("/v1/health")).network;
