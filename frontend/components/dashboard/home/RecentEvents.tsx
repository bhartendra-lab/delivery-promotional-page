"use client";

import Link from "next/link";
import { useCallback } from "react";
import { getAllBookings } from "@/lib/api";
import { eventDisplayStatus, isAwaitingPhotos } from "@/lib/event-status";
import type { Booking } from "@/lib/types";
import { formatEventDate } from "../shared";
import { StatusPill } from "../StatusPill";
import { useGalleryShare } from "../useGalleryShare";
import { BlockError, BlockShell } from "./BlockShell";
import { useLoader } from "./useLoader";
import { Button } from "@/components/ui/Button";
import { IconCheck, IconLink, IconWhatsApp } from "@/components/ui/icons";

const RECENT_COUNT = 4;

const LIST = "divide-y divide-[var(--color-brand-border)] overflow-hidden rounded-card border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)]";

/** Recent events: the four most recently active live events as one list of rows, each with its link ready to send, and a way to all of them. */
export function RecentEvents() {
  const load = useCallback(() => getAllBookings({ view: "active", sort: "activity_desc", limit: RECENT_COUNT }), []);
  const { state, reload } = useLoader(load);
  return (
    <BlockShell
      title="Recent events"
      action={
        <Link href="/dashboard/events" className="brand-focus text-sm font-semibold text-[var(--color-brand-terracotta-deep)] underline-offset-2 hover:underline">
          All events
        </Link>
      }
    >
      {state.status === "loading" ? (
        <div className={LIST} aria-busy="true">
          {Array.from({ length: RECENT_COUNT }).map((_, i) => (
            <div key={i} className="flex items-center gap-3.5 px-4 py-3">
              <div className="skeleton h-[50px] w-[72px] shrink-0 rounded-field" />
              <div className="flex-1 space-y-2">
                <div className="skeleton h-4 w-1/3 rounded" />
                <div className="skeleton h-3.5 w-1/2 rounded" />
              </div>
            </div>
          ))}
        </div>
      ) : state.status === "error" ? (
        <BlockError message="Could not load your recent events." onRetry={reload} />
      ) : state.data.bookings.length === 0 ? (
        // A line, not a button: "Add event" at the top of the Dashboard is the one way in.
        <p className="type-body rounded-card border border-dashed border-[var(--color-brand-border)] px-4 py-4">No live events yet.</p>
      ) : (
        <ul className={LIST}>
          {state.data.bookings.map((row) => (
            <RecentRow key={row._id} row={row} />
          ))}
        </ul>
      )}
    </BlockShell>
  );
}

function RecentRow({ row }: { row: Booking }) {
  const status = eventDisplayStatus(row);
  const photos = row.media_count ?? 0;
  const date = row.event_date ? formatEventDate(row.event_date) : "No date set";
  const share = useGalleryShare(row);
  const awaiting = isAwaitingPhotos(row);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3">
      <Link
        href={`/dashboard/events/${encodeURIComponent(row._id)}`}
        className="brand-focus flex min-w-0 flex-1 basis-[260px] items-center gap-3.5 rounded-field"
      >
        <span
          aria-hidden
          className="h-[50px] w-[72px] shrink-0 rounded-field bg-[var(--color-brand-track)] bg-cover bg-center"
          style={row.background_image ? { backgroundImage: `url(${row.background_image})` } : undefined}
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 truncate text-[15px] font-bold text-[var(--color-brand-ink)]">{row.name}</span>
            <StatusPill status={status} />
          </span>
          {/* Awaiting photos is a label on a live event, not a status: the pill still says Live. */}
          <span className="type-meta mt-0.5 block truncate">
            {awaiting ? (
              <>
                {date} · <span className="font-bold text-[var(--color-brand-warning)]">Awaiting photos</span>
              </>
            ) : (
              <>
                {date} · {photos.toLocaleString("en-IN")} {photos === 1 ? "photo" : "photos"}
              </>
            )}
          </span>
        </span>
      </Link>
      {share.url && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => void share.copy()}>
            {share.copied ? <IconCheck size={14} /> : <IconLink size={14} />}
            {share.copied ? "Copied" : "Copy link"}
          </Button>
          <Button variant="secondary" size="sm" onClick={share.sendWhatsApp}>
            <IconWhatsApp size={15} />
            Share on WhatsApp
          </Button>
        </div>
      )}
    </li>
  );
}
