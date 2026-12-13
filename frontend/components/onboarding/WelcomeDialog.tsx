"use client";

import { useEffect, useRef, useState } from "react";
import { useCompany } from "@/lib/useCompany";
import { needsPlan, setCompany } from "@/lib/auth";
import { markWelcomeDialogSeen } from "@/lib/api";
import { useSubscription } from "@/components/billing/SubscriptionProvider";
import { useUpgradeModal } from "@/components/billing/UpgradeModalProvider";
import { useOfferAudience, useShowcasedEventCoupon } from "@/components/billing/useFirstPurchase";
import { useReferredOffer } from "@/components/billing/useReferredOffer";
import { referralWelcomeCopy, isTierOffer, offerTiers, tierLabel } from "@/lib/offer-audience";
import { CopyCouponCode } from "@/components/billing/FirstPurchaseNotice";
import { isStorageSnapshot } from "@/lib/billing-types";
import { isFreeFirstEventOffer } from "@/lib/checkout-summary";
import type { SubscriptionSnapshot } from "@/lib/billing-types";
import { formatOfferDate, formatStorage } from "@/lib/plans";
import { Modal } from "@/components/ui/Modal";
import { IconGift, IconSparkle } from "@/components/ui/icons";
import { Button } from "@/components/ui/Button";

/**
 * What the studio has to work with, from its plan: "3 free events", "5 events"
 * or "150 GB of storage". Null when the plan can't be read (a member without
 * billing access gets no snapshot), in which case the dialog simply doesn't
 * quote a figure.
 */
function readyToUse(snapshot: SubscriptionSnapshot | null): string | null {
  if (!snapshot) return null;
  if (isStorageSnapshot(snapshot)) {
    return snapshot.storage.limit != null ? `${formatStorage(snapshot.storage.limit)} of storage` : null;
  }
  const remaining = snapshot.remaining;
  if (typeof remaining !== "number" || remaining <= 0) return null;
  const free = snapshot.service?.service_type === "Free" ? "free " : "";
  return `${remaining} ${free}event${remaining === 1 ? "" : "s"}`;
}

/**
 * One-time dialog a studio sees on the dashboard right after onboarding,
 * mounted on the dashboard home (not the layout) so it never fires while
 * deep-linked into an event page.
 *
 * Two versions, decided by whether the studio can create an event yet:
 *  - It can (the Free plan gave it events at signup, or it has already paid):
 *    a "you're all set" note quoting what it has.
 *  - It cannot (no free events, nothing paid): an invitation to buy, with the
 *    coupon Vyavasth showcases for event purchases when there is one (its
 *    headline and code, from the API). "Not now" leaves the studio on the
 *    dashboard, where FirstPurchaseNotice keeps the coupon in view.
 *
 * While the first event is free (the exclusive offer at 100% off, FIRSTONUS),
 * a studio that cannot create an event yet skips the invitation: the
 * dashboard's "Claim my free event" card takes its place. When the offer
 * ends, the invitation is back.
 *
 * A referred studio gets a third version in place of those two (never on top
 * of them): who invited it, what it gets, and one button into Add event, where
 * its referral offer is already applied. Once, by the same welcome_dialog_seen_at.
 * It never sees the free event wording or a code.
 */
