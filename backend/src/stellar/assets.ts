import { Asset, Networks } from "@stellar/stellar-sdk";
import type { Network } from "../config.ts";

export function sacAddress(code: string, issuer: string, network: Network): string {
  return new Asset(code, issuer).contractId(network === "mainnet" ? Networks.PUBLIC : Networks.TESTNET);
}
