import { Account, Asset, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { assertUsdcTrustline } from "./usdc-trustline";

const address = Keypair.random().publicKey();
const issuer = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const transaction = (ops: ReturnType<typeof Operation.changeTrust>[], source = address) => {
  const tx = new TransactionBuilder(new Account(source, "1"), { fee: "100", networkPassphrase: Networks.PUBLIC });
  for (const op of ops) tx.addOperation(op);
  return { kind: "stellar_tx" as const, xdr: tx.setTimeout(60).build().toXDR(), networkPassphrase: Networks.PUBLIC, description: "Enable USDC" };
};
const trust = () => Operation.changeTrust({ asset: new Asset("USDC", issuer) });

describe("USDC deposit setup", () => {
  it("accepts a standalone USDC trustline for the user's wallet", () => {
    expect(() => assertUsdcTrustline(address, transaction([trust()]))).not.toThrow();
  });
  it("rejects other accounts, assets, and extra operations", () => {
    expect(() => assertUsdcTrustline(address, transaction([trust()], Keypair.random().publicKey()))).toThrow();
    expect(() => assertUsdcTrustline(address, transaction([Operation.changeTrust({ asset: new Asset("USDC", Keypair.random().publicKey()) })]))).toThrow();
    expect(() => assertUsdcTrustline(address, transaction([trust(), trust()]))).toThrow();
  });
});
