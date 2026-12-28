import type { Metadata } from "next";
import { WalletScreen } from "@/features/wallet/components/wallet-screen";

export const metadata: Metadata = { title: "Wallet" };

/** MoonPay adds `transactionId` to the address it sends users back to. */
interface WalletPageProps { searchParams: Promise<{ transactionId?: string | string[] }> }

export default async function WalletPage({ searchParams }: WalletPageProps) {
  return <WalletScreen purchased={!!(await searchParams).transactionId} />;
}
