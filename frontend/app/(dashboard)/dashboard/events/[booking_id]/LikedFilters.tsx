"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getAllGuests } from "@/lib/api";
import type { Guest } from "@/lib/types";
import { hasActiveLikedFilters, resetLikedScope, type LikedFilters as LikedFiltersState } from "./EventContext";
import { IconCaretDown, IconCheck, IconDownload, IconHeart, IconSearch, IconUsers } from "./icons";
import { SortDropdown, type SortOption } from "./SortDropdown";

const SORT_OPTIONS: SortOption<LikedFiltersState["sort"]>[] = [
  { value: "likes", label: "Most liked" },
  { value: "recent", label: "Newest" },
];

/**
 * Filter bar for the Smart Selects view — a single compact, wrapping row.
 * "All liked" is the default/reset state, not a pill alongside the others: it
 * clears the narrowing filters (Host picks, Team, Guests) rather than
 * competing with them as an exclusive option. Host picks is a toggle that
 * AND-combines with Team / Guests. Team is small (2-3 people) so it's inline chips, not a dropdown;
 * Guests stays a searchable dropdown but only lists people who've actually
 * liked something. Sort is ordering, not scope — it's a single-select control
 * that always has a value (see `SortDropdown`) and carries no "Clear".
 */
export function LikedFilters({
  bookingId,
  guestTypes,
  filters,
  onChange,
  likedCount = 0,
}: {
  bookingId: string;
  guestTypes: string[] | undefined;
  filters: LikedFiltersState;
  onChange: React.Dispatch<React.SetStateAction<LikedFiltersState>>;
  /** Total liked media in the booking — shown as the "All liked" pill's count. */
  likedCount?: number;
}) {
  const showTeams = !!guestTypes && guestTypes.length > 0;
  const narrowingActive = hasActiveLikedFilters(filters);

  // Guests are lazy-loaded the first time the guests dropdown opens.
  const [guests, setGuests] = useState<Guest[] | null>(null);
  const [guestsLoading, setGuestsLoading] = useState(false);
  const [guestsError, setGuestsError] = useState<string | null>(null);

  const loadGuests = useCallback(async () => {
    if (guests || guestsLoading) return;
    setGuestsLoading(true);
    setGuestsError(null);
    try {
      const res = await getAllGuests(bookingId);
      setGuests(res.guests ?? []);
    } catch (e) {
      setGuestsError(e instanceof Error ? e.message : "Couldn't load guests");
    } finally {
      setGuestsLoading(false);
    }
  }, [bookingId, guests, guestsLoading]);

  // Only guests who've actually liked something belong in this picker — the
  // full face-scanned roster lives in Access & Sharing, not here. The backend
  // already returns guests sorted by likes_count desc, so filtering preserves
  // that order.
  const likingGuests = useMemo(() => (guests ?? []).filter((g) => (g.likes_count ?? 0) > 0), [guests]);

  const setSort = (sort: LikedFiltersState["sort"]) => onChange((f) => ({ ...f, sort }));
  const toggleSubType = (t: string) =>
    onChange((f) => ({
      ...f,
      subTypes: f.subTypes.includes(t) ? f.subTypes.filter((x) => x !== t) : [...f.subTypes, t],
    }));
  const toggleGuest = (id: string) =>
    onChange((f) => ({
      ...f,
      guestIds: f.guestIds.includes(id) ? f.guestIds.filter((x) => x !== id) : [...f.guestIds, id],
    }));

  const hostPicksOn = filters.audience === "host";

  const resetToAllLiked = () => onChange(resetLikedScope);
  const toggleHostPicks = () =>
    onChange((f) => ({ ...f, audience: f.audience === "host" ? "all" : "host" }));

  // Button summary for the Guests dropdown (name when one, count otherwise).
  const guestsLabel = useMemo(() => {
    if (filters.guestIds.length === 0) return "Guests";
    if (filters.guestIds.length === 1) {
      const g = guests?.find((x) => x._id === filters.guestIds[0]);
      return g?.name ?? "1 guest";
    }
    return `${filters.guestIds.length} guests`;
  }, [filters.guestIds, guests]);

  return (
    <div className="mb-4 mt-6 flex flex-wrap items-center gap-2 rounded-card border border-[var(--color-brand-border)] bg-white px-3 py-2">
      <AllLikedReset active={narrowingActive} count={likedCount} onClick={resetToAllLiked} />

      <span className="mx-0.5 hidden h-5 w-px shrink-0 bg-[var(--color-brand-border)] sm:block" aria-hidden />

      <QuickPill
        active={hostPicksOn}
        onClick={toggleHostPicks}
        title="Flagged as a favourite by the couple"
      >
        Host picks
      </QuickPill>

      {showTeams && (
        <>
          <span className="mx-0.5 hidden h-5 w-px shrink-0 bg-[var(--color-brand-border)] sm:block" aria-hidden />
          {guestTypes!.map((t) => (
            <QuickPill key={t} active={filters.subTypes.includes(t)} onClick={() => toggleSubType(t)}>
              {t}
            </QuickPill>
          ))}
        </>
      )}

      <FilterDropdown
        label={guestsLabel}
        icon={<IconUsers size={14} />}
        count={filters.guestIds.length}
        onOpen={loadGuests}
      >
        <GuestPicker
          guests={likingGuests}
          loading={guestsLoading}
          error={guestsError}
          selected={filters.guestIds}
          onToggle={toggleGuest}
          onRetry={loadGuests}
        />
      </FilterDropdown>

      <SortDropdown
        value={filters.sort}
        options={SORT_OPTIONS}
        onChange={setSort}
        className="sm:ml-auto"
        align="right"
      />
    </div>
  );
}

