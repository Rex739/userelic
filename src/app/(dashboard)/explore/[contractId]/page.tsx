import type { Metadata } from "next";
import { TradeScreen } from "@/features/trade/components/trade-screen";

interface AssetPageProps { params: Promise<{ contractId: string }>; searchParams: Promise<{ side?: string | string[] }> }

export const metadata: Metadata = { title: "Asset details" };

export default async function AssetPage({ params, searchParams }: AssetPageProps) {
  const [{ contractId }, { side }] = await Promise.all([params, searchParams]);
  return <TradeScreen contractId={contractId} initialSide={side === "sell" ? "sell" : "buy"} />;
}
