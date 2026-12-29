"use client";

import Link from "next/link";
import { Fragment } from "react";
import { usePathname } from "next/navigation";
import { ChevronDown, CircleDollarSign, ClipboardList, Menu, PanelLeftClose, PanelLeftOpen, X } from "lucide-react";
import { Brand } from "@/components/brand/brand";
import { Button } from "@/components/ui/button";
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { isActive, navigation } from "../navigation";
import { SignOut } from "./sign-out";

function NavigationLinks({ closeOnSelect = false }: { closeOnSelect?: boolean }) {
  const pathname = usePathname();
  return <>{navigation.map(({ href, label, icon: Icon }) => {
    if (href === "/borrow") {
      const loanActive = isActive(pathname, "/borrow/my-loans");
      const marketActive = isActive(pathname, "/borrow") && !loanActive;
      const markets = <Link href="/borrow" className={`app-nav-link app-nav-sublink${marketActive ? " is-active" : ""}`} aria-current={marketActive ? "page" : undefined} aria-label="Borrowing markets" title="Borrowing markets"><Icon size={19} aria-hidden="true" /><span>Markets</span></Link>;
      const loans = <Link href="/borrow/my-loans" className={`app-nav-link app-nav-sublink${loanActive ? " is-active" : ""}`} aria-current={loanActive ? "page" : undefined} aria-label="My loans" title="My loans"><ClipboardList size={19} aria-hidden="true" /><span>My loans</span></Link>;
      return <details className="app-nav-group" key={href} open={isActive(pathname, href) || undefined}>
        <summary className={`app-nav-link app-nav-group-trigger${isActive(pathname, href) ? " is-current" : ""}`} title="Borrow"><Icon size={19} aria-hidden="true" /><span>Borrow</span><ChevronDown className="app-nav-chevron" size={16} aria-hidden="true" /></summary>
        <div className="app-nav-children">{closeOnSelect ? <SheetClose asChild>{markets}</SheetClose> : markets}{closeOnSelect ? <SheetClose asChild>{loans}</SheetClose> : loans}</div>
      </details>;
    }
    const active = isActive(pathname, href);
    const link = <Link href={href} className={`app-nav-link${active ? " is-active" : ""}`} aria-label={label} title={label} aria-current={active ? "page" : undefined}><Icon size={19} aria-hidden="true" /><span>{label}</span></Link>;
    return <Fragment key={href}>{closeOnSelect ? <SheetClose asChild>{link}</SheetClose> : link}</Fragment>;
  })}</>;
}

export function DesktopNavigation({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const ToggleIcon = collapsed ? PanelLeftOpen : PanelLeftClose;
  return <aside className="app-sidebar"><div className="sidebar-header"><Link href="/overview" aria-label="userelic overview"><Brand /></Link><button type="button" className="sidebar-toggle" onClick={onToggle} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed} aria-controls="desktop-navigation"><ToggleIcon size={19} aria-hidden="true" /></button></div><nav id="desktop-navigation" aria-label="Main navigation" className="app-side-nav"><NavigationLinks /></nav><div className="sidebar-sign-out"><SignOut /></div></aside>;
}

export function MobileNavigation() {
  const pathname = usePathname();
  const main = navigation.filter(({ label }) => ["Overview", "Explore", "Borrow", "Wallet"].includes(label));
  return <nav className="app-mobile-nav" aria-label="Mobile navigation">{main.map(({ href, label, icon: Icon }) => href === "/borrow" ? (
    <Sheet key={href}>
      <SheetTrigger asChild><Button className={`app-mobile-more${isActive(pathname, href) ? " is-active" : ""}`} variant="outline"><Icon size={20} aria-hidden="true" /><span>{label}</span></Button></SheetTrigger>
      <SheetContent className="app-menu-sheet">
        <SheetTitle>Borrow</SheetTitle><SheetDescription>Choose where you want to go.</SheetDescription>
        <SheetClose asChild><Button variant="outline" className="app-menu-close" aria-label="Close menu"><X size={18} /></Button></SheetClose>
        <div className="app-borrow-links">
          <SheetClose asChild><Link href="/borrow" className="app-nav-link"><CircleDollarSign size={19} aria-hidden="true" /><span>Markets</span></Link></SheetClose>
          <SheetClose asChild><Link href="/borrow/my-loans" className="app-nav-link"><ClipboardList size={19} aria-hidden="true" /><span>My loans</span></Link></SheetClose>
        </div>
      </SheetContent>
    </Sheet>
  ) : <Link key={href} href={href} aria-current={isActive(pathname, href) ? "page" : undefined} className={isActive(pathname, href) ? "is-active" : ""}><Icon size={20} aria-hidden="true" /><span>{label}</span></Link>)}<Sheet><SheetTrigger asChild><Button className="app-mobile-more" variant="outline"><Menu size={20} aria-hidden="true" /><span>More</span></Button></SheetTrigger><SheetContent className="app-menu-sheet"><SheetTitle>Explore userelic</SheetTitle><SheetDescription>Choose a section to explore.</SheetDescription><SheetClose asChild><Button variant="outline" className="app-menu-close" aria-label="Close menu"><X size={18} /></Button></SheetClose><div className="app-menu-links"><NavigationLinks closeOnSelect /></div><SignOut /></SheetContent></Sheet></nav>;
}
