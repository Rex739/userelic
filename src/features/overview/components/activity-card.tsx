import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { sampleActivity } from "../data/sample-data";

export function ActivityCard() {
  return <Card className="overview-card activity-card"><CardHeader><div><p className="card-eyebrow">LATEST MOVEMENTS</p><CardTitle>Recent activity</CardTitle></div><Link href="/activity" className="view-link">View all</Link></CardHeader><div>{sampleActivity.map(({ title, date, amount, incoming }) => <div className="activity-row" key={title}><span className={`activity-icon${incoming ? " incoming" : ""}`}>{incoming ? <ArrowDownLeft size={18} /> : <ArrowUpRight size={18} />}</span><div><strong>{title}</strong><small>{date}</small></div><strong className={`activity-amount tabular-numbers${incoming ? " positive" : ""}`}>{amount}</strong></div>)}</div></Card>;
}
