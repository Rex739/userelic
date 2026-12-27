"use client";

import { useEffect } from "react";
import { useWallet } from "@/features/wallet/hooks/use-wallet";
import { useUiStore } from "@/store/ui-store";
import { hasSeenGuide, markGuideSeen } from "../lib/seen";
import { GuideDialog } from "./guide-dialog";

/** Opens the guide by itself on a user's first visit, and whenever Settings asks for it. */
export function WelcomeGuide() {
  const me = useWallet().data;
  const { guideOpen, setGuideOpen } = useUiStore();
  // In view-only mode there is no wallet of one's own to open.
  const newUser = me && me.wallet.status !== "view_only" ? me.userId : undefined;
  useEffect(() => {
    if (newUser && !hasSeenGuide(newUser)) setGuideOpen(true);
  }, [newUser, setGuideOpen]);
  return <GuideDialog open={guideOpen} onClose={() => { if (me) markGuideSeen(me.userId); setGuideOpen(false); }} />;
}
