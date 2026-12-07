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

/** Whether the studio is told it is a customer or referred, which turns the website's offers off for good. */
export function shouldSetNoOffersFlag(audience: OfferAudience | null | undefined): boolean {
  return audience === "customer" || audience === "referred";
}

/* ── Login page ────────────────────────────────────────────────────────── */

export type LoginOfferMode = "offers" | "referral" | "brand";

/**
 * What the login page's left panel shows, decided before any slide renders:
 * a kept referral wins (one referral slide), then the offers-off flag (the
 * plain brand slide), else the showcased offers.
 */
export function loginOfferMode({ hasStoredReferral, noOffersFlag }: { hasStoredReferral: boolean; noOffersFlag: boolean }): LoginOfferMode {
  if (hasStoredReferral) return "referral";
  if (noOffersFlag) return "brand";
  return "offers";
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
