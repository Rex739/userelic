import type { ReactNode } from "react";
import { AppShell } from "@/features/app-shell/components/app-shell";
import { SessionRefresh } from "@/features/auth/components/session-refresh";
import { WalletProvisioner } from "@/features/wallet/components/wallet-provisioner";
import { WelcomeGuide } from "@/features/welcome/components/welcome-guide";
import "./dashboard.css";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <AppShell><SessionRefresh /><WalletProvisioner /><WelcomeGuide />{children}</AppShell>;
}
