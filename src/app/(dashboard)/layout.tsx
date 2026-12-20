import type { ReactNode } from "react";
import { AppShell } from "@/features/app-shell/components/app-shell";
import "./dashboard.css";

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
