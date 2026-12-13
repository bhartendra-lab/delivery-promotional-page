"use client";

import { useEffect, useState } from "react";
import { getBillingPlans } from "@/lib/billing";
import { oneEventPriceLine } from "@/lib/offer-audience";

/** One request per page load, shared by every banner that asks. Public, no sign-in needed. */
let pending: Promise<string | null> | null = null;
function loadLine(): Promise<string | null> {
  if (!pending) {
    pending = getBillingPlans()
      .then((res) => oneEventPriceLine(res.plans))
      .catch(() => {
        pending = null;
        return null;
      });
  }
  return pending;
}

/**
 * "1 event: ₹399 + GST", from GET /billing/plans, for the bulk offer's banners
 * (the dashboard card, the login slide and its phone strip). Null until it is
 * known, or when the API gives no price: the line is then not shown.
 */
export function useOneEventPrice(enabled = true): string | null {
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void loadLine().then((value) => {
      if (!cancelled) setLine(value);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return enabled ? line : null;
}
