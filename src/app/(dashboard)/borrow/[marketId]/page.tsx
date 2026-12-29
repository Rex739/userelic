import type { Metadata } from "next";
import { BorrowScreen } from "@/features/borrow/components/borrow-screen";

export const metadata: Metadata = { title: "Borrow" };

export default async function BorrowMarketPage({ params }: { params: Promise<{ marketId: string }> }) {
  const { marketId } = await params;
  // Next.js passes it as written in the address, and XOXNO's ids contain a colon.
  return <BorrowScreen marketId={decodeURIComponent(marketId)} />;
}
