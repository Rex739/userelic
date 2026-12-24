import { Asset, Memo, Operation, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { fromUnits, parseAmount } from "../amounts.ts";
import type { Config } from "../config.ts";
import type { Db } from "../db/client.ts";
import { badRequest, conflict } from "../errors.ts";
import { isStellarAccount } from "../http.ts";
import { registry } from "../registry/service.ts";
import { classicTx } from "../stellar/classic.ts";
import { PASSPHRASE } from "../stellar/client.ts";
import type { StellarClient } from "../stellar/client.ts";
import type { SigningRequest } from "../swap/service.ts";

export const WITHDRAWAL_KIND = "withdrawal";

export interface WithdrawInput {
  assetId: string;
  amount: string;
  destination: string;
  memo?: { type: "text" | "id"; value: string };
}

function parseMemo(memo: WithdrawInput["memo"]): Memo | undefined {
  if (!memo) return undefined;
  if (memo.type === "text" && memo.value && Buffer.byteLength(memo.value) <= 28) return Memo.text(memo.value);
  if (memo.type === "id" && /^\d{1,20}$/.test(memo.value) && BigInt(memo.value) < 2n ** 64n) return Memo.id(memo.value);
  throw badRequest("invalid_memo", "a memo is up to 28 characters of text, or a whole number");
}

/**
 * An unsigned payment of a classic asset out of the user's wallet. Everything that would make the network refuse it,
 * or lose the money at an exchange (a missing memo, SEP-29), is checked first so the user gets a reason to act on.
 */
export async function buildWithdrawal(db: Db, config: Config, stellar: StellarClient, address: string, input: WithdrawInput): Promise<SigningRequest> {
  const amount = parseAmount(input.amount);
  const memo = parseMemo(input.memo);
  if (!isStellarAccount(input.destination)) throw badRequest("invalid_address", "expected a Stellar G... account address");
  if (input.destination === address) throw badRequest("invalid_destination", "the destination is this same wallet");
  const asset = await registry.get(db, input.assetId);
  if (asset.kind !== "classic" || !asset.issuer)
    throw badRequest("withdraw_unsupported", `${asset.code} cannot be sent yet; sell it for USDC first`, { assetId: asset.id });

  const [from, to] = await Promise.all([stellar.getAccount(address), stellar.getAccount(input.destination)]);
  if (!from.exists) throw conflict("wallet_not_active", "the wallet is not open on the network yet; poll GET /v1/me");
  const balance = from.balances.find((b) => b.assetId === asset.id)?.balance ?? 0n;
  if (balance < amount)
    throw badRequest("insufficient_balance", `the wallet holds ${fromUnits(balance, asset.decimals)} ${asset.code}`,
      { balance: balance.toString(), required: amount.toString(), decimals: asset.decimals });
  if (!to.exists) throw badRequest("destination_not_found", "the destination account does not exist on this network");
  if (input.destination !== asset.issuer && !to.balances.some((b) => b.assetId === asset.id && b.authorized))
    throw badRequest("destination_cannot_receive", `the destination has not enabled ${asset.code}`);
  if (to.memoRequired && !memo) throw badRequest("memo_required", "the destination requires a memo");

  const networkPassphrase = PASSPHRASE[config.network];
  const units = fromUnits(amount, asset.decimals);
  const tx = classicTx(address, from.sequence, networkPassphrase, [
    Operation.payment({ destination: input.destination, asset: new Asset(asset.code, asset.issuer), amount: units }),
  ], memo);
  return { kind: "stellar_tx", xdr: tx.toXDR(), networkPassphrase, description: `Send ${units} ${asset.code} to ${input.destination}` };
}

/** Submits a signed withdrawal; anything that is not a single payment is refused. */
export async function submitWithdrawal(db: Db, config: Config, stellar: StellarClient, address: string, signedXdr: string) {
  let tx;
  try {
    tx = TransactionBuilder.fromXDR(signedXdr, PASSPHRASE[config.network]);
  } catch {
    throw badRequest("invalid_xdr", "could not parse transaction envelope");
  }
  if (!(tx instanceof Transaction) || tx.operations.length !== 1 || tx.operations[0]!.type !== "payment")
    throw badRequest("unexpected_transaction", "expected the signed withdrawal transaction");
  return stellar.submitSigned(db, { xdr: signedXdr, address, kind: WITHDRAWAL_KIND });
}
