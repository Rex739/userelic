"use client";

import Link from "next/link";
import { Notice } from "@/components/shared/notice";
import { PageContent } from "@/components/shared/page-content";
import { QueryState } from "@/components/shared/query-state";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ActivityList } from "@/features/activity/components/activity-list";
import { useActivity } from "@/features/activity/hooks/use-activity";
import { HoldingsTable } from "@/features/portfolio/components/holdings-table";
import { IncompleteNotice } from "@/features/portfolio/components/incomplete-notice";
import { SummaryCards } from "@/features/portfolio/components/summary-cards";
import { usePortfolio } from "@/features/portfolio/hooks/use-portfolio";
import { formatUsd } from "@/lib/money";

const RECENT = 5;

/** What is owned minus what is owed, which can be less than nothing. */
const formatTotal = (total: bigint, decimals: number) => (total < 0n ? `−${formatUsd(-total, decimals)}` : formatUsd(total, decimals));

export function OverviewScreen() {
  const portfolio = usePortfolio();
  const activity = useActivity();
  return (
    <PageContent title="Overview" heading="Your money, in perspective" description="A little more clarity for your next move.">
      <QueryState query={portfolio} loading="Loading your portfolio…">{(summary) => (
        <>
          <div className="mb-6">
            <p className="portfolio-heading mt-0!">Portfolio value</p>
            <p className="portfolio-value">{summary.total === null ? "Unknown" : formatTotal(summary.total, summary.decimals)}</p>
          </div>
          <IncompleteNotice summary={summary} />
          <SummaryCards summary={summary} />
        </>
      )}</QueryState>
      {/* Each card loads and fails by itself, so a problem with one never hides the other. */}
      <div className="overview-grid">
        {portfolio.data && (
          <Card className="overview-card">
            <CardHeader><div><p className="card-eyebrow">YOUR ASSETS</p><CardTitle>Holdings</CardTitle></div><Link href="/portfolio" className="view-link">View all</Link></CardHeader>
            {portfolio.data.rows.length ? <HoldingsTable summary={portfolio.data} /> : <Notice className="mt-4">Nothing here yet. <Link className="view-link" href="/wallet">Make a deposit</Link> to get started.</Notice>}
          </Card>
        )}
        <Card className="overview-card">
          <CardHeader><div><p className="card-eyebrow">LATEST MOVEMENTS</p><CardTitle>Recent activity</CardTitle></div><Link href="/activity" className="view-link">View all</Link></CardHeader>
          <QueryState query={activity} loading="Loading your activity…">{(items) => <ActivityList items={items.slice(0, RECENT)} />}</QueryState>
        </Card>
      </div>
    </PageContent>
  );
}
