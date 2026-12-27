"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { Brand } from "@/components/brand/brand";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { isActive, navigation } from "../navigation";
import { SignOut } from "./sign-out";

function NavigationLinks({ closeOnSelect = false }: { closeOnSelect?: boolean }) {
  const pathname = usePathname();
  return <>{navigation.map(({ href, label, icon: Icon }) => {
    const link = <Link href={href} className={`app-nav-link${isActive(pathname, href) ? " is-active" : ""}`} aria-label={label} title={label} aria-current={isActive(pathname, href) ? "page" : undefined}><Icon size={19} aria-hidden="true" /><span>{label}</span></Link>;
    return closeOnSelect ? <SheetClose asChild key={href}>{link}</SheetClose> : <span key={href}>{link}</span>;
  })}</>;
}

export function DesktopNavigation({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;
  return <aside className="app-sidebar"><div className="sidebar-header"><Link href="/overview" aria-label="userelic overview"><Brand /></Link><button type="button" className="sidebar-toggle" onClick={onToggle} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed} aria-controls="desktop-navigation"><ToggleIcon size={19} aria-hidden="true" /></button></div><nav id="desktop-navigation" aria-label="Main navigation" className="app-side-nav"><NavigationLinks /></nav><div className="sidebar-sign-out"><SignOut /></div></aside>;
}

export function MobileNavigation() {
  const pathname = usePathname();
  const main = navigation.filter(({ label }) => ["Overview", "Explore", "Portfolio", "Wallet"].includes(label));
  return <nav className="app-mobile-nav" aria-label="Mobile navigation">{main.map(({ href, label, icon: Icon }) => <Link key={href} href={href} aria-current={isActive(pathname, href) ? "page" : undefined} className={isActive(pathname, href) ? "is-active" : ""}><Icon size={20} aria-hidden="true" /><span>{label}</span></Link>)}<Sheet><SheetTrigger asChild><Button className="app-mobile-more" variant="outline"><Menu size={20} aria-hidden="true" /><span>More</span></Button></SheetTrigger><SheetContent className="app-menu-sheet"><SheetTitle>Explore userelic</SheetTitle><SheetDescription>Choose a section to explore.</SheetDescription><SheetClose asChild><Button variant="outline" className="app-menu-close" aria-label="Close menu"><X size={18} /></Button></SheetClose><div className="app-menu-links"><NavigationLinks closeOnSelect /></div><SignOut /></SheetContent></Sheet></nav>;
}
