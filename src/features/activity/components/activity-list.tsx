"use client";

import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { TransactionLink } from "@/components/shared/transaction-link";
import { useAssets } from "@/features/explore/hooks/use-assets";
import { cn } from "@/lib/utils";
import type { ActivityItem } from "@/services/api/transactions";
import { describeActivity } from "../lib/describe-activity";

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
const statusText = { submitted: "Confirming", failed: "Failed", succeeded: undefined } as const;

export function ActivityList({ items }: { items: ActivityItem[] }) {
  const assets = useAssets().data ?? [];
  if (!items.length) return <p className="py-6 text-sm text-muted-foreground">Nothing yet. Your trades and withdrawals will appear here.</p>;
  return (
    <div className="mt-3">
      {items.map((item) => {
        const { title, amount, incoming } = describeActivity(item, assets);
        const Icon = incoming ? ArrowDownLeft : ArrowUpRight;
        const status = statusText[item.status];
        return (
          <div className="activity-row" key={item.id}>
            <span className={cn("activity-icon", incoming && "incoming")}><Icon size={18} aria-hidden="true" /></span>
            <div><strong>{title}{status && ` · ${status}`}</strong><small>{dateFormat.format(new Date(item.createdAt))}</small></div>
            <div className="activity-amount">
              {amount && <strong className="tabular-numbers">{amount}</strong>}
              {item.hash && <TransactionLink hash={item.hash} />}
            </div>
          </div>
        );
      })}
    </div>
  );
}
