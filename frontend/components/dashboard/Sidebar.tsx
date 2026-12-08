"use client";

import { useCallback, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import type { DlpUsage } from "@/lib/types";
import { isCountBasedPlan, isStorageBasedPlan, getUsageSeverity } from "@/lib/types";
import { IconHome, IconCalendar, IconQrCode, IconSidebar, IconGift, IconCheck } from "@/components/ui/icons";
import { setupProgress } from "@/lib/setup-progress";
import { useReminders } from "./RemindersProvider";
import { useUpgradeModal } from "@/components/billing/UpgradeModalProvider";
import { useChrome } from "./ChromeContext";
import { AccountMenu } from "./AccountMenu";
import { Spinner } from "@/components/ui/Spinner";

const SIDEBAR_W_EXPANDED = 240;
const SIDEBAR_W_COLLAPSED = 80;
const LS_COLLAPSED = "sidebar_collapsed";
const COLLAPSE_EVENT = "sidebar:collapsed-change";

type NavItem = { id: string; label: string; href: string; Icon: React.FC<{ size?: number; className?: string }> };

/** The studio's Referral code page. The Settings nav keeps its own entry. */
const REFER_HREF = "/dashboard/settings/referrals";

const NAV_ITEMS: NavItem[] = [
  { id: "dashboard", label: "Dashboard", href: "/dashboard", Icon: IconHome },
  { id: "events", label: "Events", href: "/dashboard/events", Icon: IconCalendar },
  { id: "reusable-qr", label: "Reusable QR", href: "/dashboard/reusable-qr", Icon: IconQrCode },
];

export function Sidebar({
  collapsed,
  setCollapsed,
}: {
  collapsed: boolean;
  setCollapsed: (next: boolean) => void;
}) {
  const pathname = usePathname();
  const { dlpUsage, dlpLoading, storageSyncing, referralEligible } = useChrome();
  const referActive = pathname === REFER_HREF || pathname.startsWith(REFER_HREF + "/");

  // "/dashboard" only matches itself exactly — otherwise, since every other
  // top-level section also lives under "/dashboard/...", it'd catch any
  // route no other nav item claims (e.g. Settings) as a false-positive
  // prefix match and light up "Dashboard" instead of nothing/the real owner.
  const activeId =
    NAV_ITEMS.slice()
      .sort((a, b) => b.href.length - a.href.length)
      .find((item) =>
        item.href === "/dashboard"
          ? pathname === item.href
          : pathname === item.href || pathname.startsWith(item.href + "/"),
      )?.id ?? null;

  return (
    <aside
      className="sticky top-0 z-30 hidden shrink-0 flex-col self-start border-r border-[var(--color-brand-border)] bg-white md:flex"
      style={{
        width: collapsed ? SIDEBAR_W_COLLAPSED : SIDEBAR_W_EXPANDED,
        height: "100vh",
        transition: "width 200ms ease",
      }}
    >
      {/* Logo + collapse toggle.
          Expanded: the toggle gets its own fixed slot (shrink-0) and the
          wordmark lives in a min-w-0 box, so the logo can never grow into the
          toggle — no overlap at any width. The wordmark is a plain <a> (not
          next/link) so a click forces a full page reload, not a soft nav.
          Collapsed: icon on top, toggle always visible below it — no
          hover-only reveal, since that never surfaces on touch devices. */}
      <div
        className={
          collapsed
            ? "flex flex-col items-center justify-center gap-1 px-2 py-1.5"
            : "flex items-center justify-between gap-2 px-4 py-3"
        }
        style={{ minHeight: collapsed ? 46 : 52 }}
      >
        {collapsed ? (
          <>
            <a
              href="/dashboard"
              aria-label="Vyavasth — go to dashboard"
              className="brand-focus flex items-center justify-center rounded-md p-1"
            >
              <img src="/vyavasth-icon.svg" alt="Vyavasth" style={{ height: 40, width: "auto" }} />
            </a>
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              title="Expand sidebar"
              aria-label="Expand sidebar"
              className="brand-focus flex h-6 w-6 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-hover)] hover:text-[var(--color-brand-ink)]"
            >
              <IconSidebar size={14} />
            </button>
          </>
        ) : (
          <>
            <a
              href="/dashboard"
              aria-label="Vyavasth — go to dashboard"
              className="brand-focus flex min-w-0 flex-1 items-center overflow-hidden rounded-md"
            >
              <img src="/vyavasth-full-logo.svg" alt="Vyavasth" height={18} />
            </a>
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              title="Collapse sidebar"
              aria-label="Collapse sidebar"
              className="brand-focus inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-hover)] hover:text-[var(--color-brand-ink)]"
            >
              <IconSidebar size={15} />
            </button>
          </>
        )}
      </div>

      {/* Nav items */}
      <nav className={`flex-1 pt-2 ${collapsed ? "w-[72px] px-1" : "w-[240px] px-3"}`}>
        {NAV_ITEMS.map((item) => {
          const active = item.id === activeId;
          const Icon = item.Icon;

          if (collapsed) {
            return (
              <Link
                key={item.id}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`my-1 flex flex-col items-center justify-center gap-1.5 rounded-field px-1 py-3.5 no-underline transition-colors ${
                  active
                    ? "bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta-deep)] font-medium"
                    : "text-[var(--color-brand-ink)] hover:bg-[var(--color-brand-hover)] font-normal"
                }`}
              >
                {/* YouTube keeps icons at 24px in collapsed mode */}
                <Icon 
                  size={24} 
                  className={active ? "text-[var(--color-brand-terracotta)]" : "text-[var(--color-brand-muted)]"} 
                />
                <span className="max-w-[64px] truncate text-center text-[10px] leading-tight">
                  {item.label}
                </span>
              </Link>
            );
          }

          return (
            <Link
              key={item.id}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`my-0.5 flex h-10 items-center gap-6 rounded-field px-3 no-underline transition-colors ${
                active
                  ? "bg-[var(--color-brand-terracotta-soft)] font-medium text-[var(--color-brand-terracotta-deep)]"
                  : "font-normal text-[var(--color-brand-ink)] hover:bg-[var(--color-brand-hover)]"
              }`}
            >
              {/* YouTube uses 24px icons and a 24px (gap-6) spacing to the label */}
              <Icon 
                size={24} 
                className={active ? "text-[var(--color-brand-terracotta)]" : "text-[var(--color-brand-muted)]"} 
              />
              <span className="truncate text-[14px] leading-none">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      {/* Footer: usage meter + account chip (identity + Settings + Sign out) */}
      <div className={`border-t border-[var(--color-brand-border)] ${collapsed ? "px-2 py-3" : "px-3.5 py-3"}`}>
        {!collapsed && <FinishSetupCard />}
        {referralEligible && <ReferEntry collapsed={collapsed} active={referActive} />}
        {collapsed ? (
          <CollapsedUsageMeter usage={dlpUsage} loading={dlpLoading} syncing={storageSyncing} />
        ) : (
          <EventsMeter usage={dlpUsage} loading={dlpLoading} syncing={storageSyncing} />
        )}
        <AccountMenu variant={collapsed ? "icon" : "chip"} />
      </div>
    </aside>
  );
}

/** "Get more": opens the upgrade modal on the plan that matches the meter above it. */
function GetMore({ preset }: { preset: "event" | "storage" }) {
  const { openUpgradeModal } = useUpgradeModal();
  return (
    <button
      type="button"
      onClick={() => openUpgradeModal({ preset })}
      className="brand-focus shrink-0 text-[12px] font-bold text-[var(--color-brand-terracotta-deep)] underline-offset-2 hover:underline"
    >
      Get more
    </button>
  );
}

/**
 * Finish setup: "N of M", a bar and the checklist, above the plan meter. The
 * steps and the way each one counts as done are the Settings nav's (see
 * `lib/setup-progress.ts`). Done steps are struck through and muted; open ones
 * are links to the page that does them. Hidden while the status loads, when
 * every step is done, and in the collapsed rail.
 */
function FinishSetupCard() {
  const { status } = useReminders();
  const progress = setupProgress(status);
  if (!progress || progress.complete) return null;
  const pct = (progress.done / progress.total) * 100;
  return (
    <section
      aria-label="Finish setup"
      className="mb-2 rounded-card border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)] px-3 py-3"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-[13px] font-bold text-[var(--color-brand-ink)]">Finish setup</h2>
        <span className="text-[12px] font-semibold tabular-nums text-[var(--color-brand-body-strong)]">
          {progress.done} of {progress.total}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Setup progress"
        aria-valuemin={0}
        aria-valuemax={progress.total}
        aria-valuenow={progress.done}
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--color-brand-track)]"
      >
        <div className="h-full rounded-full bg-[var(--color-brand-terracotta)]" style={{ width: `${pct}%` }} />
      </div>
      <ul className="mt-2.5 space-y-1.5">
        {progress.items.map((item) => (
          <li key={item.step} className="flex items-center gap-2 text-[13px]">
            {item.done ? (
              <>
                <IconCheck size={13} className="shrink-0 text-[var(--color-brand-success)]" />
                <span className="truncate text-[var(--color-brand-muted)] line-through">{item.label}</span>
              </>
            ) : (
              <>
                <span aria-hidden className="h-[13px] w-[13px] shrink-0 rounded-full border-[1.5px] border-[var(--color-brand-terracotta-deep)]" />
                <Link
                  href={item.href}
                  className="brand-focus truncate font-semibold text-[var(--color-brand-terracotta-deep)] no-underline hover:underline"
                >
                  {item.label}
                </Link>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * "Refer a Studio": a compact secondary link just above the usage card, shown
 * only to a studio that has a Referral code (the Settings page explains the
 * rule to the rest). Quieter than the main nav: no active pill, a smaller label.
 */
function ReferEntry({ collapsed, active }: { collapsed: boolean; active: boolean }) {
  if (collapsed) {
    return (
      <Link
        href={REFER_HREF}
        title="Refer a Studio"
        aria-label="Refer a Studio"
        aria-current={active ? "page" : undefined}
        className="brand-focus mb-1.5 flex h-9 items-center justify-center rounded-field text-[var(--color-brand-muted)] no-underline transition-colors hover:bg-[var(--color-brand-hover)] hover:text-[var(--color-brand-ink)]"
      >
        <IconGift size={18} className={active ? "text-[var(--color-brand-terracotta)]" : ""} />
      </Link>
    );
  }
  return (
    <Link
      href={REFER_HREF}
      aria-current={active ? "page" : undefined}
      className={`brand-focus mb-1.5 flex h-9 items-center gap-2 rounded-field px-2.5 text-[13px] font-semibold no-underline transition-colors hover:bg-[var(--color-brand-hover)] ${
        active ? "text-[var(--color-brand-terracotta-deep)]" : "text-[var(--color-brand-body-strong)] hover:text-[var(--color-brand-ink)]"
      }`}
    >
      <IconGift size={16} className={active ? "text-[var(--color-brand-terracotta)]" : "text-[var(--color-brand-muted)]"} />
      <span className="truncate">Refer a Studio</span>
    </Link>
  );
}

function getCollapsedSnapshot(): boolean {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem(LS_COLLAPSED) === "1";
}

function subscribeCollapsed(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  // `storage` covers other tabs; the custom event covers same-tab toggles.
  window.addEventListener("storage", onChange);
  window.addEventListener(COLLAPSE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(COLLAPSE_EVENT, onChange);
  };
}

export function useSidebarCollapsed(): [boolean, (next: boolean) => void] {
  // Read straight from the store (server snapshot is `false`) so the value is
  // correct during render rather than corrected by an effect after paint.
  const collapsed = useSyncExternalStore(subscribeCollapsed, getCollapsedSnapshot, () => false);

  const setCollapsed = useCallback((next: boolean) => {
    try {
      localStorage.setItem(LS_COLLAPSED, next ? "1" : "0");
    } catch {
      // ignore
    }
    if (typeof window !== "undefined") window.dispatchEvent(new Event(COLLAPSE_EVENT));
  }, []);

  return [collapsed, setCollapsed];
}

/**
 * Live usage meter, driven by the shared `getDlpUsage` value from ChromeContext.
 *  - Count-based (Free / Event-based) → "Events {used}/{limit}" bar, red at ≤2 left.
 *  - Storage-based (Monthly / Yearly) → "Storage {used}/{limit} GB" bar,
 *    green < 70% → orange ≥ 70% → red ≥ 90%.
 *  - null service type / no limit / no data → bare "{used}" count, no bar.
 *  - Loading → skeleton; fetch error (no usage) → hidden.
 *
 * `syncing` shows a quiet "Updating…" note while an upload transition's storage
 * re-walk is in flight. It's informational only — the number on screen stays
 * readable and simply refreshes when the new one lands.
 */
function EventsMeter({
  usage,
  loading,
  syncing,
}: {
  usage: DlpUsage | null;
  loading: boolean;
  syncing?: boolean;
}) {
  if (loading) {
    return <div className="skeleton mb-1.5 h-[58px] rounded-md" />;
  }
  // Fetch error → hide the meter entirely (don't crash).
  if (!usage) return null;

  const used = usage.used ?? 0;

  // Count-based: "Events {used} / {limit}" + progress bar (danger when ≤2 left).
  if (isCountBasedPlan(usage.service_type) && typeof usage.limit === "number") {
    const limit = usage.limit;
    const remaining = usage.remaining ?? Math.max(limit - used, 0);
    const pct = limit > 0 ? Math.min((used / limit) * 100, 100) : 0;
    const low = remaining <= 2;
    return (
      <div className="mb-1.5 rounded-md border border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] px-3 py-2.5">
        <div className="mb-1.5 flex items-baseline justify-between">
          <span className="text-[12px] font-semibold text-[var(--color-brand-ink)]">Events</span>
          <span className="text-[12px] tabular-nums text-[var(--color-brand-body-strong)]">
            {used} / {limit}
          </span>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-[var(--color-brand-track)]">
          <div
            className="h-full rounded-full"
            style={{
              width: `${pct}%`,
              background: low ? "var(--color-brand-danger)" : "var(--color-brand-terracotta)",
            }}
          />
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <p className="text-[12px] text-[var(--color-brand-body-strong)]">{remaining} left on your plan</p>
          <GetMore preset="event" />
        </div>
      </div>
    );
  }

  // Storage-based: "Storage {used} / {limit} GB" + green → orange → red bar.
  if (isStorageBasedPlan(usage.service_type) && typeof usage.limit === "number") {
    const limit = usage.limit;
    const remaining = usage.remaining ?? Math.max(limit - used, 0);
    const pct = limit > 0 ? Math.min((used / limit) * 100, 100) : 0;
    const severity = getUsageSeverity(pct);
    const barColor =
      severity === "danger"
        ? "var(--color-brand-danger)"
        : severity === "warning"
          ? "var(--color-brand-warning)"
          : "var(--color-brand-success)";
    return (
      <div className="mb-1.5 rounded-md border border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] px-3 py-2.5">
        <div className="mb-1.5 flex items-baseline justify-between">
          <span className="text-[12px] font-semibold text-[var(--color-brand-ink)]">Storage</span>
          <span className="text-[12px] tabular-nums text-[var(--color-brand-body-strong)]">
            {used.toFixed(1)} / {limit.toFixed(1)} GB
          </span>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-[var(--color-brand-track)]">
          <div
            className="h-full rounded-full"
            style={{ width: `${pct}%`, background: barColor }}
          />
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-[12px] text-[var(--color-brand-body-strong)]">
            <span>{remaining.toFixed(1)} GB left</span>
            {syncing && (
              <span className="inline-flex items-center gap-1 text-[var(--color-brand-body-strong)]">
                <Spinner />
                updating…
              </span>
            )}
          </p>
          <GetMore preset="storage" />
        </div>
      </div>
    );
  }

  // Malformed/absent subscription → bare count, no bar.
  return (
    <div className="mb-1.5 rounded-md border border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] px-3 py-2.5">
      <div className="flex items-baseline justify-between">
        <span className="text-[12px] font-semibold text-[var(--color-brand-ink)]">Events</span>
        <span className="text-[12px] tabular-nums text-[var(--color-brand-body-strong)]">{used}</span>
      </div>
    </div>
  );
}

/**
 * Collapsed-rail counterpart to `EventsMeter`: a small ring showing percent
 * filled (green/orange/red for storage plans, navy/red for count plans) with
 * the used value printed underneath. Same data, same severity thresholds —
 * just compact enough for the 96px rail.
 */
function CollapsedUsageMeter({
  usage,
  loading,
  syncing,
}: {
  usage: DlpUsage | null;
  loading: boolean;
  syncing?: boolean;
}) {
  if (loading) {
    return <div className="skeleton mx-auto mb-2 h-[26px] w-[26px] rounded-full" />;
  }
  if (!usage) return null;

  const used = usage.used ?? 0;
  const R = 9;
  const CIRC = 2 * Math.PI * R;

  let pct = 0;
  let ringColor = "var(--color-brand-terracotta)";
  let valueLabel = `${used}`;

  if (isCountBasedPlan(usage.service_type) && typeof usage.limit === "number") {
    const limit = usage.limit;
    const remaining = usage.remaining ?? Math.max(limit - used, 0);
    pct = limit > 0 ? Math.min((used / limit) * 100, 100) : 0;
    ringColor = remaining <= 2 ? "var(--color-brand-danger)" : "var(--color-brand-terracotta)";
    valueLabel = `${used}/${limit}`;
  } else if (isStorageBasedPlan(usage.service_type) && typeof usage.limit === "number") {
    const limit = usage.limit;
    pct = limit > 0 ? Math.min((used / limit) * 100, 100) : 0;
    const severity = getUsageSeverity(pct);
    ringColor =
      severity === "danger"
        ? "var(--color-brand-danger)"
        : severity === "warning"
          ? "var(--color-brand-warning)"
          : "var(--color-brand-success)";
    valueLabel = `${used.toFixed(1)}GB`;
  }

  return (
    <div
      className="mb-1.5 flex flex-col items-center gap-1 rounded-md border border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] py-2"
      title={syncing ? `Storage: ${valueLabel} — updating…` : `Storage: ${valueLabel}`}
    >
      {/* Usage progress ring — a live data-viz meter, not an icon. */}
      <svg width="26" height="26" viewBox="0 0 24 24" className="-rotate-90">
        <circle cx="12" cy="12" r={R} fill="none" stroke="var(--color-brand-border)" strokeWidth="3" />
        <circle
          cx="12"
          cy="12"
          r={R}
          fill="none"
          stroke={ringColor}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={CIRC}
          strokeDashoffset={CIRC - (pct / 100) * CIRC}
        />
      </svg>
      <span className="text-[9px] font-semibold tabular-nums tracking-tight text-[var(--color-brand-muted)]">
        {syncing ? "updating…" : valueLabel}
      </span>
    </div>
  );
}


