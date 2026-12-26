import { CircleDollarSign, Layers3, WalletCards } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { Portfolio } from "../types/api";
import { formatUsd } from "../utils/format";

export function SummaryCards({ portfolio }: { portfolio: Portfolio }) {
  const { netWorth, valuation } = portfolio;
  const cards = [
    { label: "Wallet assets", value: valuation.excludedFromTotal.length ? "Unavailable" : formatUsd(netWorth.walletUsd, netWorth.valueDecimals), note: valuation.excludedFromTotal.length ? "Some prices unavailable" : undefined, icon: Layers3 },
    { label: "Lending collateral", value: formatUsd(netWorth.collateralUsd, netWorth.valueDecimals), icon: WalletCards },
    { label: "Borrowed", value: formatUsd(netWorth.debtUsd, netWorth.valueDecimals), icon: CircleDollarSign },
  ];
  return <div className="overview-summary">{cards.map(({ label, value, icon: Icon, note }) => <Card className="summary-card" key={label}><span className="asset-icon"><Icon size={20} aria-hidden="true" /></span><div><p>{label}</p><strong className="tabular-numbers">{value}</strong>{note && <small>{note}</small>}</div></Card>)}</div>;
}
