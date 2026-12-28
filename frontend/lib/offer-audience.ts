// lib/offer-audience.ts — which offers a studio may be shown, and the words for
// the referred studio's own offer. PURE: the audience comes from the API
// (company.offer_audience, decided on the server by offerAudienceFor) and the
// reward sentence from GET /referrals/me or /referrals/resolve, which build it
// from the referral program's coupon. This file only chooses and words.
//
// The rules (docs/OFFERS.md in the backend):
//  - new: the only studio shown the free first event.
//  - referred: shown its referral offer, never the free first event (a free
//    first purchase is ₹0 and its referrer would never be rewarded).
//  - customer: shown no offers at all.
// A missing audience (an older API) changes nothing from before.
//
// The referral offer is never a coupon to the studio: no code, and the word
// "coupon" is not used. No dashes in user-facing copy.

export type OfferAudience = "new" | "referred" | "customer";

export function offerAudienceOf(company: { offer_audience?: unknown } | null | undefined): OfferAudience | null {
  const value = company?.offer_audience;
  return value === "new" || value === "referred" || value === "customer" ? value : null;
}

/**
 * Whether the free first event may be shown. A studio whose audience is not
 * known (an older API, or the company not loaded yet) keeps today's behaviour,
 * so the dashboard can ship before or after the backend.
 */
export function allowsFreeFirstEvent(audience: OfferAudience | null | undefined): boolean {
  return audience == null || audience === "new";
}

/**
 * Whether the studio has yet to make its first payment, from the cached company
 * and the usage meter (null until it loads). An old Free plan studio that has
 * used its free events counts too: the API calls it "new" (or "referred") from
 * the moment they are used up.
 */
export function isAwaitingFirstPayment({
  planRequired,
  audience,
  usage,
}: {
  planRequired: boolean;
  audience: OfferAudience | null;
  usage: { service_type: string | null; remaining: number | null } | null | undefined;
}): boolean {
  // A studio that has paid before (a plan that lapsed) is not on its first purchase.
  if (audience === "customer") return false;
  const nothingLeft = usage?.service_type === "Free" && usage.remaining === 0;
  if (!planRequired) return nothingLeft && audience != null;
  return !usage || nothingLeft;
}

/** Whether the studio is told it is a customer or referred, which turns the website's offers off for good. */
export function shouldSetNoOffersFlag(audience: OfferAudience | null | undefined): boolean {
  return audience === "customer" || audience === "referred";
}

/* ── Login page ────────────────────────────────────────────────────────── */

export type LoginOfferMode = "offers" | "referral" | "brand";

/**
 * What the login page's left panel shows, decided before any slide renders:
 * a kept referral wins (one referral slide). Then, when this browser knows
 * which offers its studio may see (the offer codes cookie), the showcased
 * offers narrowed by loginVisibleCoupons (the brand slide stands in when none
 * is left). Only a browser without that cookie falls back to the offers-off
 * flag (brand) or every showcased offer.
 */
export function loginOfferMode({
  hasStoredReferral,
  noOffersFlag,
  offerCodes = null,
}: {
  hasStoredReferral: boolean;
  noOffersFlag: boolean;
  offerCodes?: readonly string[] | null;
}): LoginOfferMode {
  if (hasStoredReferral) return "referral";
  if (offerCodes != null) return "offers";
  if (noOffersFlag) return "brand";
  return "offers";
}

/* ── Which offers this studio may be shown ─────────────────────────────── */

/**
 * company.offer_codes: the codes of the showcased offers the API says this
 * studio may be shown, or null from an older API (callers then keep their
 * older rule).
 */
export function offerCodesOf(company: { offer_codes?: unknown } | null | undefined): string[] | null {
  const codes = company?.offer_codes;
  if (!Array.isArray(codes)) return null;
  return codes.filter((c): c is string => typeof c === "string").map((c) => c.trim().toUpperCase());
}

/**
 * The login page's slides from the showcased coupons. The offer codes cookie
 * narrows only the event offers (the bulk offer, the free first event): they
 * are kept from a storage plan studio, one that already redeemed them, and,
 * for the free event, any studio that is not new. Every other showcased slide
 * (a storage plan discount such as STORAGE5) is shown as it always was.
 * A null `codes` (no cookie) narrows nothing. A visitor who came by a referral
 * link (`referred`) is never shown the free first event.
 */
export function loginVisibleCoupons<T extends { code: string; audience?: string | null; exclusive?: boolean }>(
  coupons: readonly T[],
  codes: readonly string[] | null,
  { noOffersFlag = false, referred = false }: { noOffersFlag?: boolean; referred?: boolean } = {},
): T[] {
  const allowed = codes == null ? null : new Set(codes.map((c) => c.toUpperCase()));
  const visible = coupons.filter((c) => {
    // The cookie was written on this browser's last visit, maybe before the free
    // event was switched on: a studio never marked as a customer or referred may
    // still have it to claim. The dashboard asks the API again once signed in.
    if (c.exclusive === true) return !referred && (!allowed || allowed.has(c.code.toUpperCase()) || !noOffersFlag);
    return c.audience === "event" && allowed ? allowed.has(c.code.toUpperCase()) : true;
  });
  // The free first event stands alone among the event offers: a new studio is
  // not asked to weigh it against buying five.
  return visible.some((c) => c.exclusive === true) ? visible.filter((c) => c.exclusive === true || c.audience !== "event") : visible;
}

/** The coupons whose code is in `codes`, in the list's own order. A null `codes` filters nothing. */
export function onlyOfferCodes<T extends { code: string }>(coupons: readonly T[], codes: readonly string[] | null): T[] {
  if (codes == null) return [...coupons];
  const allowed = new Set(codes.map((c) => c.toUpperCase()));
  return coupons.filter((c) => allowed.has(c.code.toUpperCase()));
}

