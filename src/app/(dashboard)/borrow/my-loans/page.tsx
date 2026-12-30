import type { Metadata } from "next";
import { BorrowScreen } from "@/features/borrow/components/borrow-screen";

export const metadata: Metadata = { title: "My loans" };

export default async function MyLoansPage({ searchParams }: { searchParams: Promise<{ market?: string | string[] }> }) {
  const { market } = await searchParams;
  return <BorrowScreen myLoans selectedMarket={typeof market === "string" ? market : undefined} />;
}
