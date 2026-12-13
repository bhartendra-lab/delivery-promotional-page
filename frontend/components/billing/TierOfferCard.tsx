"use client";

import { useEffect, useState } from "react";
import { IconArrowRight, IconGift, IconX } from "@/components/ui/icons";
import { formatOfferDate } from "@/lib/plans";
import { moreTiersLine, offerTiers } from "@/lib/offer-audience";
import { CopyCouponCode } from "./FirstPurchaseNotice";
import { TierLadder } from "./TierLadder";
import { useUpgradeModal } from "./UpgradeModalProvider";
import { useAwaitingFirstPayment, useTierOffer } from "./useFirstPurchase";
import { useOneEventPrice } from "./useOneEventPrice";

/** Session flag: the card was closed this visit. It comes back on the next one. */
const TIER_CARD_CLOSED_KEY = "vyv.tierOfferClosed";

/**
 * The tiered bulk offer on the dashboard ("Buy 5 get 2 free", "Buy 10 get 3
 * free", "Buy 15 get 4 free", growing). Shown to a studio only while the API
 * lists the coupon in company.offer_codes: new studios and, while the coupon
 * is switched on for customers, Free and pay per event ones. Never to a storage
 * plan studio or one that has already redeemed it (showcaseVisibleTo in the
 * backend). Switching the coupon's showcase off in the database removes it.
 *
 * "Buy N events" opens the purchase at the first tier's quantity with the code
 * applied, so the free events show in the total straight away.
 */
export function TierOfferCard({ hidden = false, onCreateEvent }: { hidden?: boolean; onCreateEvent?: () => void }) {
  const { coupon } = useTierOffer(!hidden);
  // Before the first payment this card is also the dashboard's "buy an event
  // first" notice (FirstPurchaseNotice yields to it), so it says so and cannot be closed.
  const awaitingFirstPayment = useAwaitingFirstPayment();
  // What one event costs, so the free events have a price to be measured against.
  const oneEvent = useOneEventPrice(!hidden && coupon != null);
  const { openUpgradeModal } = useUpgradeModal();
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage is only readable after mount
      if (window.sessionStorage.getItem(TIER_CARD_CLOSED_KEY) === "1") setClosed(true);
    } catch {
      /* Storage blocked: the card shows. */
    }
  }, []);

  if (hidden || (closed && !awaitingFirstPayment) || !coupon) return null;
  const tiers = offerTiers(coupon, 3);
  if (!tiers.length) return null;
  const more = moreTiersLine(coupon, tiers.length);
  const first = tiers[0];

  function close() {
    setClosed(true);
    try {
      window.sessionStorage.setItem(TIER_CARD_CLOSED_KEY, "1");
    } catch {
      /* not remembered; harmless */
    }
  }

  return (
    <section
      aria-label="Bulk event offer"
      className="dash-rise relative overflow-hidden rounded-card bg-[linear-gradient(125deg,#2b140d_0%,#5a2416_42%,#9b482e_78%,#c25a3a_100%)] px-5 py-6 text-white shadow-[0_18px_40px_-18px_rgba(43,20,13,0.7)] sm:px-8 sm:py-7"
    >
      <span aria-hidden className="pointer-events-none absolute -right-12 -top-20 h-64 w-64 rounded-full bg-[radial-gradient(closest-side,rgba(255,227,163,0.45),transparent)] exclusive-pulse" />
      <span aria-hidden className="exclusive-twinkle pointer-events-none absolute right-10 top-8 text-[var(--color-offer-gold)]">✦</span>
      <span aria-hidden className="exclusive-twinkle pointer-events-none absolute bottom-8 right-1/3 text-xs text-[var(--color-offer-gold)] [animation-delay:1.2s]">✦</span>

      {!awaitingFirstPayment && (
      <button
        type="button"
        onClick={close}
        aria-label="Close offer"
        className="brand-focus absolute right-1.5 top-1.5 flex h-10 w-10 items-center justify-center rounded-full text-white/60 transition-colors hover:bg-white/10 hover:text-white"
      >
        <IconX size={13} />
      </button>
      )}

      <div className="relative flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between sm:gap-8">
        <div className="min-w-0">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[linear-gradient(180deg,#ffe3a3,#f6c66a_55%,#d99a2b)] px-3 py-1 text-[11px] font-bold uppercase tracking-[0.1em] text-[var(--color-offer-ink)]">
            <IconGift size={12} />
            {coupon.headline || "Bulk offer"}
          </span>
          <div className="mt-4">
            <TierLadder tiers={tiers} size="card" />
          </div>
          {oneEvent && (
            <p className="mt-3 inline-flex rounded-full bg-white/12 px-3 py-1 text-[13px] font-semibold text-white ring-1 ring-white/20">{oneEvent}</p>
          )}
          {(more || coupon.subline) && (
            <p className="mt-3 max-w-md text-sm leading-relaxed text-white/75">{more ?? coupon.subline}</p>
          )}
          {awaitingFirstPayment && (
            <p className="mt-1.5 max-w-md text-sm font-semibold leading-relaxed text-white">Start with one event and pay for just that one.</p>
          )}
        </div>

        <div className="flex flex-col items-stretch gap-2.5 sm:shrink-0 sm:items-end">
          <div className="flex items-center gap-2 self-start sm:self-end">
            <CopyCouponCode code={coupon.code} />
            {coupon.valid_until != null && (
              <span className="text-xs text-white/60">till {formatOfferDate(coupon.valid_until)}</span>
            )}
          </div>
          {/* Before the first payment the one big step is one event (Add event,
              then "Continue to pay"): a bulk pack is offered, never pre-applied
              as the main way in. After it, the bulk offer is the main button. */}
          {awaitingFirstPayment && onCreateEvent ? (
            <>
              <button
                type="button"
                onClick={onCreateEvent}
                className="brand-focus inline-flex h-12 items-center justify-center gap-2 rounded-full bg-white px-6 text-[15px] font-bold text-[var(--color-offer-ink)] shadow-[0_10px_26px_rgba(246,198,106,0.35)] transition-transform hover:-translate-y-0.5"
              >
                Create your first event
                <IconArrowRight size={16} />
              </button>
              <button
                type="button"
                onClick={() => openUpgradeModal({ preset: "event", quantity: first.buy, coupon: coupon.code })}
                className="brand-focus inline-flex min-h-10 items-center justify-center self-center rounded-full px-3 text-sm font-semibold text-white/85 underline-offset-4 hover:text-white hover:underline sm:self-end"
              >
                or buy {first.buy} event{first.buy === 1 ? "" : "s"}, get {first.free} free
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => openUpgradeModal({ preset: "event", quantity: first.buy, coupon: coupon.code })}
              className="brand-focus inline-flex h-12 items-center justify-center gap-2 rounded-full bg-white px-6 text-[15px] font-bold text-[var(--color-offer-ink)] shadow-[0_10px_26px_rgba(246,198,106,0.35)] transition-transform hover:-translate-y-0.5"
            >
              Buy {first.buy} event{first.buy === 1 ? "" : "s"}, get {first.free} free
              <IconArrowRight size={16} />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
