"use client";

import { useSignRawHash } from "@privy-io/react-auth/extended-chains";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { messageHash } from "@/lib/stellar/message";
import type { SigningRequest } from "@/services/api/transactions";

const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => Uint8Array.from(hex.replace(/^0x/, "").match(/../g) ?? [], (pair) => parseInt(pair, 16));

/** Signs a hash with the user's Privy wallet and returns the checked signature as base64. The key never leaves Privy. */
function useSignHash() {
  const { signRawHash } = useSignRawHash();
  return async (address: string, hash: Uint8Array) => {
    const { signature } = await signRawHash({ address, chainType: "stellar", hash: `0x${toHex(hash)}` });
    const bytes = fromHex(signature);
    if (!Keypair.fromPublicKey(address).verify(hash, bytes)) throw new Error("Your wallet returned a signature that does not match. Please try again.");
    return btoa(String.fromCharCode(...bytes));
  };
}

/** Signs a backend-built transaction. */
export function useSignStellar() {
  const signHash = useSignHash();
  return async (address: string, request: SigningRequest) => {
    const transaction = TransactionBuilder.fromXDR(request.xdr, request.networkPassphrase);
    transaction.addSignature(address, await signHash(address, transaction.hash()));
    return transaction.toXDR();
  };
}

/** Signs a text message (SEP-53), which is how loan steps outside Stellar are approved. */
export function useSignMessage() {
  const signHash = useSignHash();
  return async (address: string, message: string) => signHash(address, await messageHash(message));
}
