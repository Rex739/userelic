"use client";

import Link from "next/link";
import { Notice } from "@/components/shared/notice";
import { PageContent } from "@/components/shared/page-content";
import { QueryState } from "@/components/shared/query-state";
import { Card, CardTitle } from "@/components/ui/card";
import { usePortfolio } from "../hooks/use-portfolio";
import { HoldingsTable } from "./holdings-table";
import { IncompleteNotice } from "./incomplete-notice";
import { SummaryCards } from "./summary-cards";

export function PortfolioScreen() {
  return (
    <PageContent title="Portfolio" heading="Everything you hold" description="Choose an investment to sell it.">
      <QueryState query={usePortfolio()} loading="Loading your portfolio…">{(summary) => (
        <>
          <IncompleteNotice summary={summary} />
          <SummaryCards summary={summary} />
          <Card className="overview-card">
            <CardTitle>Holdings</CardTitle>
            {summary.rows.length ? <HoldingsTable summary={summary} linked /> : <Notice className="mt-4">Nothing here yet. <Link className="view-link" href="/wallet">Deposit USDC</Link> to get started.</Notice>}
          </Card>
        </>
      )}</QueryState>
    </PageContent>
  );
}
