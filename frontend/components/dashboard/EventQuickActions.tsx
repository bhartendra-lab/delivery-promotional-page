"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Booking } from "@/lib/types";
import { trackEvent } from "@/lib/analytics";
import { buttonClass } from "@/components/ui/Button";
import { ActionMenu, type ActionMenuItem } from "@/components/ui/ActionMenu";
import { IconLink, IconQrCode, IconUsers, IconWhatsApp } from "@/components/ui/icons";
import { LinkQrDialog } from "./LinkQrDialog";
import { useGalleryShare } from "./useGalleryShare";
import { useQrByEvent } from "./useQrByEvent";

type Surface = "dashboard" | "events";
type Action = "copy_link" | "link_qr" | "see_qr" | "guests";

const track = (action: Action, surface: Surface) => trackEvent("event_card_action", { action, surface });

/** The Guests section of the event's Access and sharing tab (lib/event-deep-link reads it). */
const guestsHref = (id: string) => `/dashboard/events/${encodeURIComponent(id)}?tab=access&section=guests`;
const seeQrHref = (qrId: string) => `/dashboard/reusable-qr?highlight=${encodeURIComponent(qrId)}`;

/** A short "Link copied" note, in the page's toast style. Portalled, so a card's own transform cannot trap it. */
function useNote() {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const show = useCallback((text: string) => {
    if (timer.current) clearTimeout(timer.current);
    setMessage(text);
    timer.current = setTimeout(() => setMessage(null), 2200);
  }, []);
  const node =
    message && typeof document !== "undefined"
      ? createPortal(
          <div className="pointer-events-none fixed inset-x-0 top-6 z-(--layer-toast) flex justify-center px-4">
            <div role="status" className="toast-rise pointer-events-auto inline-flex items-center rounded-field bg-[var(--color-brand-success)] px-4 py-2.5 text-[13px] font-semibold text-white shadow-float">
              {message}
            </div>
          </div>,
          document.body,
        )
      : null;
  return { show, node };
}

/**
 * The quick actions on an event card (Events page) or a Recent events row
 * (Dashboard): three secondary buttons, then the "···" menu.
 *
 *   mode "live"    Copy link, Link QR / See QR, Guests; the menu holds Share on WhatsApp
 *                  and whatever the card adds (Archive).
 *   mode "guests"  Guests only (deactivated, archived and expired events). `lead` puts the
 *                  card's own button first ("Make it live again").
 *
 * From 640px up the buttons carry their full label and no icon (on a card narrower than 360px,
 * a short label with no icon, so three columns fit); under 640px they carry an icon and a short
 * label. The full label stays on as the accessible name. Labels never
 * wrap. Link QR opens the shared Link a QR dialog and, once linked, turns into See QR with no
 * reload; See QR opens Reusable QR with that QR highlighted. The event list has no guest
 * count, so Guests carries none.
 */
export function EventQuickActions({
  row,
  surface,
  layout,
  mode = "live",
  lead,
  menuItems = [],
  className = "",
}: {
  row: Booking;
  surface: Surface;
  /** "card" gives the buttons equal shares of a full-width row; "row" keeps them their own width. */
  layout: "card" | "row";
  mode?: "live" | "guests";
  lead?: ReactNode;
  menuItems?: ActionMenuItem[];
  className?: string;
}) {
  const share = useGalleryShare(row);
  const qrs = useQrByEvent();
  const note = useNote();
  const [linkOpen, setLinkOpen] = useState(false);
  const qr = qrs.qrFor(row._id);

  // Equal shares of the row on a card; their own width in a Dashboard row.
  const btn = () =>
    buttonClass({ variant: "secondary", size: "sm", className:
        layout === "card"
          ? "min-w-0 flex-1 gap-1.5 whitespace-nowrap px-2 font-semibold sm:@min-[360px]:px-2.5 @max-[359px]:flex-auto @max-[359px]:px-1.5"
          : "min-w-0 shrink-0 gap-1.5 whitespace-nowrap px-2 font-semibold sm:px-3",
    });

  const items: ActionMenuItem[] = [
    ...(mode === "live" && share.url ? [{ label: "Share on WhatsApp", icon: <IconWhatsApp size={15} />, onSelect: share.sendWhatsApp }] : []),
    ...menuItems,
  ];

  const guests = (
    <Link href={guestsHref(row._id)} onClick={() => track("guests", surface)} aria-label="Guests" className={btn()}>
      <IconUsers size={15} className="sm:hidden" />
      Guests
    </Link>
  );

  return (
    <div className={`flex items-center gap-2 ${layout === "card" ? "" : "shrink-0"} ${className}`}>
      {lead}
      {mode === "live" ? (
        <>
          {share.url && (
            <button
              type="button"
              aria-label="Copy link"
              className={btn()}
              onClick={async () => {
                track("copy_link", surface);
                if (await share.copy()) note.show("Link copied");
              }}
            >
              <IconLink size={15} className="sm:hidden" />
              <span className="sm:hidden sm:@max-[359px]:inline">Link</span>
              <span className="hidden sm:inline sm:@max-[359px]:hidden">Copy link</span>
            </button>
          )}
          {qr ? (
            <Link href={seeQrHref(qr.unique_id)} onClick={() => track("see_qr", surface)} aria-label="See QR" className={btn()}>
              <IconQrCode size={15} className="sm:hidden" />
              <span className="sm:hidden sm:@max-[359px]:inline">QR</span>
              <span className="hidden sm:inline sm:@max-[359px]:hidden">See QR</span>
            </Link>
          ) : (
            <button
              type="button"
              aria-label="Link QR"
              aria-busy={!qrs.ready}
              disabled={!qrs.ready}
              className={btn()}
              onClick={() => {
                track("link_qr", surface);
                setLinkOpen(true);
              }}
            >
              <IconQrCode size={15} className="sm:hidden" />
              <span className="sm:hidden sm:@max-[359px]:inline">QR</span>
              <span className="hidden sm:inline sm:@max-[359px]:hidden">Link QR</span>
            </button>
          )}
          {guests}
        </>
      ) : (
        guests
      )}
      <ActionMenu items={items} placement={layout === "card" ? "above" : "below"} size="sm" buttonClassName="w-9 px-0" />

      {linkOpen && (
        <LinkQrDialog
          bookingId={row._id}
          eventName={row.name}
          onClose={() => setLinkOpen(false)}
          onLinked={(picked) => {
            qrs.markLinked(picked, row._id, row.name);
            setLinkOpen(false);
            note.show("QR linked");
          }}
        />
      )}
      {note.node}
    </div>
  );
}