/* ── The tiered offer ("Buy 5 get 2 free") ─────────────────────────────── */

export type OfferTier = { buy: number; free: number };

type TierSource = { reward_type?: string | null; bonus_tiers?: readonly { min_quantity: number; bonus_events: number }[] | null };

/** Whether a coupon is a tiered bulk offer: free events by quantity bought. */
export function isTierOffer(coupon: TierSource | null | undefined): boolean {
  return coupon?.reward_type === "bonus_events" && offerTiers(coupon).length > 0;
}

/**
 * Its tiers, smallest first, at most `max` of them (the login graphic and the
 * dashboard card show three). Every figure is the coupon's own.
 */
export function offerTiers(coupon: TierSource | null | undefined, max = Infinity): OfferTier[] {
  const tiers = (coupon?.bonus_tiers ?? [])
    .filter((t) => Number.isFinite(t?.min_quantity) && Number.isFinite(t?.bonus_events) && t.min_quantity > 0 && t.bonus_events > 0)
    .map((t) => ({ buy: t.min_quantity, free: t.bonus_events }))
    .sort((a, b) => a.buy - b.buy);
  return tiers.slice(0, max);
}

/** "Buy 5 get 2 free" / "Buy 1 get 1 free". */
export function tierLabel(tier: OfferTier): string {
  return `Buy ${tier.buy} get ${tier.free} free`;
}

/** How many tiers there are beyond the first `shown`, for "and more" under the graphic. */
export function moreTiersLine(coupon: TierSource | null | undefined, shown: number): string | null {
  const all = offerTiers(coupon);
  if (all.length <= shown) return null;
  const top = all[all.length - 1];
  return `Up to ${top.free} free events when you buy ${top.buy}`;
}

/* ── Words for the referred studio ─────────────────────────────────────── */

const APPLIED_AT_CHECKOUT = "Your referral offer is applied at checkout.";

/** "<Referrer> invited you to Vyavasth". With no name, "You were invited to Vyavasth". */
export function referralInvitedTitle(studioName: string | null | undefined): string {
  const name = studioName?.trim();
  return name ? `${name} invited you to Vyavasth` : "You were invited to Vyavasth";
}

/**
 * The line under the invitation: the reward sentence, then where it is applied.
 * Null when the program promises nothing (no referee coupon, program off), so
 * nothing is promised.
 */
export function referralRewardLine(rewardSentence: string | null | undefined): string | null {
  const sentence = rewardSentence?.trim().replace(/[.!]+$/, "");
  return sentence ? `${sentence}. ${APPLIED_AT_CHECKOUT}` : null;
}

export type ReferredCardCopy = { title: string; body: string | null; cta: string };

/** The dashboard card that takes the free event card's place for a referred studio. */
export function referredCardCopy({ studioName, rewardSentence }: { studioName: string | null | undefined; rewardSentence: string | null | undefined }): ReferredCardCopy {
  const name = studioName?.trim();
  const reward = referralRewardLine(rewardSentence);
  return {
    title: name ? `${name} invited you.` : "You were invited to Vyavasth.",
    body: reward,
    cta: "Create my first event",
  };
}

/** The first-visit welcome that replaces the usual one for a referred studio. */
export function referralWelcomeCopy({ studioName, rewardSentence }: { studioName: string | null | undefined; rewardSentence: string | null | undefined }) {
  return {
    title: referralInvitedTitle(studioName),
    body: referralRewardLine(rewardSentence),
    cta: "Create my first event",
  };
}

/** How the applied referral offer is named at checkout, never as a code. */
export function referralOfferLabel(studioName: string | null | undefined): string {
  const name = studioName?.trim();
  return name ? `Referral offer from ${name}` : "Referral offer";
}

/** Whether `code` is the referred studio's own offer (the referee coupon the API named), so it is shown by label, not by code. */
export function isRefereeOfferCode(code: string | null | undefined, refereeCode: string | null | undefined): boolean {
  if (!code || !refereeCode) return false;
  return code.trim().toUpperCase() === refereeCode.trim().toUpperCase();
}

/**
 * The line on the purchase-success screen, only for a studio that was referred
 * and unpaid when it started paying, and only once its referrer was actually
 * rewarded or has the reward saved (`thanked`). Never on a ₹0 purchase: that
 * leaves the referral un-rewarded, so `thanked` is false.
 */
export function referralThanksLine({ wasReferred, thanked, studioName }: { wasReferred: boolean; thanked: boolean | null | undefined; studioName: string | null | undefined }): string | null {
  if (!wasReferred || thanked !== true) return null;
  const name = studioName?.trim();
  return `Your referral offer was applied. ${name || "Your referrer"} has been thanked for inviting you.`;
}

/* ── One event's price, beside the bulk offer ──────────────────────────── */

type PricedPlan = { service_type?: string | null; event_unit_price?: number | null; gst_inclusive?: boolean | null };

/**
 * "1 event: ₹399 + GST" (or "1 event: ₹471" on a GST-inclusive plan), from the
 * pay per event plan the plans API sent, worded as the pricing pages word it.
 * Null when there is no such plan or price: the line is then left out, never
 * filled with a figure of our own.
 */
export function oneEventPriceLine(plans: readonly PricedPlan[] | null | undefined): string | null {
  const plan = (plans ?? []).find((p) => p.service_type === "Event-based" && typeof p.event_unit_price === "number" && p.event_unit_price > 0);
  if (!plan || typeof plan.event_unit_price !== "number") return null;
  const price = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(plan.event_unit_price);
  return `1 event: ${plan.gst_inclusive === false ? `${price} + GST` : price}`;
}
