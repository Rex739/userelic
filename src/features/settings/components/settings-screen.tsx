"use client";

import { usePrivy } from "@privy-io/react-auth";
import { Notice } from "@/components/shared/notice";
import { PageContent } from "@/components/shared/page-content";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { useSignOut } from "@/features/auth/hooks/use-sign-out";
import { errorMessage } from "@/lib/error-message";

export function SettingsScreen() {
  const { user } = usePrivy();
  const signOut = useSignOut();
  return (
    <PageContent title="Settings" heading="Your account">
      <Card className="overview-card grid max-w-xl justify-items-start gap-4 text-sm">
        <CardTitle>Signed in with Google</CardTitle>
        <p>{user?.google?.email ?? "Loading…"}</p>
        <Button variant="outline" disabled={signOut.isPending} onClick={() => signOut.mutate()}>{signOut.isPending ? "Signing out…" : "Sign out"}</Button>
        {signOut.error && <Notice tone="error">{errorMessage(signOut.error)}</Notice>}
      </Card>
    </PageContent>
  );
}
