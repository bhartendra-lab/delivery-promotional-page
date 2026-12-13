"use client";

import { useEffect, useState } from "react";
import { needsPlan } from "@/lib/auth";
import { allowsFreeFirstEvent, isTierOffer, offerAudienceOf, offerCodesOf, onlyOfferCodes, type OfferAudience } from "@/lib/offer-audience";
import { useCompany } from "@/lib/useCompany";
import { getPublicCoupons } from "@/lib/billing";
import type { PublicCoupon } from "@/lib/billing";
import { useChrome } from "@/components/dashboard/ChromeContext";

/**
 * True while the studio has not made its first payment: it can use the
 * dashboard but cannot create an event.
 *
 * The cached company decides, and the usage meter can overrule it. A payment
 * made in the upgrade modal re-reads the meter at once, while the cached
 * company only catches up on the next navigation; without the meter the
 * first-purchase notice would stay on screen over a plan that is already paid.
 */
export function useAwaitingFirstPayment(): boolean {
  const company = useCompany();
  const { dlpUsage } = useChrome();
  if (!company || !needsPlan(company)) return false;
  // A studio that has paid before (a plan that lapsed) is not on its first purchase.
  if (offerAudienceOf(company) === "customer") return false;
  if (dlpUsage && !(dlpUsage.service_type === "Free" && dlpUsage.limit === 0)) return false;
  return true;
}

/**
 * Which offers this studio may be shown (company.offer_audience, decided by the
 * API), or null when the API did not say (an older one), which keeps today's
 * behaviour everywhere.
 */
export function useOfferAudience(): OfferAudience | null {
  return offerAudienceOf(useCompany());
}

/**
 * The first coupon Vyavasth showcases for event purchases ("Your first event is
 * on us", with its code), for a studio that has not paid yet. `ready` is false
 * until the public list has answered, so a caller that must not change its
 * wording after it appears (the welcome dialog) can wait for it.
 *
 * Nothing is kept here: the coupon, its headline and its code come from
 * GET /billing/coupons/public, asked again each time a page that shows it
 * opens, so a change in the database is on screen at the next page. Whether
 * this studio may use it is checkout's to say ("Offers for you" there only
 * lists coupons it can use); callers show this only while it has not paid.
 */
export function useShowcasedEventCoupon(enabled = true): { coupon: PublicCoupon | null; ready: boolean } {
  const { coupons, ready } = useVisibleEventOffers(enabled);
  return { coupon: coupons[0] ?? null, ready };
}

/**
 * The showcased event offer that is a tiered bulk offer ("Buy 5 get 2 free"),
 * if this studio may be shown one: the dashboard's TierOfferCard. Unlike the
 * first-purchase prompts it is for paying pay per event studios too, when the
 * coupon is switched on for customers (the API decides, company.offer_codes).
 */
export function useTierOffer(enabled = true): { coupon: PublicCoupon | null; ready: boolean } {
  const { coupons, ready } = useVisibleEventOffers(enabled);
  return { coupon: coupons.find(isTierOffer) ?? null, ready };
}

/**
 * The showcased event offers this studio may be shown, in showcase order.
 * With company.offer_codes (the API's per studio answer) only those codes;
 * from an older API, the older rule: a new studio only.
 */
function useVisibleEventOffers(enabled: boolean): { coupons: PublicCoupon[]; ready: boolean } {
  const [all, setAll] = useState<PublicCoupon[]>([]);
  const [loaded, setLoaded] = useState(false);
  const company = useCompany();
  const codes = offerCodesOf(company);
  const audience = offerAudienceOf(company);
  // Nothing to show this studio: the public list is not even asked.
  const mayShow = codes != null ? codes.length > 0 : allowsFreeFirstEvent(audience);
  const codesKey = codes?.join(",") ?? null;

  useEffect(() => {
    if (!enabled || !mayShow) return;
    let cancelled = false;
    getPublicCoupons()
      .then((res) => {
        if (!cancelled) setAll((res.coupons ?? []).filter((c) => c.audience === "event" && c.headline));
      })
      .catch(() => {
        /* No coupon: the caller falls back to its plain wording. */
      })
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, mayShow]);

  if (!mayShow) return { coupons: [], ready: true };
  return { coupons: onlyOfferCodes(all, codesKey == null ? null : codesKey.split(",")), ready: loaded };
}
