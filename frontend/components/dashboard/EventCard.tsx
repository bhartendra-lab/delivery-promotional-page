"use client";

import { useState } from "react";
import type { Booking, ServiceType } from "@/lib/types";
import { eventDisplayStatus, isAwaitingPhotos } from "@/lib/event-status";
import { eventMetaParts } from "@/lib/event-card";
import { isStorageBasedPlan } from "@/lib/types";
import { formatEventDate, getExpiryWarning } from "./shared";
import { usePhoneUploadBlocked } from "@/lib/useStudioPhone";
import { StatusPill } from "./StatusPill";
import { EventQuickActions } from "./EventQuickActions";
import { useFirstPhoto } from "./useFirstPhoto";
import { TypeConfirmModal } from "@/app/(dashboard)/dashboard/events/[booking_id]/TypeConfirmModal";
import { IconArchive, IconTrash, IconRestore, IconUpload } from "@/components/ui/icons";
import { Button } from "@/components/ui/Button";
import type { ActionMenuItem } from "@/components/ui/ActionMenu";
import { Spinner } from "@/components/ui/Spinner";

type Props = {
  row: Booking;
  onOpen: (row: Booking) => void;
  /** Opens this event's upload dialog (the event page, with the dialog already up). */
  onUpload?: (row: Booking) => void;
  /**
   * True when *this* event has an upload running. Opening and sharing stay
   * live — the upload keeps going wherever you navigate — but the lifecycle
   * actions (archive / restore / clear data) are held back, since they'd pull
   * the gallery out from under a run that's still writing to it.
   */
  locked?: boolean;
  /**
   * Lifecycle actions. When provided they perform the API call + list refresh
   * (and toast) in the parent; the card owns the confirm/busy UI only. Archive
   * only renders for Monthly/Yearly + published rows; Restore/Clear render on
   * archived rows; Make it live again renders on deactivated rows.
   */
  onArchive?: (row: Booking) => Promise<void>;
  onRestore?: (row: Booking) => Promise<void>;
  onReactivate?: (row: Booking) => Promise<void>;
  onClearData?: (row: Booking) => Promise<void>;
};

type Acting = "archive" | "restore" | "reactivate" | "delete" | null;

