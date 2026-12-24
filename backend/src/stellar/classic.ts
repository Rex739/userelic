import { Account, TransactionBuilder } from "@stellar/stellar-sdk";
import type { Memo, Transaction, xdr } from "@stellar/stellar-sdk";

const FEE_PER_OP = 10_000; // maximum bid in stroops; the network charges its going rate

/** An unsigned classic transaction for the user to sign, valid for 5 minutes. */
export function classicTx(address: string, sequence: string, networkPassphrase: string, ops: xdr.Operation[], memo?: Memo): Transaction {
  const b = new TransactionBuilder(new Account(address, sequence), { fee: String(FEE_PER_OP), networkPassphrase });
  for (const op of ops) b.addOperation(op);
  if (memo) b.addMemo(memo);
  return b.setTimeout(300).build();
}
