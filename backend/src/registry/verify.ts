import { scValToNative } from "@stellar/stellar-sdk";
import type { Network } from "../config.ts";
import type { Db } from "../db/client.ts";
import { sacAddress } from "../stellar/assets.ts";
import type { StellarClient } from "../stellar/client.ts";
import { registry } from "./service.ts";

/**
 * Check every registry asset against the chain (spec 8.1): the contract answers, its decimals match, and a classic
 * asset's contract is the one derived from its code and issuer. A contradiction throws, because wrong decimals or a
 * wrong contract would mis-state amounts of real money. A contract that could not be read is only reported, so an
 * RPC outage never keeps the server down.
 */
export async function verifyRegistry(
  db: Db, stellar: Pick<StellarClient, "simulateRead">, network: Network, warn: (msg: string, err: unknown) => void,
): Promise<{ verified: string[]; unreadable: string[] }> {
  const verified: string[] = [];
  const unreadable: string[] = [];
  const problems: string[] = [];
  await Promise.all((await registry.list(db)).map(async (a) => {
    if (a.kind === "classic" && (!a.issuer || sacAddress(a.code, a.issuer, network) !== a.contractId)) {
      problems.push(`${a.code}: contract ${a.contractId} is not the one derived from its code and issuer`);
      return;
    }
    let decimals: unknown;
    try {
      decimals = scValToNative(await stellar.simulateRead(a.contractId, "decimals"));
    } catch (err) {
      unreadable.push(a.id);
      warn(`could not verify ${a.code} (${a.contractId}) on chain`, err);
      return;
    }
    if (decimals !== a.decimals) problems.push(`${a.code}: registry says ${a.decimals} decimals, the contract says ${String(decimals)}`);
    else verified.push(a.id);
  }));
  if (problems.length) throw new Error(`asset registry does not match the chain: ${problems.sort().join("; ")}`);
  return { verified, unreadable };
}
