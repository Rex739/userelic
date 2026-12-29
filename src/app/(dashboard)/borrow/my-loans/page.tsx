import type { Metadata } from "next";
import { BorrowScreen } from "@/features/borrow/components/borrow-screen";

export const metadata: Metadata = { title: "My loans" };

export default function MyLoansPage() {
  return <BorrowScreen myLoans />;
}
