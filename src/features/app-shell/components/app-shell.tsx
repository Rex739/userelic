"use client";

import { useState, type ReactNode } from "react";
import { DesktopNavigation, MobileNavigation } from "./app-navigation";

export function AppShell({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(false);
  return <div className={`app-layout${collapsed ? " is-sidebar-collapsed" : ""}`}><DesktopNavigation collapsed={collapsed} onToggle={() => setCollapsed((value) => !value)} /><div className="app-main">{children}</div><MobileNavigation /></div>;
}
