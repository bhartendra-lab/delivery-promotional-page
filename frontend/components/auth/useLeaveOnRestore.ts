"use client";

import { useEffect, useRef } from "react";

/**
 * When the browser brings this page back from its back-forward cache (Back
 * after a full page load, such as the Google sign-in round trip), it is shown
 * exactly as it was left and no effect runs again. On that restore `target` is
 * asked where to go instead; an answer replaces this history entry, so Back
 * from the dashboard never shows the sign-in code step or a finished
 * onboarding step (lib/back-guard.ts). A normal load is the page's own business.
 */
export function useLeaveOnRestore(target: () => string | null): void {
  const latest = useRef(target);
  useEffect(() => {
    latest.current = target;
  });
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      const dest = latest.current();
      if (dest && dest !== `${window.location.pathname}${window.location.search}`) window.location.replace(dest);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);
}
