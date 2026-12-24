import { Activity, ArrowLeftRight, CircleDollarSign, Compass, Home, Layers3, Settings, WalletCards } from "lucide-react";

export const navigation = [
  { label: "Overview", href: "/overview", icon: Home },
  { label: "Explore", href: "/explore", icon: Compass },
  { label: "Portfolio", href: "/portfolio", icon: Layers3 },
  { label: "Borrow", href: "/borrow", icon: CircleDollarSign },
  { label: "Liquidity", href: "/liquidity", icon: ArrowLeftRight },
  { label: "Activity", href: "/activity", icon: Activity },
  { label: "Wallet", href: "/wallet", icon: WalletCards },
  { label: "Settings", href: "/settings", icon: Settings },
] as const;

/** A section stays highlighted on its sub-pages, such as /explore/<asset>. */
export const isActive = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);