/** One event as a card: cover, name and one meta line, its numbers, then its actions. */
export function EventCard({ row, onOpen, onUpload, locked = false, onArchive, onRestore, onReactivate, onClearData }: Props) {
  const [confirm, setConfirm] = useState<"archive" | "delete" | null>(null);
  const [confirmLive, setConfirmLive] = useState(false);
  const [acting, setActing] = useState<Acting>(null);

  const status = eventDisplayStatus(row);
  const isArchived = row.gallery_publish_status === "archived";
  const isExpired = row.gallery_publish_status === "expired";
  const isDeactivated = status === "deactivated";
  const awaiting = isAwaitingPhotos(row);
  const warning = getExpiryWarning(row);
  const mediaCount = row.media_count ?? 0;
  // Archive is offered only for storage-plan galleries that are still live.
  const canArchive = !!onArchive && isStorageBasedPlan(row.service_type as ServiceType | null | undefined) && row.gallery_publish_status === "published";

  // The cover the studio chose, else the event's first photo, else (when there are
  // no photos at all) an invitation to upload some.
  const firstPhoto = useFirstPhoto(row._id, { hasCover: !!row.background_image, mediaCount });
  const coverUrl = row.background_image || firstPhoto;
  const phoneBlocked = usePhoneUploadBlocked();
  const noPhotos = mediaCount === 0 && !row.background_image;

  // Run a modal-gated action (archive / clear-data). Keeps the modal open on
  // failure so the user can retry — the parent surfaces the error toast.
  async function runConfirmed(kind: "archive" | "delete") {
    const fn = kind === "archive" ? onArchive : onClearData;
    if (!fn) return;
    setActing(kind);
    try {
      await fn(row);
      setConfirm(null);
    } catch {
      /* parent toasts; leave the modal open to retry */
    } finally {
      setActing(null);
    }
  }

  async function runDirect(kind: "restore" | "reactivate") {
    const fn = kind === "restore" ? onRestore : onReactivate;
    if (!fn) return;
    setActing(kind);
    try {
      await fn(row);
      setConfirmLive(false);
    } catch {
      /* parent toasts */
    } finally {
      setActing(null);
    }
  }

  const busy = acting !== null;
  // The "···" menu's own entry: Archive, the action that used to be the small icon button on the cover.
  const archiveItems: ActionMenuItem[] = canArchive
    ? [
        {
          label: "Archive",
          icon: <IconArchive size={15} />,
          onSelect: () => setConfirm("archive"),
          disabled: locked,
          disabledReason: "Finish or stop this event's upload first",
        },
      ]
    : [];
  const { parts, awaiting: metaAwaiting } = eventMetaParts({ ...row, dateText: row.event_date ? formatEventDate(row.event_date) : "" });
  const t = row.trackings;
  const views = t?.visit ?? 0;
  const whatsapp = t?.contact ?? 0;
  const reviews = t?.review ?? 0;

  return (
    <article className="dash-rise group @container relative flex flex-col rounded-card border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)] transition-colors hover:border-[var(--color-brand-outline)]">
      {/* Cover. The photo, or the invitation to add some. */}
      <div
        className="relative h-[168px] w-full overflow-hidden rounded-t-card bg-[var(--color-brand-track)] bg-cover bg-center"
        style={coverUrl ? { backgroundImage: `url(${coverUrl})` } : undefined}
      >
        <button type="button" onClick={() => onOpen(row)} aria-label={`Open ${row.name}`} className="brand-focus absolute inset-0 block w-full" />
        <StatusPill status={status} onCover className="pointer-events-none absolute left-3 top-3" />
        {noPhotos && !isArchived && !isExpired && onUpload && (
          <button
            type="button"
            onClick={() => onUpload(row)}
            className="brand-focus absolute inset-x-3 bottom-3 top-12 z-10 flex flex-col items-center justify-center gap-1.5 rounded-field border-[1.5px] border-dashed border-[var(--color-brand-control)] bg-[var(--color-brand-surface-raised)]/70 text-[var(--color-brand-body-strong)] transition-colors hover:border-[var(--color-brand-terracotta)] hover:text-[var(--color-brand-terracotta-deep)]"
          >
            <IconUpload size={20} />
            <span className="text-[13px] font-bold">{phoneBlocked ? "Add photos" : "Upload photos"}</span>
          </button>
        )}
      </div>

      {/* Body */}
      <div className="flex flex-1 flex-col gap-3 p-4">
        <button type="button" onClick={() => onOpen(row)} className="brand-focus block w-full text-left">
          <h3 className="type-title truncate">{row.name}</h3>
          <p className="type-meta mt-1">
            {parts.length > 0 && parts.join(" · ")}
            {metaAwaiting && (
              <>
                {parts.length > 0 && " · "}
                <strong className="font-bold text-[var(--color-brand-warning)]">Awaiting photos</strong>
              </>
            )}
          </p>
        </button>

        {awaiting && <p className="type-meta">The link is live. Share it now and guests see the photos as you upload them.</p>}
        {isDeactivated && <p className="type-meta">Switched off. Guests can&apos;t open the gallery.</p>}

        <p className="type-meta">
          <Num>{views.toLocaleString("en-IN")}</Num> {views === 1 ? "view" : "views"} · <Num>{whatsapp.toLocaleString("en-IN")}</Num> WhatsApp ·{" "}
          <Num>{reviews.toLocaleString("en-IN")}</Num> {reviews === 1 ? "review" : "reviews"}
        </p>

        {warning && (
          <p
            className="text-[13px] font-bold"
            style={{ color: warning.tone === "info" ? "var(--color-brand-body-strong)" : warning.daysLeft <= 7 ? "var(--color-brand-danger)" : "var(--color-brand-warning)" }}
            title={warning.detail}
          >
            {warning.label}
            {warning.detail && <span className="sr-only">. {warning.detail}</span>}
          </p>
        )}

        {/* Quick actions. Live events get Copy link, Link QR / See QR and Guests; every other state
            gets Guests, with its own recovery buttons (Make it live again, Restore, Clear data) kept. */}
        {isExpired ? (
          <EventQuickActions row={row} surface="events" layout="card" mode="guests" className="mt-auto" />
        ) : isArchived ? (
          <div className="mt-auto flex flex-col gap-2">
            {(onRestore || onClearData) && (
              <div className="flex gap-2">
                {onRestore && (
                  <Button onClick={() => void runDirect("restore")} disabled={locked || busy} className="flex-1 gap-1.5 px-3">
                    {acting === "restore" ? <Spinner tone="inverse" /> : <IconRestore size={15} />}
                    Restore
                  </Button>
                )}
                {onClearData && (
                  <button
                    type="button"
                    onClick={() => setConfirm("delete")}
                    disabled={locked || busy}
                    className="brand-focus inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-field border border-[var(--color-brand-danger)]/30 bg-[var(--color-brand-danger-soft)] px-3 text-[14px] font-semibold text-[var(--color-brand-danger)] transition-colors hover:border-[var(--color-brand-danger)]/60 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <IconTrash size={15} />
                    Clear data
                  </button>
                )}
              </div>
            )}
            <EventQuickActions row={row} surface="events" layout="card" mode="guests" />
          </div>
        ) : isDeactivated ? (
          confirmLive ? (
            <div className="mt-auto flex items-center gap-2">
              <Button className="flex-1" disabled={busy} onClick={() => void runDirect("reactivate")}>
                {acting === "reactivate" ? <Spinner tone="inverse" /> : null}
                {acting === "reactivate" ? "Making it live…" : "Yes, make it live"}
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => setConfirmLive(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <EventQuickActions
              row={row}
              surface="events"
              layout="card"
              mode="guests"
              className="mt-auto"
              lead={
                <Button size="sm" className="min-w-0 flex-1 truncate whitespace-nowrap px-2 font-semibold sm:px-3" disabled={!onReactivate || locked} onClick={() => setConfirmLive(true)}>
                  Make it live again
                </Button>
              }
              menuItems={archiveItems}
            />
          )
        ) : (
          <EventQuickActions row={row} surface="events" layout="card" className="mt-auto" menuItems={archiveItems} />
        )}
      </div>

      {confirm === "archive" && (
        <TypeConfirmModal
          action="archive"
          requireTyping={false}
          busy={acting === "archive"}
          title="Archive this event?"
          description="This starts a 7 day countdown. Guests can still open the gallery and see how many days are left, and its Clients are sent their memory lane link at 9 PM. After the 7 days its photos are permanently cleared, unless you restore it first."
          onConfirm={() => void runConfirmed("archive")}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm === "delete" && (
        <TypeConfirmModal
          action="delete"
          busy={acting === "delete"}
          title="Clear this event's data?"
          description="This permanently removes every photo and all face-search data for this event."
          warningText="Only the cover photo is kept. Guests lose the gallery for good — this cannot be undone."
          onConfirm={() => void runConfirmed("delete")}
          onCancel={() => setConfirm(null)}
        />
      )}
    </article>
  );
}

/** A number in the stats line: ink, so it stands out from the body-strong words around it. */
function Num({ children }: { children: React.ReactNode }) {
  return <strong className="font-bold tabular-nums text-[var(--color-brand-ink)]">{children}</strong>;
}
