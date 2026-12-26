import { ArrowDownLeft, ArrowUpRight, ArrowLeftRight } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import type { Transactions } from "../types/api";
import { formatUnits } from "../utils/format";

export function ActivityCard({ data }: { data: Transactions }) {
  return <Card className="overview-card activity-card"><CardHeader><div><p className="card-eyebrow">SHARED ACCOUNT</p><CardTitle>Recent activity</CardTitle></div></CardHeader><div>{data.items.length === 0 && <p className="overview-empty">No recent activity found.</p>}{data.items.map((item) => { const incoming = item.kind === "received"; const Icon = incoming ? ArrowDownLeft : item.kind === "sent" ? ArrowUpRight : ArrowLeftRight; const date = new Date(item.createdAt); return <div className="activity-row" key={item.id}><span className={`activity-icon${incoming ? " incoming" : ""}`}><Icon size={18} aria-hidden="true" /></span><div><strong>{item.kind.replace(/_/g, " ")}</strong><small>{Number.isNaN(date.getTime()) ? "Date unavailable" : date.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" })} · {item.status}</small></div><strong className={`activity-amount tabular-numbers${incoming ? " positive" : ""}`}>{item.transfer ? `${incoming ? "+" : item.kind === "sent" ? "−" : ""} ${formatUnits(item.transfer.amount, item.transfer.decimals)} ${item.transfer.code}` : "Amount unavailable"}</strong></div>; })}</div></Card>;
}
