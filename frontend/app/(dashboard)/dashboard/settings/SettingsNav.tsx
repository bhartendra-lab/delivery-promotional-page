"use client";

import { GTM_ID, OPEN_CONSENT_EVENT } from "@/lib/analytics";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useSettingsMaybe } from "./SettingsContext";
import {
  IconBuilding,
  IconShareNetwork,
  IconImages,
  IconCreditCard,
  IconCaretDown,
  IconGlobe,
  IconGift,
  IconStar,
  IconCheck,
  type IconProps,
} from "@/components/ui/icons";
import type { Company, ReminderStatus } from "@/lib/types";
import { useReminders } from "@/components/dashboard/RemindersProvider";

export type SettingsItem = {
  label: string;
  href: string;
  Icon: React.FC<IconProps>;
  /** A setup step: the nav ticks it once the studio has done it. */
  setup?: SetupStep;
};

/** The setup steps the nav tracks, each read from the server's reminder status. */
export type SetupStep = "watermark" | "google" | "social" | "identity";

/** Done or not, per step, from `GET /onboarding/reminder-status`. Null while
 *  it loads or if it failed: the nav then shows no ticks rather than wrong ones. */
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

export type SettingsGroup = {
  heading: string;
  items: SettingsItem[];
};

/**
 * Section map for the Settings area. Studio Identity merges what used to be
 * three separate routes (Studio Identity, Online Presence, Studio Logo) into
 * one tab, since they're all facets of the same "how the studio shows up"
 * concern. Your Account holds the plan and the referral program.
 * The owner's name is on Studio Identity, and deleting the account is at the
 * bottom of Plan & Billing.
 *
 * Custom Domain sits in Brand & Delivery with the rest of "how the studio shows
 * up", and is the one entry that isn't unconditional — see `settingsGroupsFor`.
 */
export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    // Most important first. Studio Identity keeps the /dashboard/settings URL
    // (existing links land on it), even though it is no longer first here.
    heading: "Studio setup",
    items: [
      { label: "Watermark Presets", href: "/dashboard/settings/watermarks", Icon: IconImages, setup: "watermark" },
      { label: "Google Reviews", href: "/dashboard/settings/google", Icon: IconStar, setup: "google" },
      { label: "Social Links", href: "/dashboard/settings/social-links", Icon: IconShareNetwork, setup: "social" },
      { label: "Studio Identity", href: "/dashboard/settings", Icon: IconBuilding, setup: "identity" },
    ],
  },
  {
    heading: "Your Account",
    items: [
      { label: "Plan & Billing", href: "/dashboard/settings/billing", Icon: IconCreditCard },
      { label: "Refer a Studio", href: "/dashboard/settings/referrals", Icon: IconGift },
    ],
  },
];

const CUSTOM_DOMAIN_ITEM: SettingsItem = {
  label: "Custom Domain",
  href: "/dashboard/settings/domain",
  Icon: IconGlobe,
};

/**
 * The nav for a given company. Custom Domain appears only while the backend's
 * CUSTOM_DOMAINS_ENABLED kill switch is on — with it off, every
 * /custom-domain/* route 404s, so a visible tab would be a link to a broken
 * page. The flag rides on the company payload rather than a second config
 * endpoint (see withCustomDomainMeta on the backend); an absent flag reads as
 * off, which is the safe default for an older cached company.
 *
 * Note this hides the ENTRY, not the ROUTE: someone who types the URL still
 * reaches the page, which loads, gets its 404 and says the feature isn't
 * available yet. That's the honest outcome, and it keeps the gate in one place
 * (the backend) rather than two.
 */
export function settingsGroupsFor(company: Company | null | undefined): SettingsGroup[] {
  if (!company?.custom_domains_enabled) return SETTINGS_GROUPS;
  return SETTINGS_GROUPS.map((group) =>
    group.heading === "Studio setup"
      ? { ...group, items: [...group.items, CUSTOM_DOMAIN_ITEM] }
      : group,
  );
}

/** The section label for a pathname, used to build the top-bar breadcrumb.
 *  Reads the full map including the conditional entry: the breadcrumb should
 *  name the page you are actually on, flag or no flag. */
