"use client";

import type { GalleryProcessingStatus } from "@/lib/types";
import { processingChipHint, processingChipLabel } from "@/lib/gallery-processing";
import { IconScanFace } from "./icons";

/**
 * Top right of the event, beside the Live pill: while the AI is still reading
 * the photos (so Guests cannot find theirs yet), a small amber chip says so,
 * with the rough time left. Gone once the gallery is ready. Informative only,
 * never a control.
 *
 * The status is read when the event opens and after each upload — never on a
 * timer — so the time is "as of the last read", shown against the moment it
 * should be ready (it turns into "Almost ready" rather than repeating a stale
 * figure). A page refresh brings the latest.
 */
export function GalleryStatusChip({ status }: { status: GalleryProcessingStatus }) {
  const label = processingChipLabel(status);
  return (
    <span
      role="status"
      title={processingChipHint(status)}
      className="inline-flex max-w-[260px] items-center gap-1.5 rounded-full border px-3 py-1.5 text-[12.5px] font-semibold"
      style={{
        background: "var(--color-brand-warning-soft)",
        borderColor: "var(--color-brand-warning-border)",
        color: "var(--color-brand-ink)",
      }}
    >
      <IconScanFace size={14} className="shrink-0 text-[var(--color-brand-warning)]" />
      <span className="truncate">{label}</span>
    </span>
  );
}
