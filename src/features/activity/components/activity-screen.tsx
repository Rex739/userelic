"use client";

import { PageContent } from "@/components/shared/page-content";
import { Notice } from "@/components/shared/notice";
import { useNetwork } from "@/features/app-shell/hooks/use-network";
import { QueryState } from "@/components/shared/query-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useWallet } from "@/features/wallet/hooks/use-wallet";
import { useActivity } from "../hooks/use-activity";
import { ActivityList } from "./activity-list";

export function ActivityScreen() {
  const activity = useActivity(50);
  const wallet = useWallet().data?.wallet;
  const network = useNetwork().data;
  const viewOnly = wallet?.status === "view_only";
  return (
    <PageContent title="Activity">
      <Card className="overview-card">
        <p className="mb-4 text-sm text-muted-foreground">{viewOnly ? "Payments to and from this account on the Stellar network." : "Trades, fees and withdrawals made here. Deposits appear in your balance."}</p>
        <QueryState query={activity} loading="Loading your activity…">{(items) => <ActivityList items={items} />}</QueryState>
        {activity.moreFailed && (
          <Notice tone="error" className="mt-4">
            We couldn’t load older transactions.{" "}
            {wallet?.address && network && (
              <a className="underline" target="_blank" rel="noreferrer"
                href={`https://stellar.expert/explorer/${network === "mainnet" ? "public" : "testnet"}/account/${wallet.address}`}>
                View wallet history on Stellar
              </a>
            )}
          </Notice>
        )}
        {activity.hasMore && (
          <Button className="mt-4" variant="outline" disabled={activity.loadingMore} onClick={activity.loadMore}>
            {activity.loadingMore ? "Loading…" : activity.moreFailed ? "Try again" : "Show more"}
          </Button>
        )}
      </Card>
    </PageContent>
  );
}
