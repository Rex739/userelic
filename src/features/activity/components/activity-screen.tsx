"use client";

import { PageContent } from "@/components/shared/page-content";
import { QueryState } from "@/components/shared/query-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useActivity } from "../hooks/use-activity";
import { ActivityList } from "./activity-list";

export function ActivityScreen() {
  const activity = useActivity();
  return (
    <PageContent title="Activity" heading="What you’ve done" description="Trades, fees and withdrawals made here. Deposits show up in your balance, not in this list.">
      <Card className="overview-card">
        <QueryState query={activity} loading="Loading your activity…">{(items) => <ActivityList items={items} />}</QueryState>
        {activity.hasMore && <Button className="mt-4" variant="outline" disabled={activity.loadingMore} onClick={activity.loadMore}>{activity.loadingMore ? "Loading…" : "Show more"}</Button>}
      </Card>
    </PageContent>
  );
}
