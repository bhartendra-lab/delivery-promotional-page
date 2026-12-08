"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { PhotoCap } from "@/lib/billing-types";
import { photoCapNearlyFull, photoCapWeight4k } from "@/lib/photo-cap";
import { Button } from "@/components/ui/Button";

const fmt = (n: number) => n.toLocaleString("en-IN");
const PANEL_WIDTH = 300;
const PANEL_MARGIN = 8;

/**
 * The upload limit for this event (pay per event only), as a small meter at
 * the bottom of the folders rail, and the panel behind it. The panel answers
 * the question studios phone about: "I have 3,900 photos and a 5,000 limit, so
 * why can't I add 1,000?" Two rules explain it and both are said here: deleting
 * a photo does not give its upload back, and a 4K photo uses more than one
 * upload. "Get more" shows when the event is nearly full and opens the same
 * add-capacity dialog the panel's button does.
 */
export function UploadsMeter({ cap, onAddCapacity, className = "" }: { cap: PhotoCap; onAddCapacity: () => void; className?: string }) {
  /** Where the panel sits, measured from the meter when it opens. Null: closed. */
  const [pos, setPos] = useState<{ bottom: number; left: number } | null>(null);
  const open = pos !== null;
  const setOpen = (next: boolean | ((v: boolean) => boolean)) => {
    const want = typeof next === "function" ? next(open) : next;
    if (!want) return setPos(null);
    const r = buttonRef.current?.getBoundingClientRect();
    if (!r) return;
    // Fixed to the viewport, beside the meter when there is room (the rail is narrow and
    // clips overflow), else above it. Bottom-aligned so it never runs off the screen.
    const beside = r.right + PANEL_MARGIN + PANEL_WIDTH <= window.innerWidth - PANEL_MARGIN;
    const left = beside ? r.right + PANEL_MARGIN : Math.max(PANEL_MARGIN, Math.min(r.left, window.innerWidth - PANEL_WIDTH - PANEL_MARGIN));
    setPos({ bottom: beside ? Math.max(PANEL_MARGIN, window.innerHeight - r.bottom) : window.innerHeight - r.top + 6, left });
  };
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!pos) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setPos(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPos(null);
    };
    // A snapshot position: close rather than drift when anything moves.
    const close = () => setPos(null);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pos]);

  const left = Math.max(0, cap.cap - cap.used);
  const weight4k = photoCapWeight4k(cap);
  const nearlyFull = photoCapNearlyFull(cap);
  const usedShare = cap.cap > 0 ? Math.min(100, (cap.used / cap.cap) * 100) : 100;

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Uploads: ${fmt(left)} left. Show how uploads are counted`}
        onClick={() => setOpen((v) => !v)}
        className="brand-focus block w-full rounded-field text-left"
      >
        <span className="flex items-baseline justify-between gap-2">
          <span className="text-[13px] font-semibold text-[var(--color-brand-ink)]">Uploads</span>
          <span
            className="text-[13px] font-semibold tabular-nums"
            style={{ color: nearlyFull ? "var(--color-brand-warning)" : "var(--color-brand-body-strong)" }}
          >
            {fmt(left)} left
          </span>
        </span>
        <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[var(--color-brand-track)]" aria-hidden>
          <span
            className="block h-full rounded-full"
            style={{ width: `${usedShare}%`, background: nearlyFull ? "var(--color-brand-warning)" : "var(--color-brand-terracotta)" }}
          />
        </span>
      </button>
      {nearlyFull && (
        <button
          type="button"
          onClick={onAddCapacity}
          className="brand-focus mt-2 text-[13px] font-bold text-[var(--color-brand-terracotta-deep)] underline-offset-2 hover:underline"
        >
          Get more
        </button>
      )}

      {pos && (
        <div
          id={panelId}
          role="dialog"
          aria-label="Upload limit"
          style={{ bottom: pos.bottom, left: pos.left, width: Math.min(PANEL_WIDTH, window.innerWidth - PANEL_MARGIN * 2) }}
          className="fixed z-(--layer-popover) rounded-menu border border-[var(--color-brand-border)] bg-white p-4 text-[13px] shadow-menu"
        >
          <p className="font-bold text-[var(--color-brand-ink)]">
            {fmt(cap.used)} of {fmt(cap.cap)} uploads used
          </p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--color-brand-border)]" aria-hidden>
            <div
              className="h-full rounded-full"
              style={{ width: `${usedShare}%`, background: nearlyFull ? "var(--color-brand-warning)" : "var(--color-brand-terracotta)" }}
            />
          </div>

          <dl className="mt-3 space-y-1.5 text-[var(--color-brand-body)]">
            {cap.in_event != null && <Row label="Photos in the gallery" value={fmt(cap.in_event)} />}
            {cap.deleted_units != null && cap.deleted_units > 0 && (
              <Row label="Deleted, still counted" value={`${fmt(cap.deleted_units)} uploads`} />
            )}
            <Row
              label="Left"
              value={`${fmt(left)} uploads`}
              strong
            />
          </dl>
          {weight4k > 1 && left > 0 && (
            <p className="mt-1 text-right text-[13px] text-[var(--color-brand-body-strong)]">
              About {fmt(Math.floor(left / weight4k))} photos in 4K
            </p>
          )}

          <ul className="mt-3 space-y-1 border-t border-[var(--color-brand-divider)] pt-3 text-[12px] leading-relaxed text-[var(--color-brand-muted)]">
            <li>Deleting a photo doesn&apos;t give its upload back.</li>
            {weight4k > 1 && <li>A 4K photo uses {weight4k} uploads. Other photos use 1.</li>}
          </ul>

          <Button variant="secondary" size="sm"
            type="button"
            onClick={() => {
              setOpen(false);
              onAddCapacity();
            }}
            className="mt-3 w-full"
          >
            Add more uploads
          </Button>
        </div>
      )}
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt>{label}</dt>
      <dd className={`tabular-nums ${strong ? "font-bold text-[var(--color-brand-ink)]" : ""}`}>{value}</dd>
    </div>
  );
}
