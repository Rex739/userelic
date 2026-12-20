"use client";

import { useLoginWithOAuth, usePrivy } from "@privy-io/react-auth";
import { useState } from "react";
import { Button } from "@/components/ui/button";

function GoogleIcon() {
  return (
    <svg aria-hidden="true" width="22" height="22" viewBox="0 0 48 48">
      <path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5.1h6.6c3.9-3.6 6.1-8.8 6.1-15Z" />
      <path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.6-5.1c-1.8 1.2-4.1 1.9-6.9 1.9-5.3 0-9.8-3.6-11.4-8.4H5.8v5.3A20 20 0 0 0 24 44Z" />
      <path fill="#FBBC05" d="M12.6 27.5a12 12 0 0 1 0-7.1v-5.3H5.8a20 20 0 0 0 0 17.7l6.8-5.3Z" />
      <path fill="#EA4335" d="M24 12.1c3 0 5.7 1 7.8 3l5.9-5.8A19.2 19.2 0 0 0 24 4 20 20 0 0 0 5.8 15.1l6.8 5.3C14.2 15.7 18.7 12.1 24 12.1Z" />
    </svg>
  );
}

function PrivyGoogleSignIn() {
  const { ready, authenticated, logout } = usePrivy();
  const [error, setError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const { initOAuth, loading } = useLoginWithOAuth({
    onComplete: () => setError(null),
    onError: () => setError("Google sign-in could not be completed. Please try again."),
  });

  async function startSignIn() {
    setError(null);
    try {
      await initOAuth({ provider: "google" });
    } catch {
      setError("Google sign-in could not be started. Please try again.");
    }
  }

  async function signOut() {
    setError(null);
    setSigningOut(true);
    try {
      await logout();
    } catch {
      setError("Could not sign out. Please try again.");
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="signin-action">
      {authenticated && ready ? (
        <>
          <p role="status">You’re signed in.</p>
          <Button className="signin-google" variant="outline" size="lg" disabled={signingOut} onClick={signOut}>
            {signingOut ? "Signing out…" : "Sign out"}
          </Button>
        </>
      ) : (
        <Button className="signin-google" variant="outline" size="lg" disabled={!ready || loading} onClick={startSignIn}>
          <GoogleIcon />
          {!ready ? "Loading sign-in…" : loading ? "Connecting to Google…" : "Continue with Google"}
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function GoogleSignIn() {
  if (!process.env.NEXT_PUBLIC_PRIVY_APP_ID) {
    return <div className="signin-action"><Button className="signin-google" variant="outline" size="lg" disabled><GoogleIcon />Continue with Google</Button><p role="alert">Sign-in is not configured.</p></div>;
  }

  return <PrivyGoogleSignIn />;
}