/* ── "All liked" reset ──────────────────────────────────────────── */

/**
 * The default/reset state — not one of the exclusive-looking pills, since
 * Host picks / Team / Guests all AND-combine rather than
 * competing with "All liked" for a single selection. Disabled (inert) once
 * nothing is narrowed; clicking it while active clears back to the full
 * liked pool.
 */
function AllLikedReset({
  active,
  count,
  onClick,
}: {
  /** True while a narrowing filter is applied — enables the reset action. */
  active: boolean;
  count: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!active}
      title={active ? "Clear Host picks, Team and Guest filters" : "Showing every liked photo"}
      className={`brand-focus inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
        active
          ? "text-[var(--color-brand-terracotta-deep)] hover:bg-[var(--color-brand-terracotta-soft)]"
          : "cursor-default text-[var(--color-brand-muted)]"
      }`}
    >
      <IconHeart size={12} filled={!active} />
      All liked
      {count > 0 && (
        <span
          className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold ${
            active ? "bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta-deep)]" : "bg-[var(--color-brand-hover)] text-[var(--color-brand-muted)]"
          }`}
        >
          {count.toLocaleString("en-IN")}
        </span>
      )}
    </button>
  );
}

/* ── quick toggle pill (Host picks / Team) ──────────────────────────── */

function QuickPill({
  active,
  count,
  onClick,
  title,
  children,
}: {
  active: boolean;
  /** Optional count badge; hidden when 0. */
  count?: number;
  onClick: () => void;
  title?: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      title={title}
      className={`brand-focus inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[12.5px] font-semibold transition-colors ${
        active
          ? "border-[var(--color-brand-terracotta)] bg-[var(--color-brand-terracotta)] text-white"
          : "border-[var(--color-brand-border)] bg-white text-[var(--color-brand-ink)] hover:border-[var(--color-brand-outline)]"
      }`}
    >
      {children}
      {typeof count === "number" && count > 0 && (
        <span
          className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold ${
            active ? "bg-white/25 text-white" : "bg-[var(--color-brand-hover)] text-[var(--color-brand-muted)]"
          }`}
        >
          {count.toLocaleString("en-IN")}
        </span>
      )}
    </button>
  );
}

/* ── dropdown shell (Guests) ────────────────────────────────────── */

