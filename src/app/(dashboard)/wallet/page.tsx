import type { Metadata } from "next";
import { WalletScreen } from "@/features/wallet/components/wallet-screen";

export const metadata: Metadata = { title: "Wallet" };

export default function WalletPage() {
  return <WalletScreen />;
}
