import type { ReactNode } from "react";
import { AppShell } from "@/features/app-shell/components/app-shell";
import { WalletProvisioner } from "@/features/wallet/components/wallet-provisioner";
import { WelcomeGuide } from "@/features/welcome/components/welcome-guide";
import "./dashboard.css";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <AppShell><WalletProvisioner /><WelcomeGuide />{children}</AppShell>;
}
