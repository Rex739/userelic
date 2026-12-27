"use client";

import Link from "next/link";
import { Notice } from "@/components/shared/notice";
import { PageContent } from "@/components/shared/page-content";
import { QueryState } from "@/components/shared/query-state";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { ActivityList } from "@/features/activity/components/activity-list";
import { useActivity } from "@/features/activity/hooks/use-activity";
import { HoldingsTable } from "@/features/portfolio/components/holdings-table";
import { HistoryCard } from "@/features/portfolio/components/history-card";
import { IncompleteNotice } from "@/features/portfolio/components/incomplete-notice";
import { SummaryCards } from "@/features/portfolio/components/summary-cards";
import { usePortfolio } from "@/features/portfolio/hooks/use-portfolio";
import { useWallet } from "@/features/wallet/hooks/use-wallet";
import { formatSignedUsd } from "@/lib/money";

const RECENT = 5;

export function OverviewScreen() {
  const portfolio = usePortfolio();
  const activity = useActivity();
  const active = useWallet().data?.wallet.status === "active"; // a shared view-only account has no history of its own
  return (
    <PageContent title="Overview" heading="Your money, in perspective" description="A little more clarity for your next move.">
      <QueryState query={portfolio} loading="Loading your portfolio…">{(summary) => (
        <>
          <div className="mb-6">
            <p className="portfolio-heading mt-0!">Portfolio value</p>
            <p className="portfolio-value">{summary.total === null ? "Unknown" : formatSignedUsd(summary.total, summary.decimals)}</p>
          </div>
          <IncompleteNotice summary={summary} />
          <SummaryCards summary={summary} />
          {active && <HistoryCard summary={summary} updatedAt={portfolio.updatedAt} />}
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
