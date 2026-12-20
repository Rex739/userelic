import { Info } from "lucide-react";
import { AppHeader } from "@/features/app-shell/components/app-header";
import { SummaryCards } from "./summary-cards";
import { PortfolioChart } from "./portfolio-chart";
import { HoldingsCard } from "./holdings-card";
import { ActivityCard } from "./activity-card";

export function OverviewScreen() {
  return <><AppHeader title="Overview" /><main className="overview-content"><section className="overview-intro"><p className="overview-kicker">YOUR OVERVIEW <span>✳</span></p><h2>Your money, in perspective<span>.</span></h2><p className="overview-subtitle">A little more clarity for your next move.</p><div className="portfolio-heading">Portfolio value <Info size={14} aria-hidden="true" /></div><div className="portfolio-value">$20,000.00</div><div className="portfolio-change"><strong>+$320.00 (+1.63%)</strong><span>Past 30 days · Sample data</span></div></section><SummaryCards /><PortfolioChart /><div className="overview-grid"><HoldingsCard /><ActivityCard /></div><p className="sample-disclaimer">All figures and activity shown are examples, not your actual account data.</p></main></>;
}
