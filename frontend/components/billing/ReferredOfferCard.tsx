"use client";

import { IconGift } from "@/components/ui/icons";
import { Button } from "@/components/ui/Button";
import { referredCardCopy } from "@/lib/offer-audience";
import { useAwaitingFirstPayment, useOfferAudience } from "./useFirstPurchase";
import { useReferredOffer } from "./useReferredOffer";

/**
 * What a referred studio sees on the dashboard where a new studio sees the
 * free event card: who invited it, what it gets (the sentence the API builds
 * from the referral program's coupon, nothing when there is none), and one
 * button that opens Add event in pay mode, where that offer is already applied.
 *
 * Shown only for offer_audience "referred" while it has not paid, and only once
 * the invitation has loaded, so its words never change in front of the studio.
 * Never shows a code, and never says coupon.
 */
export function ReferredOfferCard({ onStart }: { onStart: () => void }) {
  const audience = useOfferAudience();
  const awaiting = useAwaitingFirstPayment();
  const referred = audience === "referred" && awaiting;
  const offer = useReferredOffer(referred);
  if (!referred || offer.state !== "ready") return null;
  const copy = referredCardCopy({ studioName: offer.studioName, rewardSentence: offer.rewardSentence });

  return (
    <section
      aria-label="Your referral offer"
      className="dash-rise flex flex-col gap-4 rounded-card border border-[var(--color-brand-terracotta)]/20 bg-[var(--color-brand-terracotta-soft)] p-5 sm:flex-row sm:items-center sm:gap-5 sm:px-6 sm:py-5"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/70 text-[var(--color-brand-terracotta)] ring-1 ring-[var(--color-brand-terracotta)]/15">
        <IconGift size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-lg font-bold leading-snug text-[var(--color-brand-ink)]">{copy.title}</h2>
        {copy.body && <p className="mt-1 text-sm leading-relaxed text-[var(--color-brand-body)]">{copy.body}</p>}
      </div>
      <Button size="touch" onClick={onStart} className="w-full sm:w-auto sm:px-6">
        {copy.cta}
      </Button>
    </section>
  );
}
