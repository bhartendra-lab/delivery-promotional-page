"use client";

import type { OfferTier } from "@/lib/offer-audience";
import { tierLabel } from "@/lib/offer-audience";

/**
 * The tiered offer as a staircase: "Buy 5 get 2 free", then "Buy 10 get 3
 * free" a size bigger, then "Buy 15 get 4 free" bigger again, each rising in
 * after the one before, the last in shimmering gold. Every figure comes from
 * the coupon's bonus_tiers (offerTiers); nothing here is a number of its own.
 *
 * `size` "hero" is the login page's slide, "card" the dashboard card, "strip"
 * the login page's phone strip.
 */
const SIZES: Record<"hero" | "card" | "strip", string[]> = {
  // Sized so the biggest step ("Buy 15 get 4 free") stays on one line in the
  // login panel (about 400px wide) and on a 360px phone card.
  hero: ["text-[20px] sm:text-[24px]", "text-[27px] sm:text-[32px]", "text-[34px] sm:text-[42px]"],
  card: ["text-[17px] sm:text-lg", "text-[21px] sm:text-[25px]", "text-[26px] sm:text-[34px]"],
  // The login page's phone strip: the same staircase, small enough to keep the sign-in form near the top.
  strip: ["text-[13px]", "text-[16px]", "text-[20px]"],
};

export function TierLadder({ tiers, size }: { tiers: OfferTier[]; size: "hero" | "card" | "strip" }) {
  const sizes = SIZES[size];
  return (
    <ol className={`flex flex-col ${size === "strip" ? "gap-0.5" : "gap-1 sm:gap-1.5"}`} aria-label={tiers.map(tierLabel).join(", ")}>
      {tiers.map((tier, i) => {
        const last = i === tiers.length - 1;
        return (
          <li
            key={`${tier.buy}-${tier.free}`}
            aria-hidden
            className={`tier-step flex items-baseline gap-x-2 whitespace-nowrap font-extrabold leading-[1.05] tracking-[-0.03em] ${sizes[Math.min(i, sizes.length - 1)]}`}
            style={{ "--tier-i": i } as React.CSSProperties}
          >
            <span className={last ? "text-white" : "text-white/85"}>Buy {tier.buy}</span>
            {/* The gold is a background clipped to the text, and a background
                ends with the line box: with this tight leading the "g" hangs
                below it and was cut off. Padding gives the descender room; the
                negative margin keeps the line spacing as it was. */}
            <span className={`tier-gold -mb-[0.2em] inline-block pb-[0.2em] ${last ? "tier-shine" : ""}`}>get {tier.free} free</span>
          </li>
        );
      })}
    </ol>
  );
}
