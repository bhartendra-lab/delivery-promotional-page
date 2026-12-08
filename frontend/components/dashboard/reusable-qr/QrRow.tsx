"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import type { AssignedEventSummary, QrCode } from "@/lib/types";
import { downloadImage } from "@/lib/media-actions";
import { eventDisplayStatus } from "@/lib/event-status";
import { qrName } from "@/lib/qr-color";
import { formatCreatedAt } from "@/components/dashboard/shared";
import { StatusPill } from "@/components/dashboard/StatusPill";
import { TypeConfirmModal } from "@/app/(dashboard)/dashboard/events/[booking_id]/TypeConfirmModal";
import { IconDownload, IconTrash } from "@/app/(dashboard)/dashboard/events/[booking_id]/icons";
import { IconLinkBroken } from "@/components/ui/icons";
import { ActionMenu, type ActionMenuItem } from "@/components/ui/ActionMenu";
import { LinkEventModal } from "./LinkEventModal";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";

/**
 * One QR as a row of the list: a 96px preview on a faint tint of its own
 * colour, its name and date, the event it points at (or "No event yet"), and
 * the actions. Change or link an event and Download are buttons; Unlink and
 * Delete are in the "···" menu. Delete keeps its typed confirm and Unlink its
 * inline one. The row stacks on a phone.
 */
export function QrRow({
  qr,
  allQrs,
  onLinked,
  onUnlink,
  onDelete,
  notify,
}: {
  qr: QrCode;
  /** Every QR of the studio: for the name ("QR 3") and for the link dialog (which events hold another). */
  allQrs: QrCode[];
  onLinked: (qrUniqueId: string, assigned: AssignedEventSummary) => void;
  /** Clears the link server-side + patches the row; throws on failure (confirm stays open). */
  onUnlink: (qr: QrCode) => Promise<void>;
  /** Deletes server-side + removes the row; throws on failure (modal stays open). */
  onDelete: (qr: QrCode) => Promise<void>;
  notify: (message: string, type?: "success" | "error") => void;
}) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [confirmingUnlink, setConfirmingUnlink] = useState(false);
  const [unlinking, setUnlinking] = useState(false);

  const assigned = qr.assigned_event;
  const name = qrName(qr, allQrs);

  async function download() {
    setDownloading(true);
    try {
      await downloadImage(qr.qr_image_url, qrFilename(qr, name));
    } catch {
      notify("Could not download the QR image.", "error");
    } finally {
      setDownloading(false);
    }
  }

  async function confirmDelete() {
    setDeleting(true);
    try {
      await onDelete(qr);
      setDeleteOpen(false);
    } catch {
      /* parent toasts; leave the modal open so the studio can retry */
    } finally {
      setDeleting(false);
    }
  }

  async function confirmUnlink() {
    setUnlinking(true);
    try {
      await onUnlink(qr);
      setConfirmingUnlink(false);
    } catch {
      /* parent toasts; leave the inline confirm open so the studio can retry */
    } finally {
      setUnlinking(false);
    }
  }

  const menu: ActionMenuItem[] = [
    ...(assigned ? [{ label: "Unlink", icon: <IconLinkBroken size={15} />, onSelect: () => setConfirmingUnlink(true) }] : []),
    { label: "Delete", icon: <IconTrash size={15} />, onSelect: () => setDeleteOpen(true), danger: true },
  ];

  return (
    <li data-qr-id={qr.unique_id} className="px-4 py-4 sm:px-5">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:gap-5">
        <div className="flex min-w-0 items-center gap-4 md:w-72 md:shrink-0">
          <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-field p-2.5" style={{ background: tint(qr.color_code, 0.1) }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr.qr_image_url} alt={`QR code, ${name}`} className="h-full w-full object-contain" loading="lazy" />
          </div>
          <div className="min-w-0">
            <p className="type-title truncate">{name}</p>
            <p className="type-meta mt-0.5">Created {formatCreatedAt(qr.createdAt)}</p>
          </div>
        </div>

        <div className="min-w-0 flex-1">
          <p className="type-meta">Points to</p>
          {assigned ? (
            <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <span className="type-title min-w-0 truncate">{assigned.name}</span>
              <StatusPill status={eventDisplayStatus({ gallery_publish_status: assigned.gallery_publish_status, is_active: assigned.is_active })} />
            </div>
          ) : (
            <p className="mt-1 text-[14px] font-bold text-[var(--color-brand-warning)]">No event yet</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 md:shrink-0">
          <Button variant="secondary" size="sm" className="min-w-[7.75rem]" onClick={() => setLinkOpen(true)}>
            {assigned ? "Change event" : "Link an event"}
          </Button>
          <Button variant="secondary" size="sm" className="gap-1.5" onClick={() => void download()} disabled={downloading}>
            {downloading ? <Spinner /> : <IconDownload size={14} />}
            Download
          </Button>
          <ActionMenu items={menu} label={`More actions for ${name}`} />
        </div>
      </div>

      {confirmingUnlink && assigned && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-field border border-[var(--color-brand-warning-border)] bg-[var(--color-brand-warning-soft)] px-3 py-2 text-[13px] font-semibold text-[var(--color-brand-warning)]">
          <span className="min-w-0">Unlink from &ldquo;{assigned.name}&rdquo;?</span>
          <span className="flex items-center gap-2">
            <Button size="xs" disabled={unlinking} onClick={() => void confirmUnlink()}>
              {unlinking ? "Working…" : "Unlink"}
            </Button>
            <button
              type="button"
              disabled={unlinking}
              onClick={() => setConfirmingUnlink(false)}
              className="brand-focus text-[13px] font-semibold text-[var(--color-brand-body-strong)] hover:text-[var(--color-brand-ink)] disabled:opacity-60"
            >
              Cancel
            </button>
          </span>
        </div>
      )}

      {linkOpen &&
        createPortal(
          <LinkEventModal
            qr={qr}
            allQrs={allQrs}
            onClose={() => setLinkOpen(false)}
            onLinked={(uid, a) => {
              onLinked(uid, a);
              setLinkOpen(false);
            }}
          />,
          document.body,
        )}

      {deleteOpen &&
        createPortal(
          <TypeConfirmModal
            action="delete"
            busy={deleting}
            title="Delete this QR?"
            description={
              assigned
                ? `This QR is currently linked to “${assigned.name}”. If you've already printed it, it will stop working once deleted. The event itself is not affected.`
                : "If you've already printed this QR, it will stop working once deleted."
            }
            warningText="This can't be undone. You'll need to generate and print a new QR to replace it."
            onConfirm={() => void confirmDelete()}
            onCancel={() => setDeleteOpen(false)}
          />,
          document.body,
        )}
    </li>
  );
}

/** Slugged download filename: `qr-<event-or-name>-<id8>.png`. */
function qrFilename(qr: QrCode, name: string): string {
  const base = qr.assigned_event?.name || name;
  const slug = base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "qr";
  return `qr-${slug}-${qr.unique_id.slice(0, 8)}.png`;
}

/** Faint translucent wash of a hex colour (handles #RGB and #RRGGBB). */
function tint(hex: string, alpha: number): string {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return "var(--color-brand-bg)";
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
