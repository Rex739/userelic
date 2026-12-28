import { ArrowLeftRight, CircleDollarSign, Compass, Home, Settings, WalletCards } from "lucide-react";

export const navigation = [
  { label: "Overview", href: "/overview", icon: Home },
  { label: "Explore", href: "/explore", icon: Compass },
  { label: "Borrow", href: "/borrow", icon: CircleDollarSign },
  { label: "Liquidity", href: "/liquidity", icon: ArrowLeftRight },
  { label: "Wallet", href: "/wallet", icon: WalletCards },
  { label: "Settings", href: "/settings", icon: Settings },
] as const;

/** A section stays highlighted on its sub-pages, such as /explore/<asset>. */
export const isActive = (pathname: string, href: string) => (href === "/overview" && (pathname === "/activity" || pathname.startsWith("/activity/"))) || pathname === href || pathname.startsWith(`${href}/`);
