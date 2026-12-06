"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaItem } from "@/lib/types";
import { PhotoInfoTip } from "./PhotoInfoTip";
import { PhotoStage } from "@/components/viewer/PhotoStage";
import { gridSrc } from "@/lib/media-actions";
import { useImageWindow, useWindowSize } from "@/lib/use-image-window";
import { windowIndices, windowNeedsMore } from "@/lib/viewer-window";
import { useMediaQuery } from "@/lib/use-media-query";
import { IconChevronLeft, IconChevronRight, IconDownload, IconHeart, IconTrash, IconX, IconZoomIn, IconZoomOut } from "./icons";
import { useDialogLayer } from "@/components/ui/useDialogLayer";

const MIN_SCALE = 1;
const MAX_SCALE = 6;

/**
 * Full-screen preview overlay with wheel/trackpad-pinch zoom, drag-to-pan when
 * zoomed, prev/next through the folder, a per-image delete action, and
 * Escape/× to close. Matches the design language (dark warm scrim, terracotta
 * accents, flat surfaces).
 */
export function Lightbox({
  items,
  index,
  onIndexChange,
  onClose,
  onDelete,
  onDownload,
  hasMore = false,
  onLoadMore,
}: {
  items: MediaItem[];
  index: number;
  onIndexChange: (i: number) => void;
  onClose: () => void;
  /** Delete the previewed item. Omitted where delete isn't offered (Smart Selects). */
  onDelete?: (item: MediaItem) => void;
  /**
   * Save the previewed photo. Owned by the grid, not by this overlay, so the
   * button behaves exactly like the tile's: it offers the quality choice where
   * the photo has an unwatermarked copy, and saves straight away where it
   * doesn't. Single-photo downloads never go through the bulk pre-flight —
   * they are direct, work on every browser including iOS, and one 50 MB
   * original is never "too large for the device".
   */
  onDownload: (item: MediaItem) => void;
  /** More photos exist past the last loaded one (the grid's infinite scroll).
   *  While true, Next on the last photo loads the next page instead of
   *  wrapping to the first. */
  hasMore?: boolean;
  /** The grid's own page loader. */
  onLoadMore?: () => void;
}) {
  const [scale, setScale] = useState(1);
  const [tx, setTx] = useState(0);
  const [ty, setTy] = useState(0);
  const drag = useRef<{ x: number; y: number; tx: number; ty: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const item = items[index];
  const count = items.length;
  const reduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const canPage = hasMore && !!onLoadMore;
  /** The photo whose full copy has loaded. Zoom, pan and double-click wait
   *  for it: nobody zooms into the blurred thumbnail. */
  const [readyId, setReadyId] = useState<string | null>(null);
  const ready = !!item && readyId === item._id;
  /** Next was pressed on this photo, the last loaded one, while more exist. */
  const [waitingAt, setWaitingAt] = useState<number | null>(null);
  const waitingNext = waitingAt === index && canPage;

  const reset = useCallback(() => {
    setScale(1);
    setTx(0);
    setTy(0);
  }, []);

  const go = useCallback(
    (dir: number) => {
      if (count === 0) return;
      setWaitingAt(null);
      if (canPage) {
        // No wrap while the folder is only partly loaded.
        if (dir > 0 && index >= count - 1) {
          setWaitingAt(index);
          onLoadMore!();
          return;
        }
        if (dir < 0 && index === 0) return;
        onIndexChange(index + dir);
        reset();
        return;
      }
      const next = (index + dir + count) % count;
      onIndexChange(next);
      reset();
    },
    [index, count, onIndexChange, reset, canPage, onLoadMore],
  );

  // The page Next was waiting for has arrived (or the folder ended here).
  // Zoom is already reset: it was reset when this photo was reached.
  useEffect(() => {
    if (waitingAt !== index) return;
    if (count > index + 1) onIndexChange(index + 1);
    else if (!hasMore && count > 1) onIndexChange(0);
  }, [waitingAt, count, index, hasMore, onIndexChange]);

  /* ── the sliding window (viewer-window.ts): 5 ahead, 3 behind ── */
  const win = useWindowSize();
  useImageWindow(
    windowIndices(index, count, { ...win, wrap: !canPage }).map((i) => {
      const m = items[i];
      return { full: m.type === "video" ? null : m.url, thumb: gridSrc(m) };
    }),
  );
  const askedAt = useRef("");
  useEffect(() => {
    if (!onLoadMore || !windowNeedsMore(index, count, hasMore, win.ahead)) return;
    const at = `${count}:${index}`;
    if (askedAt.current === at) return;
    askedAt.current = at;
    onLoadMore();
  }, [index, count, hasMore, onLoadMore, win.ahead]);

  // Escape, Tab trap, scroll lock and focus come from the shared dialog
  // engine, so a confirm opened over the viewer takes Escape first.
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogLayer({ open: !!item, panelRef, onEscape: onClose, initialFocus: "keep-or-panel" });

  // Keyboard: arrows navigate, +/- zoom.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") {
        go(1);
      } else if (e.key === "ArrowLeft") {
        go(-1);
      } else if (!ready) {
        // Zoom waits for the full photo.
      } else if (e.key === "+" || e.key === "=") {
        setScale((s) => clamp(s * 1.4));
      } else if (e.key === "-") {
        setScale((s) => {
          const next = clamp(s / 1.4);
          if (next === 1) {
            setTx(0);
            setTy(0);
          }
          return next;
        });
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [go, ready]);

  const onWheel = useCallback((e: React.WheelEvent) => {
    if (!ready) return;
    // Trackpad pinch arrives as a wheel event with ctrlKey set; treat all
    // vertical wheel as zoom inside the stage.
    const factor = Math.exp(-e.deltaY * 0.0015);
    setScale((s) => {
      const next = clamp(s * factor);
      if (next === 1) {
        setTx(0);
        setTy(0);
      }
      return next;
    });
  }, [ready]);

  const onPointerDown = (e: React.PointerEvent) => {
    if (scale <= 1 || !ready) return;
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, tx, ty };
    setDragging(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    setTx(drag.current.tx + (e.clientX - drag.current.x));
    setTy(drag.current.ty + (e.clientY - drag.current.y));
  };
  const endDrag = () => {
    drag.current = null;
    setDragging(false);
  };

  if (!item) return null;

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Image preview"
      className="fixed inset-0 z-(--layer-viewer) flex flex-col outline-none"
      style={{ background: "rgba(42,34,24,0.92)" }}
    >
      {/* Top toolbar. `relative z-10` is load-bearing: the stage below is also
          positioned and comes later in DOM order, so at the default z-index it
          paints over anything overflowing this bar — which is exactly what the
          photo-details panel does. */}
      <div className="relative z-10 flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="text-[13px] font-semibold tabular-nums text-white/80">
            {index + 1} / {count.toLocaleString("en-IN")}
          </span>
          {(item.likes_count ?? 0) > 0 && (
            <span
              className="inline-flex items-center gap-1 text-[12.5px] font-semibold tabular-nums text-white/80"
              title={item.host_liked ? "Liked by the host" : "Liked by guests"}
            >
              <IconHeart
                size={13}
                filled={!!item.host_liked}
                style={item.host_liked ? { color: "var(--color-brand-terracotta)" } : undefined}
              />
              {(item.likes_count ?? 0).toLocaleString("en-IN")}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <ToolButton label="Zoom out" disabled={scale <= MIN_SCALE} onClick={() => setScale((s) => { const n = clamp(s / 1.4); if (n === 1) { setTx(0); setTy(0); } return n; })}>
            <IconZoomOut size={17} />
          </ToolButton>
          <span className="w-12 text-center text-[12px] font-semibold tabular-nums text-white/70">
            {Math.round(scale * 100)}%
          </span>
          <ToolButton label="Zoom in" disabled={scale >= MAX_SCALE || !ready} onClick={() => setScale((s) => clamp(s * 1.4))}>
            <IconZoomIn size={17} />
          </ToolButton>
          <span className="mx-1 h-5 w-px bg-white/20" />
          <PhotoInfoTip item={item} placement="toolbar" />
          <ToolButton label="Download photo" onClick={() => onDownload(item)}>
            <IconDownload size={16} />
          </ToolButton>
          {onDelete && (
            <ToolButton label="Delete photo" danger onClick={() => onDelete(item)}>
              <IconTrash size={16} />
            </ToolButton>
          )}
          <ToolButton label="Close preview" onClick={onClose}>
            <IconX size={18} />
          </ToolButton>
        </div>
      </div>

      {/* Stage */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden" onWheel={onWheel}>
        {(count > 1 || canPage) && (
          <button
            type="button"
            aria-label="Previous photo"
            onClick={() => go(-1)}
            className="absolute left-2 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition-[transform,background-color] duration-100 hover:bg-white/20 active:scale-95 active:bg-white/30 sm:left-5"
          >
            <IconChevronLeft size={22} />
          </button>
        )}

        {/* Two layers keyed by photo (PhotoStage): the blurred thumbnail at
            once, the full photo fading in over it. One reused <img> left the
            previous photo on screen under the new counter until the next one
            decoded. */}
        <div className="h-full w-full">
          <PhotoStage
            item={{ id: item._id, url: item.url, thumb: item.thumbnail_url || null, width: item.width, height: item.height }}
            reducedMotion={reduced}
            waiting={waitingNext}
            onReadyChange={(r) => setReadyId(r ? item._id : null)}
            renderFull={(p) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={p.src}
                alt=""
                draggable={false}
                onLoad={p.onLoad}
                onError={p.onError}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onDoubleClick={() => {
                  if (!p.ready) return;
                  if (scale > 1) reset();
                  else setScale(2.2);
                }}
                className="max-h-full max-w-full select-none object-contain"
                style={{
                  ...p.style,
                  transform: `translate(${tx}px, ${ty}px) scale(${scale})`,
                  transition: [dragging ? null : "transform 140ms ease-out", p.style.transition !== "none" ? p.style.transition : null].filter(Boolean).join(", ") || "none",
                  cursor: !p.ready ? "default" : scale > 1 ? (dragging ? "grabbing" : "grab") : "zoom-in",
                  touchAction: "none",
                }}
              />
            )}
          />
        </div>

        {(count > 1 || canPage) && (
          <button
            type="button"
            aria-label="Next photo"
            onClick={() => go(1)}
            className="absolute right-2 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-white transition-[transform,background-color] duration-100 hover:bg-white/20 active:scale-95 active:bg-white/30 sm:right-5"
          >
            <IconChevronRight size={22} />
          </button>
        )}
      </div>
    </div>
  );
}

function ToolButton({
  children,
  label,
  onClick,
  disabled,
  danger,
}: {
  children: React.ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-9 w-9 items-center justify-center rounded-field text-white transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
        danger ? "hover:bg-[var(--color-brand-danger)]" : "hover:bg-white/15"
      }`}
    >
      {children}
    </button>
  );
}

function clamp(s: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
}
