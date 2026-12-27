import type { Metadata } from "next";
import { BorrowScreen } from "@/features/borrow/components/borrow-screen";

export const metadata: Metadata = { title: "Borrow" };

export default function BorrowPage() {
  return <BorrowScreen />;
}
