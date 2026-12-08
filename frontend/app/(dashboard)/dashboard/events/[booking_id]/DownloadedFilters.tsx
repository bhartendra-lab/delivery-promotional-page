"use client";

import { useCallback, useMemo, useState } from "react";
import { getAllGuests } from "@/lib/api";
import type { Guest } from "@/lib/types";
import { FilterDropdown, GuestPicker } from "./LikedFilters";
import { IconDownload, IconUsers } from "./icons";

/**
 * Filter bar for Smart Selects' "All downloaded" feed: who downloaded. The
 * guest dropdown lists only guests who have downloaded something, most first.
 * One guest shows that guest's downloads; several show only the photos EVERY
 * one of them downloaded (their common downloads), which the bar says.
 */
export function DownloadedFilters({
  bookingId,
  guestIds,
  onChange,
  downloadedCount,
}: {
  bookingId: string;
  guestIds: string[];
  onChange: React.Dispatch<React.SetStateAction<string[]>>;
  /** Photos any guest downloaded — the "All downloaded" count. */
  downloadedCount: number;
}) {
  const [guests, setGuests] = useState<Guest[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadGuests = useCallback(async () => {
    if (guests || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await getAllGuests(bookingId, { withDownloads: true });
      setGuests(res.guests ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load guests");
    } finally {
      setLoading(false);
    }
  }, [bookingId, guests, loading]);

  const downloadingGuests = useMemo(
    () =>
      (guests ?? [])
        .filter((g) => (g.downloads_count ?? 0) > 0)
        .sort((a, b) => (b.downloads_count ?? 0) - (a.downloads_count ?? 0) || a.name.localeCompare(b.name)),
    [guests],
  );

  const toggleGuest = (id: string) =>
    onChange((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  const label = useMemo(() => {
    if (guestIds.length === 0) return "Downloaded by";
    if (guestIds.length === 1) return guests?.find((g) => g._id === guestIds[0])?.name ?? "1 guest";
    return `${guestIds.length} guests`;
  }, [guestIds, guests]);

  const narrowed = guestIds.length > 0;

  return (
    <div className="mb-4 mt-6 flex flex-wrap items-center gap-2 rounded-card border border-[var(--color-brand-border)] bg-white px-3 py-2">
      <button
        type="button"
        onClick={() => onChange([])}
        disabled={!narrowed}
        title={narrowed ? "Clear the guest filter" : "Showing every downloaded photo"}
        className={`brand-focus inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${
          narrowed
            ? "text-[var(--color-brand-terracotta-deep)] hover:bg-[var(--color-brand-terracotta-soft)]"
            : "cursor-default text-[var(--color-brand-muted)]"
        }`}
      >
        <IconDownload size={12} />
        All downloaded
        {downloadedCount > 0 && (
          <span
            className={`inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-bold ${
              narrowed ? "bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta-deep)]" : "bg-[var(--color-brand-hover)] text-[var(--color-brand-muted)]"
            }`}
          >
            {downloadedCount.toLocaleString("en-IN")}
          </span>
        )}
      </button>

      <span className="mx-0.5 hidden h-5 w-px shrink-0 bg-[var(--color-brand-border)] sm:block" aria-hidden />

      <FilterDropdown label={label} icon={<IconUsers size={14} />} count={guestIds.length} onOpen={loadGuests}>
        <GuestPicker
          guests={downloadingGuests}
          loading={loading}
          error={error}
          selected={guestIds}
          onToggle={toggleGuest}
          onRetry={loadGuests}
          metric="downloads"
        />
      </FilterDropdown>

      {guestIds.length > 1 && (
        <span className="text-[13px] text-[var(--color-brand-body-strong)]">Photos all {guestIds.length} downloaded</span>
      )}
    </div>
  );
}
