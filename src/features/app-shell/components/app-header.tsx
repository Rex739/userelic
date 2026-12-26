import { Brand } from "@/components/brand/brand";

export function AppHeader({ title, badge }: { title: string; badge?: string }) {
  return <header className="app-header"><div className="app-header-brand"><Brand /></div><div className="app-header-title"><h1>{title}</h1>{badge && <span className="sample-badge">{badge}</span>}</div><div className="app-header-note">A better view of your money <span>✳</span></div></header>;
}