export function FilterDropdown({
  label,
  icon,
  count,
  onOpen,
  children,
  className,
  align = "left",
}: {
  label: string;
  icon?: React.ReactNode;
  count: number;
  onOpen?: () => void;
  children: React.ReactNode;
  /** Extra classes for the positioning wrapper (e.g. `ml-auto`). */
  className?: string;
  /** Which edge the menu aligns to (right for right-anchored triggers). */
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const on = count > 0;

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className={`relative ${className ?? ""}`}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((v) => !v);
          if (!open) onOpen?.();
        }}
        className={`brand-focus inline-flex max-w-[190px] items-center gap-1.5 rounded-field border px-3 py-1.5 text-[12.5px] font-medium transition-colors ${
          on
            ? "border-[var(--color-brand-terracotta)] bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta-deep)]"
            : "border-[var(--color-brand-border)] bg-white text-[var(--color-brand-ink)] hover:border-[var(--color-brand-outline)]"
        }`}
      >
        {icon}
        <span className="truncate">{label}</span>
        {on && (
          <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--color-brand-terracotta)] px-1 text-[10px] font-bold text-white">
            {count}
          </span>
        )}
        <IconCaretDown size={12} className="opacity-60" />
      </button>

      {open && (
        <div
          className={`dash-rise absolute z-30 mt-1.5 w-[260px] overflow-hidden rounded-menu border border-[var(--color-brand-border)] bg-white p-1 shadow-menu ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {children}
        </div>
      )}
    </div>
  );
}

function CheckRow({
  label,
  sub,
  checked,
  onToggle,
}: {
  label: string;
  sub?: React.ReactNode;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onToggle}
      className="brand-focus flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-[var(--color-brand-hover)]"
    >
      <span
        className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border transition-colors ${
          checked
            ? "border-[var(--color-brand-terracotta)] bg-[var(--color-brand-terracotta)] text-white"
            : "border-[var(--color-brand-outline)] bg-white text-transparent"
        }`}
      >
        <IconCheck size={12} />
      </span>
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--color-brand-ink)]">
        {label}
      </span>
      {sub}
    </button>
  );
}

/* ── guest picker (search + list) ───────────────────────────────── */

export function GuestPicker({
  guests,
  loading,
  error,
  selected,
  onToggle,
  onRetry,
  metric = "likes",
}: {
  /** Pre-scoped to guests with at least one like (or download, see `metric`). */
  guests: Guest[];
  loading: boolean;
  error: string | null;
  selected: string[];
  onToggle: (id: string) => void;
  onRetry: () => void;
  /** Which count each row carries: likes (Liked feed) or downloads (Downloaded feed). */
  metric?: "likes" | "downloads";
}) {
  const [q, setQ] = useState("");
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return guests;
    return guests.filter(
      (g) =>
        g.name.toLowerCase().includes(needle) ||
        (g.email ?? "").toLowerCase().includes(needle),
    );
  }, [guests, q]);

  return (
    <div>
      <div className="flex items-center gap-2 border-b border-[var(--color-brand-border)] px-2 pb-1.5 pt-1">
        <IconSearch size={14} className="shrink-0 text-[var(--color-brand-muted)]" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={metric === "downloads" ? "Search guests who downloaded…" : "Search guests who liked…"}
          className="min-w-0 flex-1 bg-transparent py-1 text-[13px] text-[var(--color-brand-ink)] outline-none placeholder:text-[var(--color-brand-muted)]"
        />
      </div>

      <div className="max-h-[260px] overflow-y-auto py-1">
        {loading && (
          <div className="flex items-center justify-center gap-2 px-3 py-6 text-[12.5px] text-[var(--color-brand-muted)]">
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-[2px] border-[var(--color-brand-border)] border-t-[var(--color-brand-terracotta)]" />
            Loading guests…
          </div>
        )}
        {!loading && error && (
          <div className="px-3 py-5 text-center text-[12.5px] text-[var(--color-brand-muted)]">
            {error}
            <button
              type="button"
              onClick={onRetry}
              className="brand-focus mt-1 block w-full font-semibold text-[var(--color-brand-terracotta-deep)] hover:underline"
            >
              Try again
            </button>
          </div>
        )}
        {!loading && !error && filtered.length === 0 && (
          <div className="px-3 py-6 text-center text-[12.5px] text-[var(--color-brand-muted)]">
            {guests.length === 0
              ? metric === "downloads"
                ? "No one has downloaded a photo yet."
                : "No one has liked a photo yet."
              : "No matching guests."}
          </div>
        )}
        {!loading &&
          !error &&
          filtered.map((g) => (
            <CheckRow
              key={g._id}
              label={g.name}
              checked={selected.includes(g._id)}
              onToggle={() => onToggle(g._id)}
              sub={
                metric === "downloads" ? (
                  (g.downloads_count ?? 0) > 0 ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[var(--color-brand-muted)]">
                      <IconDownload size={11} className="text-[var(--color-brand-terracotta)]" />
                      {g.downloads_count}
                    </span>
                  ) : null
                ) : (g.likes_count ?? 0) > 0 ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[var(--color-brand-muted)]">
                    <IconHeart size={11} filled className="text-[var(--color-brand-terracotta)]" />
                    {g.likes_count}
                  </span>
                ) : null
              }
            />
          ))}
      </div>
    </div>
  );
}
