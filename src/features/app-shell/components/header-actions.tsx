"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { usePrivy } from "@privy-io/react-auth";
import { Bell, Search, UserRound } from "lucide-react";
import { Popover } from "radix-ui";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { useAssets } from "@/features/explore/hooks/use-assets";
import { CASH_CODE } from "@/features/portfolio/lib/summarize";

export function HeaderActions() {
  const { user } = usePrivy();
  const assets = useAssets();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const term = query.trim().toLowerCase();
  const matches = term ? (assets.data ?? []).filter((asset) => asset.code !== CASH_CODE && [asset.code, asset.exposure, asset.provider].some((value) => value.toLowerCase().includes(term))).slice(0, 6) : [];
  const email = user?.google?.email;
  const initial = email?.trim().charAt(0).toUpperCase();
  const assetUrl = (contractId: string, disabled: boolean) => disabled ? "/explore" : `/explore/${encodeURIComponent(contractId)}`;

  return (
    <div className="header-actions">
      <div className="header-search" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }} onKeyDown={(event) => { if (event.key === "Escape") { setOpen(false); event.currentTarget.querySelector("input")?.blur(); } }}>
        <form role="search" onSubmit={(event) => { event.preventDefault(); const first = matches[0]; if (first) { router.push(assetUrl(first.contractId, first.routes.buy.state === "disabled")); setOpen(false); setQuery(""); } }}>
          <Search size={18} aria-hidden="true" />
          <Input aria-label="Search assets" autoComplete="off" placeholder="Search assets" value={query} onFocus={() => setOpen(true)} onChange={(event) => { setQuery(event.target.value); setOpen(true); }} />
        </form>
        {open && term && <div className="header-search-results" aria-label="Asset search results">
          {assets.isLoading ? <p role="status">Searching assets…</p> : assets.error ? <p>Could not load assets.</p> : matches.length ? matches.map((asset) => (
            <Link key={asset.id} href={assetUrl(asset.contractId, asset.routes.buy.state === "disabled")} onClick={() => { setOpen(false); setQuery(""); }}>
              <strong>{asset.code}</strong><span>{asset.exposure}</span>
            </Link>
          )) : <p>No matching assets.</p>}
        </div>}
      </div>
      <Popover.Root>
        <Popover.Trigger asChild><button type="button" className="header-icon-button" aria-label="Notifications"><Bell size={20} aria-hidden="true" /></button></Popover.Trigger>
        <Popover.Portal><Popover.Content className="header-notifications" align="end" sideOffset={10}>
          <h2>Notifications</h2><p>Notifications are not available yet.</p>
        </Popover.Content></Popover.Portal>
      </Popover.Root>
      <Link href="/settings" className="header-avatar" aria-label="Account settings" title={email ?? "Account settings"}>{initial || <UserRound size={19} aria-hidden="true" />}</Link>
    </div>
  );
}
