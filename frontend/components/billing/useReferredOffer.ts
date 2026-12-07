"use client";

import { useEffect, useState } from "react";
import { getMyReferrals } from "@/lib/api";
import type { MyReferrals } from "@/lib/referral";
import { isRefereeOfferCode, referralOfferLabel } from "@/lib/offer-audience";

export type ReferredOffer =
  /** Not asked yet, or still asking: nothing about the referral is shown, so no wording changes in front of the studio. */
  | { state: "loading" }
  /** The call failed, or the studio has no referral on record: callers fall back to their plain wording. */
  | { state: "none" }
  | {
      state: "ready";
      studioName: string | null;
      /** What the studio is promised, or null when the program promises nothing. */
      rewardSentence: string | null;
      /** The offer checkout applies by itself. Used to name it, never to show it. */
      refereeCode: string | null;
    };

/** One /referrals/me answer shared by the cards that ask within a few seconds of each other. */
let shared: { at: number; promise: Promise<MyReferrals> } | null = null;
const SHARE_MS = 5000;

function myReferralsShared(): Promise<MyReferrals> {
  const now = Date.now();
  if (!shared || now - shared.at > SHARE_MS) {
    const promise = getMyReferrals();
    shared = { at: now, promise };
    // A failure is not kept for the next caller.
    promise.catch(() => {
      if (shared?.promise === promise) shared = null;
    });
  }
  return shared.promise;
}

/**
 * The referred studio's own offer, from GET /referrals/me (the reward sentence
 * is built by the API from the referral program's coupon). Asked only while
 * `enabled`, which callers set from offer_audience === "referred", so the
 * decision of WHICH card shows never waits on this: only its words do.
 */
export function useReferredOffer(enabled: boolean): ReferredOffer {
  const [offer, setOffer] = useState<ReferredOffer>({ state: "loading" });

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    myReferralsShared()
      .then((me) => {
        if (cancelled) return;
        if (!me.referred_by) {
          setOffer({ state: "none" });
          return;
        }
        setOffer({
          state: "ready",
          studioName: me.referred_by.studio_name ?? null,
          rewardSentence: me.referred_by.reward_sentence ?? null,
          refereeCode: me.referee_coupon_code ?? null,
        });
      })
      .catch(() => {
        if (!cancelled) setOffer({ state: "none" });
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return offer;
}

/**
 * What to call the applied offer `code` at checkout: "Referral offer from
 * <Referrer>" when it is the referred studio's own offer, or null for any other
 * code (which is shown as usual). `enabled` is offer_audience === "referred".
 */
export function useReferralOfferLabel(code: string | null | undefined, enabled: boolean): string | null {
  const offer = useReferredOffer(enabled);
  if (offer.state !== "ready") return null;
  return isRefereeOfferCode(code, offer.refereeCode) ? referralOfferLabel(offer.studioName) : null;
}