export function WelcomeDialog({ onCreateEvent }: { onCreateEvent?: () => void } = {}) {
  const company = useCompany();
  const { openUpgradeModal } = useUpgradeModal();
  const { snapshot } = useSubscription();
  const seenRef = useRef(false);
  const [dismissed, setDismissed] = useState(false);

  const due =
    !!company &&
    company.onboarding_required === true &&
    company.onboarding_completed_at != null &&
    company.welcome_dialog_seen_at == null &&
    !dismissed;
  const unpaid = !!company && needsPlan(company);
  const audience = useOfferAudience();
  const referredWelcome = audience === "referred" && unpaid;
  const referredOffer = useReferredOffer(due && referredWelcome);
  const { coupon, ready: couponReady } = useShowcasedEventCoupon(due && unpaid);
  // The buy version waits for the coupon to be known, and the referral one for
  // the invitation, so the wording never changes in front of the studio.
  const open = due && (!unpaid || couponReady) && (!referredWelcome || referredOffer.state !== "loading");

  async function markSeen() {
    // A ref guard (not just component state) so Escape, the X, and a button
    // click racing each other only ever fire one POST.
    if (seenRef.current) return;
    seenRef.current = true;
    try {
      const res = await markWelcomeDialogSeen();
      setCompany(res.company);
    } catch {
      // Network failure — don't nag again this session; optimistically write
      // the flag locally. If it never actually saved server-side, the next
      // dashboard mount will see welcome_dialog_seen_at still null there and
      // this component will simply not render (dismissed/company mismatch
      // aside) until a future successful call catches it up.
      if (company) setCompany({ ...company, welcome_dialog_seen_at: Date.now() });
    }
  }

  function handleClose() {
    setDismissed(true);
    void markSeen();
  }

  /** The same purchase modal every later purchase uses, opened over the dashboard. */
  // First visit, first event free: the dashboard's "Claim my free event"
  // card is the welcome (ClaimFreeEventCard), so this dialog only marks
  // itself seen and shows nothing.
  const freeFirstEvent = unpaid && isFreeFirstEventOffer(coupon);
  useEffect(() => {
    if (open && freeFirstEvent) void markSeen();
    // markSeen is guarded by a ref; it is stable enough here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, freeFirstEvent]);

  function choosePlan() {
    handleClose();
    // With the tiered offer on screen, the purchase starts at its first tier with it applied.
    const firstTier = isTierOffer(coupon) ? offerTiers(coupon, 1)[0] : null;
    openUpgradeModal(firstTier && coupon ? { preset: "event", quantity: firstTier.buy, coupon: coupon.code } : { preset: "event" });
  }

  /** The referred studio's one button: Add event, in pay mode, with its referral offer applied. */
  function createEvent() {
    handleClose();
    if (onCreateEvent) onCreateEvent();
    else openUpgradeModal({ preset: "event" });
  }

  if (!open || freeFirstEvent) return null;

  if (referredWelcome && referredOffer.state === "ready") {
    const copy = referralWelcomeCopy({ studioName: referredOffer.studioName, rewardSentence: referredOffer.rewardSentence });
    return (
      <Modal open={open} onClose={handleClose} title={copy.title} size="sm" dismissOnBackdrop={false}>
        <div className="flex flex-col items-center gap-4 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta)]">
            <IconGift size={26} />
          </span>
          <p className="text-sm text-[var(--color-brand-muted)]">Your studio is verified. Welcome to Vyavasth.</p>
          {copy.body && (
            <p className="w-full rounded-field bg-[var(--color-brand-terracotta-soft)] px-4 py-3 text-sm font-medium text-[var(--color-brand-ink)]">{copy.body}</p>
          )}
          <Button size="touch" type="button" onClick={createEvent} className="mt-2 w-full">
            {copy.cta}
          </Button>
        </div>
      </Modal>
    );
  }

  if (unpaid) {
    return (
      <Modal open={open} onClose={handleClose} title="Your studio is ready" size="sm" dismissOnBackdrop={false}>
        <div className="flex flex-col items-center gap-4 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta)]">
            <IconSparkle size={26} />
          </span>
          <p className="text-sm text-[var(--color-brand-muted)]">
            Your studio is verified. Buy your first event to create a gallery, share the QR, and watch the
            deliveries land.
          </p>
          {coupon && (
            <div className="flex w-full flex-col items-center gap-2 rounded-field bg-[var(--color-brand-terracotta-soft)] px-4 py-3">
              <p className="text-base font-bold text-[var(--color-brand-ink)]">{coupon.headline}</p>
              {isTierOffer(coupon) ? (
                // The tiered offer, a size bigger at each step, as on the login page.
                <ul className="flex flex-col items-center gap-0.5 font-extrabold tracking-[-0.02em] text-[var(--color-brand-terracotta-deep)]">
                  {offerTiers(coupon, 3).map((tier, i) => (
                    <li key={tier.buy} className={["text-sm", "text-base", "text-xl"][i]}>
                      {tierLabel(tier)}
                    </li>
                  ))}
                </ul>
              ) : (
                coupon.subline && <p className="text-xs text-[var(--color-brand-muted)]">{coupon.subline}</p>
              )}
              <CopyCouponCode code={coupon.code} />
              {coupon.valid_until != null && (
                <p className="text-xs text-[var(--color-brand-muted)]">Valid till {formatOfferDate(coupon.valid_until)}</p>
              )}
            </div>
          )}
          <div className="mt-2 flex w-full flex-col gap-2">
            <Button size="touch"
              type="button"
              onClick={choosePlan}
              className="w-full"
            >
              {/* With the tiered offer on screen the button opens at its first tier, so it says what that gets. */}
              {isTierOffer(coupon) && offerTiers(coupon, 1)[0]
                ? `Buy ${offerTiers(coupon, 1)[0].buy} event${offerTiers(coupon, 1)[0].buy === 1 ? "" : "s"}, get ${offerTiers(coupon, 1)[0].free} free`
                : "Buy events"}
            </Button>
            <button
              type="button"
              onClick={handleClose}
              className="brand-focus inline-flex h-11 w-full items-center justify-center rounded-field border border-[var(--color-brand-border)] text-[14px] font-semibold text-[var(--color-brand-ink)] transition-colors hover:bg-[var(--color-brand-hover)]"
            >
              Not now
            </button>
          </div>
          <p className="text-xs text-[var(--color-brand-muted)]">
            You can look around and finish your profile first. Events can be created after your first purchase.
          </p>
        </div>
      </Modal>
    );
  }

  const ready = readyToUse(snapshot);
  const onFreePlan = snapshot?.service?.service_type === "Free";

  return (
    <Modal open={open} onClose={handleClose} title="You're all set" size="sm" dismissOnBackdrop={false}>
      <div className="flex flex-col items-center gap-4 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta)]">
          <IconSparkle size={26} />
        </span>
        <p className="text-sm text-[var(--color-brand-muted)]">
          {onFreePlan ? "Your studio is verified." : "Your studio is verified and your plan is active."}{" "}
          {ready && (
            <>
              You have <strong className="font-semibold text-[var(--color-brand-ink)]">{ready}</strong> ready to
              use.{" "}
            </>
          )}
          Create a gallery, share the QR, and watch the deliveries land.
        </p>
        <Button size="touch"
          type="button"
          onClick={handleClose}
          className="mt-2 w-full"
        >
          Create your first event
        </Button>
      </div>
    </Modal>
  );
}
