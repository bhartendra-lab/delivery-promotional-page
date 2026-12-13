"use client";

import { useEffect, useState } from "react";
import { isCountBasedPlan } from "@/lib/types";
import { todayLabel } from "@/lib/dashboard-home";
import { useCompany } from "@/lib/useCompany";
import { useChrome } from "@/components/dashboard/ChromeContext";
import { AddEventModal } from "@/components/dashboard/AddEventModal";
import { NeedsAttention } from "@/components/dashboard/home/NeedsAttention";
import { ThisMonth } from "@/components/dashboard/home/ThisMonth";
import { RecentEvents } from "@/components/dashboard/home/RecentEvents";
import { useUpgradeModal } from "@/components/billing/UpgradeModalProvider";
import { WelcomeDialog } from "@/components/onboarding/WelcomeDialog";
import { FirstPurchaseNotice } from "@/components/billing/FirstPurchaseNotice";
import { ClaimFreeEventCard } from "@/components/billing/ClaimFreeEventCard";
import { TierOfferCard } from "@/components/billing/TierOfferCard";
import { ReferredOfferCard } from "@/components/billing/ReferredOfferCard";
import { useAwaitingFirstPayment, useShowcasedEventCoupon } from "@/components/billing/useFirstPurchase";
import { isFreeFirstEventOffer } from "@/lib/checkout-summary";
import { IconPlus, IconX, IconWarningCircle, IconGlobe } from "@/components/ui/icons";
import { Button } from "@/components/ui/Button";

/** Session flag: the free first event sheet already opened by itself this visit. */
const FREE_EVENT_AUTO_OPENED_KEY = "vyv.freeEventAutoOpened";

/**
 * Dashboard: what needs me today, and how is my studio doing. Three blocks (This
 * month, Needs attention, Recent events), each with its own request, skeleton and
 * error, so a slow or failed one never holds up the others. Managing every event
 * (filters, sort, search, pages, exports) is the Events page.
 */
