"use client";

import { useCallback, useSyncExternalStore } from "react";
import { getAllQrCodes } from "@/lib/api";
import type { QrCode } from "@/lib/types";

/**
 * Which reusable QR (if any) points at which event, for the cards and rows that
 * show "Link QR" or "See QR". The event list does not carry it, so it comes
 * from the studio's QR list (the same request the Reusable QR page makes), once
 * for every card on the page. Linking from a card patches it in place, so the
 * button turns into "See QR" without a reload.
 */

type Snapshot = { qrs: QrCode[] | null; failed: boolean };

let state: Snapshot = { qrs: null, failed: false };
let fetchedAt = 0;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();
const STALE_MS = 10_000;

function emit(next: Snapshot) {
  state = next;
  listeners.forEach((l) => l());
}

function refresh() {
  if (inflight) return;
  inflight = getAllQrCodes()
    .then((res) => {
      fetchedAt = Date.now();
      emit({ qrs: res.qrs, failed: false });
    })
    .catch(() => {
      // Keep what we had; with nothing, the buttons read "Link QR" and the dialog says why it cannot load.
      emit({ qrs: state.qrs, failed: true });
    })
    .finally(() => {
      inflight = null;
    });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // A page that mounts after the QRs changed elsewhere (the event page, the QR page) sees them fresh.
  if (!state.qrs || Date.now() - fetchedAt > STALE_MS) refresh();
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => state;
const getServerSnapshot = (): Snapshot => ({ qrs: null, failed: false });

export function useQrByEvent() {
  const snap = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  /** The QR pointing at this event, if there is one. */
  const qrFor = useCallback((bookingId: string) => snap.qrs?.find((q) => q.assigned_event?.booking_id === bookingId), [snap.qrs]);

  /** After linking `qr` to an event: that QR points here now, and the one this event held before is free. */
  const markLinked = useCallback((qr: QrCode, bookingId: string, eventName: string) => {
    // The picked QR may still say it points at the event it was moved from: say where it points now.
    const assigned = { booking_id: bookingId, delivery_landing_page_id: "", name: eventName };
    emit({
      failed: false,
      qrs: (state.qrs ?? [qr]).map((q) =>
        q.unique_id === qr.unique_id ? { ...q, assigned_event: assigned } : q.assigned_event?.booking_id === bookingId ? { ...q, assigned_event: null } : q,
      ),
    });
  }, []);

  return {
    /** False until the first answer (or failure) arrives. */
    ready: snap.qrs !== null || snap.failed,
    /** True when the studio has no QR at all (known only once loaded). */
    none: snap.qrs !== null && snap.qrs.length === 0,
    qrFor,
    markLinked,
  };
}
