import type { ReactNode } from "react";
import { DesktopNavigation, MobileNavigation } from "./app-navigation";

export function AppShell({ children }: { children: ReactNode }) {
  return <div className="app-layout"><DesktopNavigation /><div className="app-main">{children}</div><MobileNavigation /></div>;
}
