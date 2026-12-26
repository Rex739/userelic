"use client";

import { Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppHeader } from "@/features/app-shell/components/app-header";
import { useOverview } from "../hooks/use-overview";
import { formatUsd } from "../utils/format";
import { SummaryCards } from "./summary-cards";
import { PortfolioChart } from "./portfolio-chart";
import { HoldingsCard } from "./holdings-card";
import { ActivityCard } from "./activity-card";

export function OverviewScreen() {
  const { ready, authenticated, account, portfolio, activity } = useOverview();
  const data = portfolio.data;
  const accountError = account.error instanceof Error ? account.error.message : "Could not load the shared account.";
  return <><AppHeader title="Overview" badge="View-only" /><main className="overview-content"><section className="overview-intro"><p className="overview-kicker">VIEW-ONLY OVERVIEW <span>✳</span></p><h2>Your money, in perspective<span>.</span></h2><p className="overview-subtitle">Viewing a shared public Stellar account. This is not your wallet.</p>{authenticated && !account.isError && account.data && <p className="view-address">Shared account: <span>{account.data.wallet.address}</span></p>}</section>
    {(!ready || (authenticated && account.isPending)) && <p className="overview-state" role="status">Loading the view-only account…</p>}
    {ready && !authenticated && <p className="overview-state" role="alert">Your session has expired. Please sign in again.</p>}
    {account.isError && <div className="overview-state" role="alert"><p>{accountError}</p><Button variant="outline" onClick={() => void account.refetch()}>Try again</Button></div>}
    {authenticated && !account.isError && account.data && <>{portfolio.isPending && <p className="overview-state" role="status">Loading portfolio…</p>}{portfolio.isError && <div className="overview-state" role="alert"><p>Portfolio data is unavailable.</p><Button variant="outline" onClick={() => void portfolio.refetch()}>Try again</Button></div>}{data && <><section className="overview-intro"><div className="portfolio-heading">Portfolio net worth <Info size={14} aria-hidden="true" /></div><div className="portfolio-value">{data.netWorth.complete ? formatUsd(data.netWorth.netUsd, data.netWorth.valueDecimals) : "Unavailable"}</div>{!data.netWorth.complete && <p className="overview-warning">Net worth is incomplete because some prices or lending positions are unavailable.</p>}</section><SummaryCards portfolio={data} /><PortfolioChart /></>}
      <div className="overview-grid">{data && <HoldingsCard portfolio={data} />}{activity.isPending && <p className="overview-state" role="status">Loading activity…</p>}{activity.isError && <div className="overview-state" role="alert"><p>Activity data is unavailable.</p><Button variant="outline" onClick={() => void activity.refetch()}>Try again</Button></div>}{activity.data && <ActivityCard data={activity.data} />}</div></>}
  </main></>;
}
