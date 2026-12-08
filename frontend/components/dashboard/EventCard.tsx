"use client";

import { useEffect, useRef, useState } from "react";
import type { Booking, ServiceType } from "@/lib/types";
import { eventDisplayStatus, isAwaitingPhotos } from "@/lib/event-status";
import { eventMetaParts } from "@/lib/event-card";
import { isStorageBasedPlan } from "@/lib/types";
import { formatEventDate, getExpiryWarning } from "./shared";
import { StatusPill } from "./StatusPill";
import { useGalleryShare } from "./useGalleryShare";
import { useFirstPhoto } from "./useFirstPhoto";
import { TypeConfirmModal } from "@/app/(dashboard)/dashboard/events/[booking_id]/TypeConfirmModal";
import { IconLink, IconCheck, IconWhatsApp, IconArchive, IconTrash, IconRestore, IconUpload, IconDotsThree } from "@/components/ui/icons";
import { Button } from "@/components/ui/Button";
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
  const share = useGalleryShare(row);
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
  const { parts, awaiting: metaAwaiting } = eventMetaParts({ ...row, dateText: row.event_date ? formatEventDate(row.event_date) : "" });
  const t = row.trackings;
  const views = t?.visit ?? 0;
  const whatsapp = t?.contact ?? 0;
  const reviews = t?.review ?? 0;

  return (
    <article className="dash-rise group relative flex flex-col rounded-card border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)] transition-colors hover:border-[var(--color-brand-outline)]">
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
            <span className="text-[13px] font-bold">Upload photos</span>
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

        {/* Actions. Expired cards get none. Archived cards get Restore / Clear data. */}
        {!isExpired &&
          (isArchived ? (
            (onRestore || onClearData) && (
              <div className="mt-auto flex gap-2">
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
            )
          ) : isDeactivated ? (
            <div className="mt-auto flex items-center gap-2">
              {confirmLive ? (
                <>
                  <Button className="flex-1" disabled={busy} onClick={() => void runDirect("reactivate")}>
                    {acting === "reactivate" ? <Spinner tone="inverse" /> : null}
                    {acting === "reactivate" ? "Making it live…" : "Yes, make it live"}
                  </Button>
                  <Button variant="secondary" disabled={busy} onClick={() => setConfirmLive(false)}>
                    Cancel
                  </Button>
                </>
              ) : (
                <Button className="flex-1" disabled={!onReactivate || locked} onClick={() => setConfirmLive(true)}>
                  Make it live again
                </Button>
              )}
              {canArchive && !confirmLive && <MoreMenu locked={locked} onArchive={() => setConfirm("archive")} />}
            </div>
          ) : (
            <div className="mt-auto flex items-center gap-2">
              {share.url && (
                <>
                  <Button variant="secondary" className="gap-1.5 px-3.5" onClick={() => void share.copy()}>
                    {share.copied ? <IconCheck size={15} /> : <IconLink size={15} />}
                    {share.copied ? "Copied" : "Copy link"}
                  </Button>
                  <Button variant="secondary" className="min-w-0 flex-1 gap-1.5 whitespace-nowrap px-2" onClick={share.sendWhatsApp}>
                    <IconWhatsApp size={16} />
                    Share on WhatsApp
                  </Button>
                </>
              )}
              {canArchive && <MoreMenu locked={locked} onArchive={() => setConfirm("archive")} />}
            </div>
          ))}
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

/**
 * The "···" menu at the end of the actions row. It holds Archive, the action
 * that used to be the small icon button on the cover. Closes on an outside
 * click or Escape.
 */
function MoreMenu({ locked, onArchive }: { locked: boolean; onArchive: () => void }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative shrink-0" ref={wrapRef}>
      <Button variant="secondary" aria-haspopup="menu" aria-expanded={open} aria-label="More actions" title="More actions" className="w-10 px-0" onClick={() => setOpen((o) => !o)}>
        <IconDotsThree size={18} />
      </Button>
      {open && (
        <div role="menu" className="absolute bottom-[calc(100%+6px)] right-0 z-20 w-[200px] overflow-hidden rounded-field border border-[var(--color-brand-border)] bg-white shadow-float">
          <button
            type="button"
            role="menuitem"
            disabled={locked}
            title={locked ? "Finish or stop this event's upload first" : undefined}
            onClick={() => {
              setOpen(false);
              onArchive();
            }}
            className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13px] font-semibold text-[var(--color-brand-ink)] hover:bg-[var(--color-brand-bg)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <IconArchive size={15} />
            Archive
          </button>
        </div>
      )}
    </div>
  );
}
