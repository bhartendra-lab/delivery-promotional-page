"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { getCompany, setCompany, isAuthenticated, needsOnboarding } from "@/lib/auth";
import { getCompanyDetails, refreshSessionIfStale } from "@/lib/api";
import { Sidebar, useSidebarCollapsed } from "@/components/dashboard/Sidebar";
import { Topbar } from "@/components/dashboard/Topbar";
import { ActiveUploadsIndicator } from "@/components/dashboard/ActiveUploadsIndicator";
import { ChromeProvider, useChrome } from "@/components/dashboard/ChromeContext";
import { SubscriptionProvider, useSubscription } from "@/components/billing/SubscriptionProvider";
import { UpgradeModalProvider } from "@/components/billing/UpgradeModalProvider";
import { SubscriptionBanner } from "@/components/billing/SubscriptionBanner";
import { RemindersProvider } from "@/components/dashboard/RemindersProvider";
import { CustomDomainDialog } from "@/components/dashboard/CustomDomainDialog";
import { Spinner } from "@/components/ui/Spinner";
import { StudioTermsGate } from "@/components/legal/StudioTermsGate";
import type { StudioTermsState } from "@/lib/legal";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [ready, setReady] = useState(false);
  // Whether THIS user must still accept the Studio Terms (from company details).
  const [studioTerms, setStudioTerms] = useState<StudioTermsState | null>(null);

  useEffect(() => {
    if (!isAuthenticated()) {
      // The query string goes along with the path: a signed-out Member who
      // opens a link like /dashboard/events/<id>?extend=1 (the validity
      // reminder email) must land back on exactly that after signing in, and
      // with the pathname alone the "?extend=1" was lost. The login page still
      // passes `next` through sanitizeRedirectPath, which only ever allows a
      // same-origin relative path.
      router.replace(`/login?next=${encodeURIComponent(`${pathname}${window.location.search}${window.location.hash}`)}`);
      return;
    }
    // Keeps this device signed in: a no-op until the token is a day old, then
    // swapped for one good for another year. Fire-and-forget.
    void refreshSessionIfStale();
    const cached = getCompany();
    if (cached) {
      if (needsOnboarding(cached)) {
        router.replace("/onboarding");
        return;
      }
      // A studio that has not paid yet is let in: it can use the dashboard and
      // finish its profile, and is only stopped at creating an event.
      // eslint-disable-next-line react-hooks/set-state-in-effect -- auth/onboarding gate: flips once after a synchronous cache check
      setReady(true);
      // Refresh the cache in the BACKGROUND, without re-running the gate above.
      //
      // The cached company used to be written only at login and on a Settings
      // save, so a tab that stayed signed in could serve a week-old company.
      // That was survivable when the cache only fed the Topbar's studio name;
      // it is not now that every gallery link is derived from it
      // (lib/gallery-url) — a studio who connected their domain on their laptop
      // would keep copying deliver.vyavasth.in links on their desktop until the
      // token expired.
      //
      // Deliberately does NOT re-evaluate needsOnboarding: the gate has already
      // decided from the cache, and letting a late response redirect someone
      // mid-session would be a behaviour change well beyond keeping links fresh.
      getCompanyDetails()
        .then((res) => {
          setCompany(res.company);
          if (res.studio_terms) setStudioTerms(res.studio_terms);
        })
        .catch(() => {
          /* best-effort; the cache simply stays as it was */
        });
    } else {
      getCompanyDetails()
        .then((res) => {
          setCompany(res.company);
          if (res.studio_terms) setStudioTerms(res.studio_terms);
          if (needsOnboarding(res.company)) {
            router.replace("/onboarding");
            return;
          }
          setReady(true);
        })
        .catch(() => setReady(true));
    }
  }, [router, pathname]);

  if (!ready) {
    return (
      <div className="flex min-h-screen flex-1 items-center justify-center bg-[var(--color-brand-bg)]">
        <div className="flex flex-col items-center gap-3">
          <Spinner size="lg" />
          <p className="text-sm text-[var(--color-brand-muted)]">Loading your studio…</p>
        </div>
      </div>
    );
  }

  return (
    <ChromeProvider>
      <SubscriptionProvider>
        <UpgradeModalProvider>
          <RemindersProvider>
            <DashboardShell>{children}</DashboardShell>
            {/* Layout-level, not page-level (unlike WelcomeDialog, which is
                mounted on the dashboard home): a studio's plan can activate on
                the billing page, on /checkout, or silently via a Razorpay
                webhook they see the result of on whatever page they open next.
                `should_show` is computed server-side, so wherever they land is
                where the prompt appears. */}
            <CustomDomainDialog />
            {/* Every studio user who has not accepted the current Studio Terms. */}
            <StudioTermsGate state={studioTerms} onAccepted={setStudioTerms} />
          </RemindersProvider>
        </UpgradeModalProvider>
      </SubscriptionProvider>
    </ChromeProvider>
  );
}

function DashboardShell({ children }: { children: React.ReactNode }) {
  const [collapsed, setCollapsed] = useSidebarCollapsed();
  const { mainRef } = useChrome();
  const { snapshot } = useSubscription();

  return (
    <div className="dash-root flex h-screen overflow-hidden bg-[var(--color-brand-chrome)] text-[var(--color-brand-ink)]">
      <Sidebar collapsed={collapsed} setCollapsed={setCollapsed} />
      <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
        <Topbar />
        {/* The content panel: the page colour on the frame colour, in one bordered
            panel with rounded left corners, inset from the right and bottom edge.
            The frame (sidebar and top bar) never scrolls; the panel's <main> does.
            Under 640px it is full-bleed: no inset, no radius, no border. */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--color-brand-bg)] sm:mb-3 sm:mr-3 sm:rounded-l-panel sm:border sm:border-[var(--color-brand-border)]">
          <SubscriptionBanner snapshot={snapshot} scope="app" className="px-4 pt-4 sm:px-6" />
          <main ref={mainRef as React.RefObject<HTMLElement>} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
            {children}
          </main>
        </div>
      </div>
      {/* Floats above every dashboard page: uploads keep running when you
          navigate away, so they need a permanent, reachable home. */}
      <ActiveUploadsIndicator />
    </div>
  );
}
