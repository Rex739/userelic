import { Brand } from "@/components/brand/brand";

export function AppHeader({ title }: { title: string }) {
  return <header className="app-header"><div className="app-header-brand"><Brand /></div><div className="app-header-title"><h1>{title}</h1><span className="sample-badge">Sample data</span></div><div className="app-header-note">A better view of your money <span>✳</span></div></header>;
}
