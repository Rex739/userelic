import type { Metadata } from "next";
import { LiquidityScreen } from "@/features/liquidity/components/liquidity-screen";

export const metadata: Metadata = { title: "Liquidity" };

export default function LiquidityPage() {
  return <LiquidityScreen />;
}
