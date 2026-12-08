import type { ReminderStatus } from "@/lib/types";

/** The setup steps a studio is nudged to finish, each read from the server's reminder status. */
export type SetupStep = "watermark" | "google" | "social" | "identity";

/** Done or not, per step, from `GET /onboarding/reminder-status`. Null while
 *  it loads or if it failed: the UI then shows no ticks rather than wrong ones. */
export function setupDone(status: ReminderStatus | null): Record<SetupStep, boolean> | null {
  if (!status) return null;
  const cp = status.branding.checkpoints;
  return {
    watermark: status.watermark.preset_count > 0,
    google: cp.google_business,
    social: cp.social_links,
    identity: cp.studio_logo && cp.business_email,
  };
}

/** The Finish setup checklist, in the order the studio should do it. Custom domain is not part of it. */
export const SETUP_CHECKLIST: { step: SetupStep; label: string; href: string }[] = [
  { step: "identity", label: "Studio identity", href: "/dashboard/settings" },
  { step: "watermark", label: "Watermark presets", href: "/dashboard/settings/watermarks" },
  { step: "google", label: "Google reviews", href: "/dashboard/settings/google" },
  { step: "social", label: "Social links", href: "/dashboard/settings/social-links" },
];

export type SetupProgress = {
  done: number;
  total: number;
  complete: boolean;
  items: { step: SetupStep; label: string; href: string; done: boolean }[];
};

/** Progress through the checklist, or null while the status is unknown (the card then stays hidden). */
export function setupProgress(status: ReminderStatus | null): SetupProgress | null {
  const d = setupDone(status);
  if (!d) return null;
  const items = SETUP_CHECKLIST.map((i) => ({ ...i, done: d[i.step] }));
  const done = items.filter((i) => i.done).length;
  return { done, total: items.length, complete: done === items.length, items };
}
