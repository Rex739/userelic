"use client";

import Link from "next/link";
import { Notice } from "@/components/shared/notice";
import { PageContent } from "@/components/shared/page-content";
import { QueryState } from "@/components/shared/query-state";
import { usePortfolio } from "@/features/portfolio/hooks/use-portfolio";
import { RouteComparison } from "./route-comparison";

export function LiquidityScreen() {
  return (
    <PageContent title="Liquidity" heading="Turn investments into cash" description="Compare what you would get, and how long it takes.">
      <QueryState query={usePortfolio()} loading="Loading your investments…">{({ rows }) => {
        const investments = rows.filter((row) => !row.isCash && row.amount !== null);
        return investments.length
          ? <RouteComparison rows={investments} />
          : <Notice>You have no investments to compare yet. <Link className="view-link" href="/explore">Explore assets</Link></Notice>;
      }}</QueryState>
    </PageContent>
  );
}
