import { toUnits } from "../amounts.ts";
import { badRequest } from "../errors.ts";
import type { StellarClient } from "../stellar/client.ts";
import type { TransactionView } from "./service.ts";

const DECIMALS = 7; // every classic Stellar asset

/** One Horizon payment as an activity item; undefined for contract calls, which carry no single amount. */
function toView(op: any, address: string): TransactionView | undefined {
  let kind: string, code: string | undefined, amount: string;
  if (op.type === "create_account") {
    [kind, code, amount] = [op.account === address ? "received" : "sent", undefined, op.starting_balance];
  } else if (op.type === "payment" || op.type === "path_payment_strict_send" || op.type === "path_payment_strict_receive") {
    kind = op.from !== address ? "received" : op.to === address ? "converted" : "sent";
    // A path payment leaves the sender in one asset and arrives in another: show the side this account saw.
    [code, amount] = kind === "sent" && op.type !== "payment" ? [op.source_asset_code, op.source_amount] : [op.asset_code, op.amount];
  } else return undefined;
  return {
    id: op.id, chain: "stellar", kind, hash: op.transaction_hash, status: op.transaction_successful ? "succeeded" : "failed",
    quoteId: null, flowStepId: null, result: null, createdAt: op.created_at, updatedAt: op.created_at, trade: null,
    transfer: { code: code ?? "XLM", amount: toUnits(amount, DECIMALS).toString(), decimals: DECIMALS },
  };
}

/** An account's payments read from the network, newest first. Used in view-only mode, where our database has none. */
export async function chainActivity(stellar: StellarClient, address: string, limit: number, cursor?: string) {
  if (cursor !== undefined && !/^\d{1,20}$/.test(cursor)) throw badRequest("invalid_request", "invalid cursor");
  const records = await stellar.payments(address, limit, cursor);
  return {
    items: records.flatMap((op) => toView(op, address) ?? []),
    nextCursor: records.length === limit ? String(records[records.length - 1].paging_token) : null,
  };
}
