"use client";

import { useEffect } from "react";
import { setToken, setCompany, needsOnboarding, takePostLoginRedirect, isAuthenticated } from "@/lib/auth";
import { callbackRestoreTarget } from "@/lib/back-guard";
import { useLeaveOnRestore } from "@/components/auth/useLeaveOnRestore";
import { getCompanyDetails } from "@/lib/api";
import { trackEvent } from "@/lib/analytics";
import { markSignup, sendPendingSignupBeforeLeaving } from "@/lib/signup-attribution";
import { takeSignupSrc } from "@/lib/signup-src";
import { Spinner } from "@/components/ui/Spinner";

/**
 * Studio-side Google SSO landing target — the backend redirects here as
 * `/auth/callback?token=<JWT>` after Google sign-in completes (see
 * googleCallback in the backend's auth.controller.js). Distinct from the
 * guest-facing client-gallery callback under app/(client)/, which uses a
 * different token store (localStorage vs. this cookie-based one).
 */
export default function StudioAuthCallbackPage() {
  // Back to this page after it handed off: never sign in again with an old token.
  useLeaveOnRestore(() => callbackRestoreTarget({ signedIn: isAuthenticated() }));
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");
    if (!token) {
      window.location.replace("/login?error=auth_failed");
      return;
    }
    setToken(token)
      .then(() => getCompanyDetails())
      .then(({ company }) => {
        setCompany(company);
        const isNewStudio = needsOnboarding(company);
        const from = isNewStudio ? takeSignupSrc() : {};
        trackEvent(isNewStudio ? "sign_up" : "login", { method: "google", ...from });
        // Back to the page the signed-out link pointed at (parked by /login
        // before the Google hop). Always taken, so it never lingers.
        const parked = takePostLoginRedirect();
        const dest = isNewStudio ? "/onboarding" : parked;
        // The redirect is a full page load; give GTM a beat to send the event.
        // A new studio's campaign link or page tag is reported to our CRM first (up to 1.5 s), since the next line leaves the page.
        if (isNewStudio) markSignup(from.src);
        void (isNewStudio ? sendPendingSignupBeforeLeaving() : Promise.resolve()).then(() => window.setTimeout(() => window.location.replace(dest), 150));
      })
      .catch(() => {
        window.location.replace("/login?error=auth_failed");
      });
  }, []);

  return (
    <main className="flex min-h-screen flex-1 items-center justify-center bg-[var(--color-brand-bg)]">
      <div className="flex flex-col items-center gap-3">
        <Spinner size="lg" />
        <p className="text-sm text-[var(--color-brand-muted)]">Signing you in…</p>
      </div>
    </main>
  );
}
