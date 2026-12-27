"use client";

import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSignOut } from "@/features/auth/hooks/use-sign-out";
import { errorMessage } from "@/lib/error-message";

export function SignOut() {
  const signOut = useSignOut();
  return (
    <div className="app-sign-out">
      <Button variant="outline" aria-label={signOut.isPending ? "Signing out" : "Sign out"} title="Sign out" className="w-full justify-start" disabled={signOut.isPending} onClick={() => signOut.mutate()}>
        <LogOut size={18} aria-hidden="true" /><span>{signOut.isPending ? "Signing out…" : "Sign out"}</span>
      </Button>
      {signOut.error && <p role="alert" className="mt-2 text-xs text-destructive">{errorMessage(signOut.error)}</p>}
    </div>
  );
}
