"use client";

import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { batchTierLabel, type UploadBatchSummary } from "@/lib/r2-upload/upload-queue";

/**
 * Asked when a studio stops an upload that has more uploads queued behind it:
 * should the next one start, or should everything stop?
 *
 * Shown only when something is queued — with nothing behind it, Stop behaves
 * exactly as it always has. Built on `Modal`, so it is a full-screen sheet on a
 * phone (buttons stacked, full width, thumb-reachable) and a small centred card
 * on a computer. Escape, the X and "Keep uploading" all mean "don't stop".
 */
export function StopUploadDialog({
  open,
  current,
  pending,
  onStopAndStartNext,
  onStopAll,
  onKeepUploading,
}: {
  open: boolean;
  /** The batch that would stop. Null during a hand-over between batches. */
  current: UploadBatchSummary | null;
  /** Batches waiting behind it, in order. */
  pending: UploadBatchSummary[];
  onStopAndStartNext: () => void;
  onStopAll: () => void;
  onKeepUploading: () => void;
}) {
  const next = pending[0] ?? null;
  const shown = pending.slice(0, 4);
  const hidden = pending.length - shown.length;

  return (
    <Modal
      open={open && next !== null}
      onClose={onKeepUploading}
      title="Stop this upload?"
      size="md"
      footer={
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end sm:gap-2.5">
          <Button
            variant="secondary"
            size="touch"
            className="w-full whitespace-nowrap sm:mr-auto sm:h-10 sm:w-auto"
            onClick={onKeepUploading}
          >
            Keep uploading
          </Button>
          <Button variant="danger" size="touch" className="w-full whitespace-nowrap sm:h-10 sm:w-auto" onClick={onStopAll}>
            Stop all uploads
          </Button>
          <Button size="touch" className="w-full whitespace-nowrap sm:h-10 sm:w-auto" onClick={onStopAndStartNext}>
            Stop and start next
          </Button>
        </div>
      }
    >
      <p className="text-sm leading-relaxed text-[var(--color-brand-muted)]">
        {current ? (
          <>
            <strong className="text-[var(--color-brand-ink)]">{current.label}</strong> stops once the photos already
            in flight finish. Photos that made it stay in the gallery.
          </>
        ) : (
          <>The upload stops once the photos already in flight finish. Photos that made it stay in the gallery.</>
        )}
      </p>

      {next && (
        <div className="mt-4 overflow-hidden rounded-card border border-[var(--color-brand-border)] bg-white">
          <p className="border-b border-[var(--color-brand-border)] px-3.5 py-2 text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
            {pending.length === 1 ? "1 upload queued" : `${pending.length.toLocaleString("en-IN")} uploads queued`}
          </p>
          <ol>
            {shown.map((b, i) => (
              <li
                key={b.id}
                className="flex items-center gap-3 border-b border-[var(--color-brand-border)] px-3.5 py-2.5 last:border-b-0"
              >
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--color-brand-bg)] text-[11px] font-bold tabular-nums text-[var(--color-brand-muted)]">
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-[var(--color-brand-ink)]">
                  {b.label}
                </span>
                <span className="shrink-0 text-[12.5px] tabular-nums text-[var(--color-brand-muted)]">
                  {b.photoCount.toLocaleString("en-IN")} · {batchTierLabel(b.variant)}
                </span>
              </li>
            ))}
          </ol>
          {hidden > 0 && (
            <p className="border-t border-[var(--color-brand-border)] px-3.5 py-2 text-[12px] text-[var(--color-brand-muted)]">
              +{hidden.toLocaleString("en-IN")} more
            </p>
          )}
        </div>
      )}

      <p className="mt-4 text-[13px] leading-relaxed text-[var(--color-brand-muted)]">
        <strong className="text-[var(--color-brand-ink)]">Stop and start next</strong> moves straight on to{" "}
        {next ? <>“{next.label}”</> : "the next upload"}.{" "}
        <strong className="text-[var(--color-brand-ink)]">Stop all uploads</strong> also clears the queue.
      </p>
    </Modal>
  );
}
