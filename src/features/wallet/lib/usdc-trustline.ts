import { Asset, Networks, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import type { SigningRequest } from "@/services/api/transactions";

const USDC_ISSUERS: Record<string, string> = {
  [Networks.PUBLIC]: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
  [Networks.TESTNET]: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
};

/** Only sign a standalone USDC trustline here, never an exchange or payment. */
export function assertUsdcTrustline(address: string, request: SigningRequest): void {
  const issuer = USDC_ISSUERS[request.networkPassphrase];
  if (!issuer || request.kind !== "stellar_tx") throw new Error("Unexpected USDC setup transaction.");
  const tx = TransactionBuilder.fromXDR(request.xdr, request.networkPassphrase);
  if (!(tx instanceof Transaction) || tx.source !== address || tx.operations.length !== 1) throw new Error("Unexpected USDC setup transaction.");
  const op = tx.operations[0];
  if (op.type !== "changeTrust" || (op.source && op.source !== address) || !(op.line instanceof Asset) || !op.line.equals(new Asset("USDC", issuer)) || Number(op.limit) <= 0)
    throw new Error("Unexpected USDC setup transaction.");
}
