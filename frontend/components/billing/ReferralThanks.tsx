"use client";

import { useEffect, useState } from "react";
import { getMyReferrals } from "@/lib/api";
import { referralThanksLine } from "@/lib/offer-audience";
import { IconCheck } from "@/components/ui/icons";

const CHECK_EVERY_MS = 2500;
const MAX_CHECKS = 4;

/**
 * One success line for a referred studio's first payment: "Your referral offer
 * was applied. <Referrer> has been thanked for inviting you."
 *
 * `wasReferred` is whether the studio was referred and unpaid when this
 * purchase began (read when the checkout opened, before the dashboard learns
 * it is a customer). The line shows only once the API says the referrer was
 * rewarded or has the reward saved, which only a payment above ₹0 does, so it
 * never shows on a ₹0 purchase or on a later one. The reward lands a moment
 * after the payment, so it asks a few times, quietly, and says nothing if it
 * never lands.
 */
export function ReferralThanks({ wasReferred }: { wasReferred: boolean }) {
  const [line, setLine] = useState<string | null>(null);

  useEffect(() => {
    if (!wasReferred) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let checks = 0;
    const check = () => {
      checks += 1;
      getMyReferrals()
        .then((me) => {
          if (cancelled) return;
          const next = referralThanksLine({ wasReferred, thanked: me.referred_by?.thanked, studioName: me.referred_by?.studio_name });
          if (next) setLine(next);
          else if (checks < MAX_CHECKS) timer = setTimeout(check, CHECK_EVERY_MS);
        })
        .catch(() => {
          /* The line is a nicety: nothing to show if it cannot be read. */
        });
    };
    check();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [wasReferred]);

  if (!line) return null;
  return (
    <p
      role="status"
      className="flex max-w-sm items-start gap-2 rounded-field bg-[var(--color-brand-success-soft)] px-3 py-2 text-left text-sm font-medium text-[var(--color-brand-success)]"
    >
      <IconCheck size={14} className="mt-0.5 shrink-0" />
      <span>{line}</span>
    </p>
  );
}
