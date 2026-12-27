import { formatUnits } from "@/lib/money";
import type { Asset } from "@/services/api/assets";
import type { ActivityItem } from "@/services/api/transactions";

export interface ActivityLine { title: string; amount?: string; incoming: boolean }

const titles: Record<string, string> = {
  change_trust: "Asset turned on",
  xlm_conversion: "XLM converted to USDC",
  setup_fee: "Wallet setup fee",
  withdrawal: "Withdrawal",
  bridge_deposit: "Collateral deposit",
  lending: "Loan update",
};

const transferTitles: Record<string, string> = { received: "Received", sent: "Sent", converted: "Converted to" };

/** A plain-language title for a transaction, with what a trade was quoted to pay out. */
export function describeActivity({ kind, trade, transfer }: ActivityItem, assets: Asset[]): ActivityLine {
  if (transfer) {
    return {
      title: `${transferTitles[kind] ?? "Moved"} ${transfer.code}`,
      amount: `${formatUnits(transfer.amount, transfer.decimals)} ${transfer.code}`,
      incoming: kind === "received",
    };
  }
  if (kind !== "swap") return { title: titles[kind] ?? "Transaction", incoming: false };
  const asset = trade && assets.find(({ id }) => id === trade.assetId);
  const cash = assets.find(({ code }) => code === "USDC");
  if (!trade || !asset || !cash) return { title: "Trade", incoming: false };
  const buying = trade.side === "buy";
  const received = buying ? asset : cash;
  return {
    title: `${buying ? "Bought" : "Sold"} ${asset.code}`,
    amount: `about ${formatUnits(trade.amountOut, received.decimals)} ${received.code}`,
    incoming: !buying,
  };
}
