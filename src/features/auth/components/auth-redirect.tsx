"use client";

import { usePrivy } from "@privy-io/react-auth";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

function PrivyAuthRedirect() {
  const { ready, authenticated, getAccessToken } = usePrivy();
  const router = useRouter();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!ready || !authenticated) return;
    let cancelled = false;
    async function establishSession() {
      try {
        const token = await getAccessToken();
        if (!token) throw new Error("Missing access token");
        const response = await fetch("/api/auth/session", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Session verification failed");
        if (!cancelled) router.replace("/overview");
      } catch {
        if (!cancelled) setError(true);
      }
    }
    void establishSession();
    return () => { cancelled = true; };
  }, [ready, authenticated, getAccessToken, router, attempt]);

  if (!error) return null;
  return <div className="auth-redirect-error" role="alert">Unable to verify your session. <button type="button" onClick={() => { setError(false); setAttempt((count) => count + 1); }}>Try again</button></div>;
}

export function AuthRedirect() {
  return process.env.NEXT_PUBLIC_PRIVY_APP_ID ? <PrivyAuthRedirect /> : null;
}
