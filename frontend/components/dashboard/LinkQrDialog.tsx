"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getAllQrCodes, linkQr } from "@/lib/api";
import type { QrCode } from "@/lib/types";
import { Modal } from "@/components/ui/Modal";
import { Button, buttonClass } from "@/components/ui/Button";

/** Live means a guest scanning it right now reaches that event's gallery. */
function isLive(qr: QrCode): boolean {
  return qr.assigned_event?.is_active !== false && qr.assigned_event?.gallery_publish_status !== "archived";
}

/**
 * The Link a QR dialog, shared by the event page's Share view, the Events
 * cards and the Dashboard's Recent events rows.
 *
 * The rules, from the backend (assignQR): a QR points at one event, so linking
 * one MOVES it off the event it was on (after a confirm that names that event),
 * and an event holds one QR, so "Use a different QR" sends `replace: true`.
 * A studio with no QR is sent to Reusable QR with a "Create a QR" button.
 */
/*
 * The studio's QRs, to link one to this event. Free QRs first. Picking one in
 * use elsewhere asks first, naming that event, because the move is what every
 * printed copy of it will do from then on.
 */
export function LinkQrDialog({
  bookingId,
  eventName,
  currentQrId,
  onClose,
  onLinked,
}: {
  bookingId: string;
  eventName: string;
  /** The QR this event holds now, when it holds one: the dialog then replaces it. */
  currentQrId?: string;
  onClose: () => void;
  onLinked: (qr: QrCode) => void;
}) {
  const [qrs, setQrs] = useState<QrCode[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState<QrCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getAllQrCodes()
      .then((res) => {
        if (!alive) return;
        const others = res.qrs.filter((q) => q.unique_id !== currentQrId);
        // Free ones first: picking one moves nothing.
        setQrs([...others.filter((q) => !q.assigned_event), ...others.filter((q) => q.assigned_event)]);
      })
      .catch((e) => alive && setLoadError(e instanceof Error ? e.message : "Couldn't load your QR codes"));
    return () => {
      alive = false;
    };
  }, [currentQrId]);

  async function link(qr: QrCode) {
    setBusy(true);
    setError(null);
    try {
      // `replace` frees this event's current QR in the same request.
      await linkQr(qr.unique_id, bookingId, { replace: Boolean(currentQrId) });
      onLinked(qr);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't link the QR. Try again.");
      setBusy(false);
    }
  }

  const otherEvent = pending?.assigned_event;

  return (
    <Modal
      open
      onClose={busy ? () => {} : onClose}
      title={currentQrId ? "Use a different QR" : "Link a QR"}
      subtitle={eventName}
      size="md"
      footer={
        pending ? (
          <div
            className={`flex flex-col gap-3 rounded-field border px-3.5 py-3 text-[13px] ${
              otherEvent && isLive(pending)
                ? "border-[var(--color-brand-warning-border)] bg-[var(--color-brand-warning-soft)] text-[var(--color-brand-ink)]"
                : "border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] text-[var(--color-brand-ink)]"
            }`}
          >
            <p>
              {otherEvent ? (
                <>
                  Move this QR from <span className="font-semibold">{otherEvent.name}</span> to{" "}
                  <span className="font-semibold">{eventName}</span>? From now on, scanning it, printed copies included,
                  opens {eventName}. {otherEvent.name} will have no QR.
                  {isLive(pending) && (
                    <span className="font-semibold"> {otherEvent.name} is still live, so guests there may still be scanning it.</span>
                  )}
                </>
              ) : (
                <>Use this QR for {eventName} instead?</>
              )}
              {currentQrId && (
                <> This event&apos;s current QR will be unlinked, and printed copies of it will show &ldquo;not linked&rdquo;.</>
              )}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setPending(null)}
                className="brand-focus inline-flex h-9 items-center rounded-field px-3 text-[12.5px] font-semibold text-[var(--color-brand-muted)] hover:text-[var(--color-brand-ink)] disabled:opacity-50"
              >
                Cancel
              </button>
              <Button size="sm"
                type="button"
                disabled={busy}
                onClick={() => void link(pending)}
                className="px-4"
              >
                {busy ? "Saving…" : otherEvent ? "Move QR" : "Use this QR"}
              </Button>
            </div>
          </div>
        ) : undefined
      }
    >
      {loadError && <p className="text-[13px] text-[var(--color-brand-danger)]">{loadError}</p>}
      {!loadError && !qrs && <p className="text-[13px] text-[var(--color-brand-muted)]">Loading your QR codes…</p>}
      {qrs && qrs.length === 0 && (
        <div className="flex flex-col items-start gap-2 text-[13px] text-[var(--color-brand-body)]">
          <p>{currentQrId ? "You have no other QR codes." : "You don't have a QR code yet."}</p>
          <Link href="/dashboard/reusable-qr" onClick={onClose} className={buttonClass({ variant: "primary", size: "md" })}>
            Create a QR
          </Link>
        </div>
      )}
      {qrs && qrs.length > 0 && (
        <ul className="divide-y divide-[var(--color-brand-border)] overflow-hidden rounded-field border border-[var(--color-brand-border)]">
          {qrs.map((qr) => {
            const ev = qr.assigned_event;
            const selected = pending?.unique_id === qr.unique_id;
            return (
              <li key={qr.unique_id}>
                <button
                  type="button"
                  disabled={busy}
                  aria-pressed={selected}
                  onClick={() => {
                    setError(null);
                    // Straight through only when nothing moves: a free QR on an
                    // event that has none. Anything else names what changes.
                    if (ev || currentQrId) setPending(qr);
                    else void link(qr);
                  }}
                  className={`brand-focus flex w-full items-center gap-3 px-3 py-2.5 text-left disabled:opacity-60 ${
                    selected ? "bg-[var(--color-brand-terracotta-soft)]" : "hover:bg-[var(--color-brand-hover)]"
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={qr.qr_image_url} alt="" className="h-11 w-11 shrink-0 rounded border border-[var(--color-brand-border)] bg-white object-contain p-0.5" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-[var(--color-brand-ink)]">
                      {ev ? `Linked to ${ev.name}` : "Not linked"}
                    </span>
                    <span className="block text-[13px] text-[var(--color-brand-body-strong)]">
                      {ev ? (isLive(qr) ? "Live event · picking it moves the QR" : "Event not live · picking it moves the QR") : "Free to use"}
                    </span>
                  </span>
                  <span className="shrink-0 text-[12.5px] font-semibold text-[var(--color-brand-terracotta-deep)]">{ev ? "Move here" : "Link"}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-3 text-[12.5px] text-[var(--color-brand-danger)]">
          {error}
        </p>
      )}
    </Modal>
  );
}
