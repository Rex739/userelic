"use client";

import { Notice } from "@/components/shared/notice";
import { PageContent } from "@/components/shared/page-content";
import { QueryState } from "@/components/shared/query-state";
import { CASH_CODE } from "@/features/portfolio/lib/summarize";
import { useAssets } from "../hooks/use-assets";
import { AssetList } from "./asset-list";

export function ExploreScreen() {
  return (
    <PageContent title="Explore">
      <QueryState query={useAssets()} loading="Loading assets…" variant="table">{(assets) => {
        const investments = assets.filter(({ code }) => code !== CASH_CODE);
        if (!investments.length) return <Notice>These assets only exist on Stellar’s main network, so there is nothing to buy on the test network.</Notice>;
        return <AssetList assets={investments} />;
      }}</QueryState>
    </PageContent>
  );
}