export default function DashboardHomePage() {
  // Events meter / usage shared via ChromeContext: single fetch for the whole
  // dashboard (Sidebar meter + header pill read the same value).
  const { dlpUsage, dlpLoading } = useChrome();
  const { openUpgradeModal } = useUpgradeModal();
  const company = useCompany();
  const awaitingFirstPayment = useAwaitingFirstPayment();
  // Session-only (not localStorage): the nudge should come back next visit
  // until the studio actually links a Google listing.
  const [gmbNudgeDismissed, setGmbNudgeDismissed] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  // Opened from "Claim my free event": Add event as the celebration sheet.
  const [celebrate, setCelebrate] = useState(false);

  // While the first event is free (the exclusive 100% offer, FIRSTONUS, live
  // and not expired: the public list only returns live coupons), the sheet
  // opens by itself when the Studio lands here, so the free event is one step
  // away instead of behind the card's button. Once per browser session: a
  // Studio that closes it is not shown it again on every visit, and the card
  // stays on the page to reopen it.
  const { coupon: showcased } = useShowcasedEventCoupon(awaitingFirstPayment);
  const freeEventOffer = awaitingFirstPayment && isFreeFirstEventOffer(showcased);
  useEffect(() => {
    if (!freeEventOffer) return;
    if (new URLSearchParams(window.location.search).has("buy")) return;
    try {
      if (window.sessionStorage.getItem(FREE_EVENT_AUTO_OPENED_KEY)) return;
      window.sessionStorage.setItem(FREE_EVENT_AUTO_OPENED_KEY, "1");
    } catch {
      /* Storage blocked: open it anyway, this visit only. */
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot open, gated by the session flag, not a render loop
    setCelebrate(true);
    setModalOpen(true);
  }, [freeEventOffer]);

  // `?buy=events` (or `?buy=storage`): opened from a link that means "buy now",
  // e.g. an old /checkout?onboarding=1 link. Opens the purchase modal once and
  // takes the flag off the address, so a reload does not open it again.
  useEffect(() => {
    const buy = new URLSearchParams(window.location.search).get("buy");
    if (buy !== "events" && buy !== "storage") return;
    openUpgradeModal({ preset: buy === "storage" ? "storage" : "event" });
    window.history.replaceState(null, "", window.location.pathname);
  }, [openUpgradeModal]);

  // With no events left this still opens Add event: the studio fills it in and
  // pays for this one event from there ("Continue to pay").
  const openCreate = () => setModalOpen(true);

  // Event creation is only ever gated on count-based plans (Free/Event-based)
  // when the event allowance is used up. Storage plans (Monthly/Yearly) can
  // always create events; only uploads are gated (in the upload modal).
  const createBlocked = isCountBasedPlan(dlpUsage?.service_type) && dlpUsage?.remaining === 0;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-7">
      {company?.gmb_skipped === true && !company?.google_place_id && !gmbNudgeDismissed && (
        <div className="flex items-start gap-3 rounded-card border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)] px-4 py-3">
          <IconGlobe className="mt-0.5 h-4 w-4 shrink-0 text-[var(--color-brand-muted)]" />
          <div className="flex-1 text-sm">
            <p className="font-semibold text-[var(--color-brand-ink)]">Add your Google listing to collect reviews.</p>
            <p className="type-meta mt-0.5">
              Clients can leave a review straight from their gallery once it&apos;s linked.
            </p>
          </div>
          <a
            href="/dashboard/settings/google"
            className="brand-focus shrink-0 text-sm font-semibold text-[var(--color-brand-terracotta-deep)] underline-offset-2 hover:underline"
          >
            Add it now
          </a>
          <button
            type="button"
            onClick={() => setGmbNudgeDismissed(true)}
            aria-label="Dismiss"
            className="brand-focus flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-border)] hover:text-[var(--color-brand-ink)]"
          >
            <IconX size={13} />
          </button>
        </div>
      )}

      {/* While the first event is free, the one thing on screen to do. */}
      <ClaimFreeEventCard
        onClaim={() => {
          setCelebrate(true);
          setModalOpen(true);
        }}
      />

      {/* The tiered bulk offer ("Buy 5 get 2 free"), for whoever the API says may
          see it. Out of the way while the free first event is the offer on screen. */}
      <TierOfferCard hidden={freeEventOffer} onCreateEvent={openCreate} />

      {/* A referred studio is never offered the free event (its referrer would
          not be rewarded for a ₹0 purchase): its own invitation takes the
          card's place, and opens Add event where its referral offer is applied. */}
      <ReferredOfferCard onStart={openCreate} />

      {/* Before the first payment the studio has not run out of anything: it is
          told about its first purchase instead of a used-up limit. */}
      <FirstPurchaseNotice yieldToReferralCard yieldToTierCard />

      {/* Limit exhausted disclaimer (count-based plans only) */}
      {!dlpLoading && createBlocked && !awaitingFirstPayment && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-field border border-[var(--color-brand-danger)]/30 bg-[var(--color-brand-danger-soft)] px-4 py-3 text-sm text-[var(--color-brand-danger)]"
        >
          <IconWarningCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">
            You&apos;ve reached the maximum number of events for your current plan.
          </span>
          <button
            type="button"
            onClick={() => openUpgradeModal({ preset: "event" })}
            className="brand-focus shrink-0 rounded-field border border-current px-3 py-1 text-xs font-semibold"
          >
            Buy more events
          </button>
        </div>
      )}

      {/* The page name with today's date, and its one action. The plan's event
          or storage allowance is on the sidebar card (and in the banner above
          when it has run out), so it is not repeated here. */}
      <section className="dash-rise flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="type-page-title">Dashboard</h1>
          {/* The server and the browser can disagree on the day around midnight. */}
          <p className="type-body mt-1" suppressHydrationWarning>
            {todayLabel()}
          </p>
        </div>
        <Button type="button" onClick={openCreate} className="shrink-0">
          <IconPlus />
          Add event
        </Button>
      </section>

      <ThisMonth />
      <NeedsAttention />
      <RecentEvents />

      <AddEventModal
        open={modalOpen}
        celebrate={celebrate}
        onClose={() => {
          setModalOpen(false);
          setCelebrate(false);
        }}
      />
      <WelcomeDialog onCreateEvent={openCreate} />
    </div>
  );
}