export function sectionLabelFor(pathname: string): string | null {
  for (const group of settingsGroupsFor({ custom_domains_enabled: true } as Company)) {
    for (const item of group.items) {
      if (item.href === pathname) return item.label;
    }
  }
  return null;
}

/**
 * Guards switching between Settings sections while the active one has
 * unsaved edits. Shared by both the desktop list (`SettingsNav`) and the
 * mobile popover (`SettingsMobileNav`) so the confirm-before-leaving
 * behaviour can't drift between the two renderings of the same nav.
 *
 * The returned click handler expects a real `<a href>` (via next/link) —
 * open-in-new-tab, right-click, etc. keep working; it only intercepts a
 * plain click, which fires before Next's own navigation and can cleanly
 * cancel it. Deliberately does NOT try to guard navigation away from
 * Settings entirely (Sidebar/Topbar links to other dashboard areas, browser
 * back/forward) — there's no supported App Router API for that, and
 * reliably cancelling a popstate means fighting the router's own history
 * state. beforeunload (see SettingsChrome) covers tab close/reload instead.
 */
function useSettingsNavGuard() {
  const pathname = usePathname();
  const router = useRouter();
  const settings = useSettingsMaybe();
  const isDirty = settings?.isDirty ?? false;
  // Null while the company is still loading — `settingsGroupsFor` treats that
  // as "flag off", so the Custom Domain entry appears once the fetch lands
  // rather than flashing in and out.
  const groups = settingsGroupsFor(settings?.company);
  const { status } = useReminders();
  const done = setupDone(status);

  function handleNavClick(e: React.MouseEvent, href: string) {
    if (href === pathname || !isDirty) return;
    e.preventDefault();
    if (window.confirm("You have unsaved changes. Leave without saving?")) {
      router.push(href);
    }
  }

  return { pathname, handleNavClick, groups, done };
}

/**
 * Reopens the cookie notice, so a Studio can change its choice at any time.
 * Quiet text under the sections, since it is not a setting of the studio.
 * Nothing when analytics is not set up: there is no notice to open then.
 */
function CookieSettingsLink({ className = "", onOpen }: { className?: string; onOpen?: () => void }) {
  if (!GTM_ID) return null;
  return (
    <button
      type="button"
      onClick={() => {
        onOpen?.();
        window.dispatchEvent(new Event(OPEN_CONSENT_EVENT));
      }}
      className={`brand-focus rounded text-xs text-[var(--color-brand-muted)] underline-offset-2 hover:text-[var(--color-brand-ink)] hover:underline ${className}`}
    >
      Cookie settings
    </button>
  );
}

