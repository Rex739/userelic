import { WalletScreen } from "@/features/wallet/components/wallet-screen";

/** MoonPay adds `transactionId` to the address it sends users back to. */
interface WalletPageProps { searchParams: Promise<{ transactionId?: string | string[] }> }

export default async function WalletPage({ searchParams }: WalletPageProps) {
  return <WalletScreen purchased={!!(await searchParams).transactionId} />;
}
