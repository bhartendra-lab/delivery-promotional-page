"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { deleteQr, generateQrCode, getAllQrCodes, unlinkQr } from "@/lib/api";
import type { QrCenter } from "@/lib/api";
import type { AssignedEventSummary, QrCode } from "@/lib/types";
import { QrColorPicker } from "@/components/dashboard/reusable-qr/QrColorPicker";
import { QrRow } from "@/components/dashboard/reusable-qr/QrRow";
import { QrRowSkeleton } from "@/components/dashboard/reusable-qr/QrRowSkeleton";
import { IconQrCode, IconPlus } from "@/components/ui/icons";
import { flashElement } from "@/lib/flash";
import { Button } from "@/components/ui/Button";

/**
 * Reusable QR dashboard tab. Studios print one QR per stand and re-point it at
 * whichever event is currently live, instead of reprinting for every booking:
 * make a colour-picked QR, see all of them as rows of one card, link or relink
 * each to a live event, and delete with a typed confirm.
 */
export default function ReusableQrPage() {
  const [qrs, setQrs] = useState<QrCode[] | null>(null);
  const [qrLimit, setQrLimit] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [generateOpen, setGenerateOpen] = useState(false);

  // Local toast — copied verbatim from `useBookingLifecycle`'s pattern rather
  // than inventing a new one.
  const [toast, setToast] = useState<{ message: string; type: "success" | "error" } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = useCallback((message: string, type: "success" | "error" = "success") => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ message, type });
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getAllQrCodes();
      setQrs(res.qrs);
      setQrLimit(res.qr_limit);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load your QR codes");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetch-then-setState is the documented React pattern for effects
    void reload();
  }, [reload]);

  // Generate: prepend the new QR (newest-first, matching the backend sort) so it
  // appears immediately. Rethrows so the picker can show an inline error (e.g.
  // the hard 400 cap) without losing the picked colour.
  const handleGenerate = useCallback(
    async (colorCode: string, center: QrCenter) => {
      const { qr } = await generateQrCode(colorCode, center);
      setQrs((prev) => (prev ? [qr, ...prev] : [qr]));
      notify("QR created. Link it to a live event whenever you're ready.");
    },
    [notify],
  );

  const handleLinked = useCallback(
    (qrUniqueId: string, assigned: AssignedEventSummary) => {
      setQrs((prev) =>
        prev
          ? prev.map((q) =>
              q.unique_id === qrUniqueId
                ? { ...q, assigned_event: assigned }
                : // The QR this event held before (a replace link) is free now.
                  q.assigned_event?.booking_id === assigned.booking_id
                  ? { ...q, assigned_event: null }
                  : q,
            )
          : prev,
      );
      notify(`QR now points at ${assigned.name}.`);
    },
    [notify],
  );

  const handleUnlink = useCallback(
    async (qr: QrCode) => {
      try {
        await unlinkQr(qr.unique_id);
        setQrs((prev) =>
          prev ? prev.map((q) => (q.unique_id === qr.unique_id ? { ...q, assigned_event: null } : q)) : prev,
        );
        notify("QR unlinked.");
      } catch (err) {
        notify(err instanceof Error ? err.message : "Couldn't unlink the QR", "error");
        throw err; // keep the inline confirm open for a retry
      }
    },
    [notify],
  );

  const handleDelete = useCallback(
    async (qr: QrCode) => {
      try {
        await deleteQr(qr.unique_id);
        setQrs((prev) => (prev ? prev.filter((q) => q.unique_id !== qr.unique_id) : prev));
        notify("QR deleted.");
      } catch (err) {
        notify(err instanceof Error ? err.message : "Could not delete the QR", "error");
        throw err; // keep the confirm modal open for a retry
      }
    },
    [notify],
  );

  const isEmpty = !loading && qrs != null && qrs.length === 0;

  // ?highlight=<qrId>, from "See QR" on an event: scroll that row into view and highlight it
  // for about 2s, then drop the parameter so a refresh does not repeat it. A QR that is not in
  // the list (deleted since) is just dropped too.
  const highlightDone = useRef(false);
  useEffect(() => {
    if (highlightDone.current || !qrs) return;
    const id = new URLSearchParams(window.location.search).get("highlight");
    if (!id) return;
    highlightDone.current = true;
    const url = new URL(window.location.href);
    url.searchParams.delete("highlight");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    // After the rows have painted.
    requestAnimationFrame(() => flashElement(document.querySelector<HTMLElement>(`[data-qr-id="${CSS.escape(id)}"]`)));
  }, [qrs]);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6 sm:py-10">
      <section className="dash-rise flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="type-page-title">Reusable QR</h1>
          <p className="type-body mt-1.5 max-w-xl">
            Print one QR for a stand or sign, then point it at whichever event is on. No reprinting between bookings.
          </p>
        </div>
        <Button type="button" onClick={() => setGenerateOpen(true)} className="shrink-0">
          <IconPlus />
          New QR
        </Button>
      </section>

      {generateOpen && (
        <QrColorPicker
          qrs={qrs ?? []}
          qrLimit={qrLimit}
          onGenerate={handleGenerate}
          onClose={() => setGenerateOpen(false)}
        />
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-field border border-[var(--color-brand-danger)]/30 bg-[var(--color-brand-danger-soft)] px-4 py-3 text-sm text-[var(--color-brand-danger)]"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void reload()}
            className="brand-focus shrink-0 font-semibold underline"
          >
            Retry
          </button>
        </div>
      )}

      <section>
        {loading && !qrs ? (
          <QrRowSkeleton />
        ) : isEmpty ? (
          <EmptyState onGenerate={() => setGenerateOpen(true)} />
        ) : (
          qrs &&
          qrs.length > 0 && (
            <ul className="divide-y divide-[var(--color-brand-border)] rounded-card border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)]">
              {qrs.map((qr) => (
                <QrRow key={qr.unique_id} qr={qr} allQrs={qrs} onLinked={handleLinked} onUnlink={handleUnlink} onDelete={handleDelete} notify={notify} />
              ))}
            </ul>
          )
        )}
      </section>

      {toast && (
        <div className="pointer-events-none fixed inset-x-0 top-6 z-(--layer-toast) flex justify-center px-4">
          <div
            className={`toast-rise pointer-events-auto inline-flex items-center gap-2 rounded-field px-4 py-2.5 text-[13px] font-semibold text-white shadow-float ${
              toast.type === "error" ? "bg-[var(--color-brand-danger)]" : "bg-[var(--color-brand-success)]"
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}
    </div>
  );
}

function EmptyState({ onGenerate }: { onGenerate: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center gap-4 rounded-card border border-dashed border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] px-6 py-12 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-field bg-[var(--color-brand-bg)] text-[var(--color-brand-muted)]">
        <IconQrCode size={28} />
      </div>
      <div className="space-y-1">
        <p className="text-lg font-bold text-[var(--color-brand-ink)]">No QR codes yet</p>
        <p className="max-w-sm text-sm text-[var(--color-brand-muted)]">
          Make your first reusable QR, pick a colour, then print it once and point it at each live
          event.
        </p>
      </div>
      <Button
        type="button"
        onClick={onGenerate}
        className="px-5"
      >
        <IconPlus />
        New QR
      </Button>
    </div>
  );
}