export function SettingsNav() {
  const { pathname, handleNavClick, groups, done } = useSettingsNavGuard();

  return (
    <nav className="space-y-9" aria-label="Settings sections">
      {groups.map((group) => (
        <div key={group.heading}>
          <p className="mb-2 flex items-baseline justify-between gap-2 px-3 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
            {group.heading}
            <SetupCount items={group.items} done={done} />
          </p>
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const active = pathname === item.href;
              const Icon = item.Icon;
              return (
                <li key={item.label}>
                  <Link
                    href={item.href}
                    onClick={(e) => handleNavClick(e, item.href)}
                    aria-current={active ? "page" : undefined}
                    className={`flex items-center gap-2.5 rounded-field px-3 py-2 text-sm font-medium transition-colors ${
                      active
                        ? "bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta-deep)]"
                        : "text-[var(--color-brand-ink)] hover:bg-[var(--color-brand-hover)]"
                    }`}
                  >
                    <Icon size={19} className={active ? "text-[var(--color-brand-terracotta)]" : "text-[var(--color-brand-muted)]"} />
                    <span className="flex-1">{item.label}</span>
                    <SetupMark step={item.setup} done={done} />
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      <CookieSettingsLink className="mx-3" />
    </nav>
  );
}

/**
 * Mobile counterpart to `SettingsNav` — the desktop list of 5 links stacked
 * above the page content costs too much vertical space on a phone (two
 * group headings plus five rows before any actual settings are visible).
 * Collapses to a single-line trigger showing the current section; tapping
 * it opens a popover with the same grouped items, closing on selection,
 * outside click, or Escape — the same interaction shape as `SortDropdown`
 * elsewhere in the app, so section-switching doesn't introduce a new
 * pattern for users to learn.
 *
 * Not sticky: the section trigger and the per-page `SaveBar` would both
 * want `sticky top-0` within the same mobile scroll column, and neither
 * has a stacking context that lets them coexist there without one
 * overlapping the other. Letting the trigger scroll away with the page is
 * the simpler, safer default — switching sections is already one scroll-up
 * away via the trigger, not something needed mid-scroll.
 */
export function SettingsMobileNav() {
  const { pathname, handleNavClick, groups, done } = useSettingsNavGuard();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointer(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const current = groups.flatMap((g) => g.items).find((item) => item.href === pathname);
  const CurrentIcon = current?.Icon;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((v) => !v)}
        className="brand-focus flex w-full items-center gap-2.5 rounded-field border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)] px-3.5 py-3"
      >
        {CurrentIcon && <CurrentIcon size={19} className="shrink-0 text-[var(--color-brand-terracotta)]" />}
        <span className="flex-1 truncate text-left text-sm font-semibold text-[var(--color-brand-ink)]">
          {current?.label ?? "Settings"}
        </span>
        <IconCaretDown
          size={14}
          className={`shrink-0 text-[var(--color-brand-muted)] transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <nav
          aria-label="Settings sections"
          className="dash-rise absolute inset-x-0 z-30 mt-1.5 overflow-hidden rounded-card border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)] p-2 shadow-menu"
        >
          {groups.map((group) => (
            <div key={group.heading} className="mb-1 last:mb-0">
              <p className="flex items-baseline justify-between gap-2 px-2.5 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
                {group.heading}
                <SetupCount items={group.items} done={done} />
              </p>
              <ul>
                {group.items.map((item) => {
                  const active = pathname === item.href;
                  const Icon = item.Icon;
                  return (
                    <li key={item.label}>
                      <Link
                        href={item.href}
                        onClick={(e) => {
                          setOpen(false);
                          handleNavClick(e, item.href);
                        }}
                        aria-current={active ? "page" : undefined}
                        className={`flex items-center gap-2.5 rounded-field px-2.5 py-2.5 text-sm font-medium transition-colors ${
                          active
                            ? "bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta-deep)]"
                            : "text-[var(--color-brand-ink)] hover:bg-[var(--color-brand-hover)]"
                        }`}
                      >
                        <Icon
                          size={19}
                          className={active ? "text-[var(--color-brand-terracotta)]" : "text-[var(--color-brand-muted)]"}
                        />
                        <span className="flex-1">{item.label}</span>
                        <SetupMark step={item.setup} done={done} />
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
          <CookieSettingsLink className="mx-2.5 my-2" onOpen={() => setOpen(false)} />
        </nav>
      )}
    </div>
  );
}

/** "3 of 4 done" beside a heading whose items are setup steps. */
function SetupCount({ items, done }: { items: SettingsItem[]; done: Record<SetupStep, boolean> | null }) {
  const steps = items.flatMap((i) => (i.setup ? [i.setup] : []));
  if (!done || steps.length === 0) return null;
  const n = steps.filter((st) => done[st]).length;
  return (
    <span className="normal-case tracking-normal tabular-nums">
      {n === steps.length ? "All done" : `${n} of ${steps.length} done`}
    </span>
  );
}

/** A setup step's state: a green tick when done, a small dot when not. */
function SetupMark({ step, done }: { step?: SetupStep; done: Record<SetupStep, boolean> | null }) {
  if (!step || !done) return null;
  return done[step] ? (
    <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--color-brand-success)]/15 text-[var(--color-brand-success)]">
      <IconCheck size={10} />
      <span className="sr-only">Done</span>
    </span>
  ) : (
    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-brand-terracotta)]" title="Not set up yet">
      <span className="sr-only">Not set up yet</span>
    </span>
  );
}
