import { Card, CardHeader, CardTitle } from "@/components/ui/card";

export function PortfolioChart() {
  return <Card className="overview-card chart-card"><CardHeader><div><p className="card-eyebrow">PERFORMANCE</p><CardTitle>Portfolio history</CardTitle></div></CardHeader><div className="overview-empty">Portfolio history is not available yet.</div></Card>;
}
