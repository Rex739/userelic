"use client";

import { usePrivy } from "@privy-io/react-auth";
import { Notice } from "@/components/shared/notice";
import { PageContent } from "@/components/shared/page-content";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardTitle } from "@/components/ui/card";
import { useSignOut } from "@/features/auth/hooks/use-sign-out";
import { errorMessage } from "@/lib/error-message";
import { useUiStore } from "@/store/ui-store";

export function SettingsScreen() {
  const { user, ready } = usePrivy();
  const signOut = useSignOut();
  const setGuideOpen = useUiStore((state) => state.setGuideOpen);
  return (
    <PageContent title="Settings">
      <Card className="overview-card grid max-w-xl justify-items-start gap-4 text-sm">
        <CardTitle>Signed in with Google</CardTitle>
        {!ready ? <div role="status" aria-label="Loading account"><Skeleton className="h-4 w-48" /><span className="sr-only">Loading account…</span></div> : <p>{user?.google?.email ?? "Email unavailable"}</p>}
        <Button variant="outline" disabled={signOut.isPending} onClick={() => signOut.mutate()}>{signOut.isPending ? "Signing out…" : "Sign out"}</Button>
        {signOut.error && <Notice tone="error">{errorMessage(signOut.error)}</Notice>}
      </Card>
      <Card className="overview-card mt-4 grid max-w-xl justify-items-start gap-4 text-sm">
        <CardTitle>Welcome guide</CardTitle>
        <p>How to open your wallet, invest and cash out.</p>
        <Button variant="outline" onClick={() => setGuideOpen(true)}>Show the guide</Button>
      </Card>
    </PageContent>
  );
}
