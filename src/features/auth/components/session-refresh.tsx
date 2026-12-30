"use client";

import { usePrivy } from "@privy-io/react-auth";
import { useEffect } from "react";

const REFRESH_MS = 4 * 60_000;

function PrivySessionRefresh() {
  const { ready, authenticated, getAccessToken } = usePrivy();
  useEffect(() => {
    if (!ready || !authenticated) return;
    const controller = new AbortController();
    let running = false;
    const refresh = async () => {
      if (running || controller.signal.aborted) return;
      running = true;
      try {
        const token = await getAccessToken();
        if (token && !controller.signal.aborted) await fetch("/api/auth/session", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }), cache: "no-store", signal: controller.signal,
        });
      } catch {
        // A later refresh or the login page can retry if the network is unavailable.
      } finally { running = false; }
    };
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    void refresh();
    const timer = window.setInterval(onVisible, REFRESH_MS);
    document.addEventListener("visibilitychange", onVisible);
    return () => { controller.abort(); window.clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [ready, authenticated, getAccessToken]);
  return null;
}

export function SessionRefresh() {
  return process.env.NEXT_PUBLIC_PRIVY_APP_ID ? <PrivySessionRefresh /> : null;
}
