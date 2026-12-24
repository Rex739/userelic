"use client";

import { useSignRawHash } from "@privy-io/react-auth/extended-chains";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import type { SigningRequest } from "@/services/api/transactions";

const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => Uint8Array.from(hex.replace(/^0x/, "").match(/../g) ?? [], (pair) => parseInt(pair, 16));

/** Signs a backend-built transaction with the user's Privy wallet. The key never leaves Privy. */
export function useSignStellar() {
  const { signRawHash } = useSignRawHash();
  return async (address: string, request: SigningRequest) => {
    const transaction = TransactionBuilder.fromXDR(request.xdr, request.networkPassphrase);
    const hash = transaction.hash();
    const { signature } = await signRawHash({ address, chainType: "stellar", hash: `0x${toHex(hash)}` });
    const bytes = fromHex(signature);
    if (!Keypair.fromPublicKey(address).verify(hash, bytes)) throw new Error("Your wallet returned a signature that does not match. Please try again.");
    transaction.addSignature(address, btoa(String.fromCharCode(...bytes)));
    return transaction.toXDR();
  };
}
