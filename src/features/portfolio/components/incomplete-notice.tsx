import { Notice } from "@/components/shared/notice";
import type { PortfolioSummary } from "../lib/summarize";

export function IncompleteNotice({ summary }: { summary: PortfolioSummary }) {
  if (summary.complete) return null;
  return <Notice className="mb-4">Some balances, prices or loans could not be read right now, so these totals may be incomplete.</Notice>;
}
