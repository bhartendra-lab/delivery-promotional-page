"use client";

import { useRef, useState } from "react";
import { IconUpload, IconDownload, IconX, IconMove, IconExpand, IconLock } from "./icons";
import { useTip } from "@/components/ui/Tip";
import { clamp, parsePosNums } from "./coverPosition";
import { downloadImage } from "@/lib/media-actions";
import { useDialogLayer } from "@/components/ui/useDialogLayer";

const RAW_RE =
  /\.(raw|cr2|cr3|nef|nrw|arw|srf|sr2|orf|rw2|dng|raf|3fr|kdc|mef|mrw|pef|ptx|r3d|rwl|srw|x3f|erf|fff|iiq)$/i;

/**
 * Cover banner, shown in every state but loading, including an event with no
 * photos yet: a cover never needs one. The cover is set by uploading a new
 * image (pushed through the upload engine → R2 url → `background_image`, never
 * a gallery photo); already uploaded photos get a "Set as cover photo" action
 * in the media grid itself.
 *
 * On a pay per event event the cover locks once it is set (`coverLocked`): the
 * image can no longer be changed, so "Change cover" goes and a small lock chip
 * says why. Reframing it stays allowed: only the image is locked.
 */
export function CoverBanner({
  coverUrl,
  coverPosition,
  busy,
  disabled,
  coverLocked = false,
  requestChip,
  decisionLine,
  onRequestChange,
  onSetFromFile,
  onSavePosition,
}: {
  coverUrl?: string;
  /** Saved cover focal point (CSS object-position), e.g. "50% 35%". */
  coverPosition?: string;
  busy: boolean;
  disabled: boolean;
  /** The image can no longer be changed (pay per event, once set). */
  coverLocked?: boolean;
  /** Next to the lock: "ask" shows Request change, "waiting" shows Change requested. */
  requestChip?: { kind: "ask" } | { kind: "waiting"; label: string; title: string };
  /** The last decision on a cover request, when there is one. */
  decisionLine?: string | null;
  onRequestChange?: () => void;
  onSetFromFile: (file: File) => void | Promise<void>;
  onSavePosition: (position: string) => void | Promise<void>;
}) {
  const [repositioning, setRepositioning] = useState(false);
  const [dragPos, setDragPos] = useState("50% 50%");
  const [fullscreen, setFullscreen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; bx: number; by: number } | null>(null);
  const filled = !!coverUrl;

  const shownPos = repositioning ? dragPos : coverPosition || "center";

  const startReposition = () => {
    setDragPos(parsePos(coverPosition));
    setRepositioning(true);
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (!repositioning) return;
    const [bx, by] = parsePosNums(dragPos);
    dragRef.current = { x: e.clientX, y: e.clientY, bx, by };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!repositioning || !dragRef.current || !bannerRef.current) return;
    const rect = bannerRef.current.getBoundingClientRect();
    // Drag the image: moving right reveals the left edge → x% decreases.
    const nx = clamp(dragRef.current.bx - ((e.clientX - dragRef.current.x) / rect.width) * 100);
    const ny = clamp(dragRef.current.by - ((e.clientY - dragRef.current.y) / rect.height) * 100);
    setDragPos(`${nx.toFixed(1)}% ${ny.toFixed(1)}%`);
  };
  const onPointerUp = () => {
    dragRef.current = null;
  };

  function handleDownload() {
    if (!coverUrl) return;
    void downloadImage(coverUrl, "cover");
  }

  return (
    <>
      <div
        ref={bannerRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        className={`group relative h-40 w-full shrink-0 overflow-hidden sm:h-52 md:h-60 ${repositioning ? "cursor-grab touch-none select-none active:cursor-grabbing" : ""}`}
        style={{
          ...(filled
            ? { backgroundImage: `url(${coverUrl})`, backgroundSize: "cover", backgroundPosition: shownPos }
            : {
                backgroundImage:
                  "repeating-linear-gradient(45deg, #C9AFA0 0 18px, #9E8475 18px 36px)",
              }),
        }}
      >
        <div
          className="pointer-events-none absolute inset-0"
          style={{ background: "linear-gradient(to bottom, rgba(42,34,24,0) 45%, rgba(42,34,24,0.4) 100%)" }}
        />

        {repositioning ? (
          <>
            {/* Hint — centered over the image, a subtle scrim behind the text
                only (Notion layout), not a full bottom bar. */}
            <div className="pointer-events-none absolute inset-x-0 top-1/2 z-20 flex -translate-y-1/2 justify-center px-4">
              <span className="rounded-md bg-[rgba(42,34,24,0.55)] px-3 py-1.5 text-center text-[12.5px] font-semibold text-white backdrop-blur-sm">
                Drag the photo to choose what guests see
              </span>
            </div>

            {/* Actions — top-right, same corner as the hover cluster below.
                Stop pointer-down here so it doesn't reach the banner's drag
                handler and start a drag from the controls themselves. */}
            <div
              onPointerDown={(e) => e.stopPropagation()}
              className="absolute right-4 top-4 z-30 flex shrink-0 items-center gap-2 sm:right-6"
            >
              <button
                type="button"
                onClick={() => setRepositioning(false)}
                className="brand-focus cursor-pointer rounded-md bg-white/15 px-3 py-1.5 text-[12.5px] font-semibold text-white backdrop-blur-sm hover:bg-white/25"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  void onSavePosition(dragPos);
                  setRepositioning(false);
                }}
                className="brand-focus cursor-pointer rounded-md bg-white px-3 py-1.5 text-[12.5px] font-semibold text-[var(--color-brand-ink)] hover:bg-white/90"
              >
                Save position
              </button>
            </div>
          </>
        ) : filled ? (
          <>
          {coverLocked && (
            <div className="absolute left-4 top-4 z-20 flex flex-wrap items-center gap-2 sm:left-6">
              <CoverLockChip />
              {requestChip?.kind === "ask" && onRequestChange && (
                <button
                  type="button"
                  onClick={onRequestChange}
                  className="brand-focus inline-flex items-center rounded-md border border-[var(--color-brand-border)] bg-white/90 px-2 py-1 text-[12px] font-semibold text-[var(--color-brand-terracotta-deep)] shadow-raised backdrop-blur-sm hover:bg-white"
                >
                  Request change
                </button>
              )}
              {requestChip?.kind === "waiting" && (
                <span
                  title={requestChip.title}
                  className="inline-flex items-center rounded-md border border-[var(--color-brand-border)] bg-[var(--color-brand-terracotta-soft)]/95 px-2 py-1 text-[12px] font-semibold text-[var(--color-brand-terracotta-deep)] backdrop-blur-sm"
                >
                  {requestChip.label}
                </span>
              )}
              {decisionLine && requestChip?.kind === "ask" && (
                <span className="max-w-[260px] truncate rounded-md bg-white/90 px-2 py-1 text-[12px] text-[var(--color-brand-body)] backdrop-blur-sm" title={decisionLine}>
                  {decisionLine}
                </span>
              )}
            </div>
          )}
          {/* Hover cluster — hidden at rest, revealed on hover/focus. Always
              shown on touch screens, which have no hover to reveal it. */}
          <div className="absolute right-4 top-4 z-20 flex items-center divide-x divide-[var(--color-brand-border)] overflow-hidden rounded-md border border-[var(--color-brand-border)] bg-white/90 opacity-0 shadow-raised backdrop-blur-sm transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 sm:right-6 [@media(hover:none)]:opacity-100">
            {!coverLocked && (
              <CoverActionButton
                onClick={() => fileRef.current?.click()}
                disabled={disabled || busy}
                busy={busy}
                label="Change cover"
                icon={<IconUpload size={14} />}
              />
            )}
            <CoverActionButton
              onClick={startReposition}
              disabled={disabled || busy}
              label="Reposition"
              icon={<IconMove size={14} />}
            />
            <CoverActionButton
              onClick={handleDownload}
              disabled={disabled || busy}
              label="Download"
              icon={<IconDownload size={14} />}
            />
            <CoverActionButton
              onClick={() => setFullscreen(true)}
              disabled={disabled}
              label="Fullscreen"
              icon={<IconExpand size={14} />}
            />
          </div>
          </>
        ) : (
          /* Empty state — nothing to hover over, so the CTA stays visible. */
          <div className="absolute right-4 top-4 sm:right-6">
            <button
              type="button"
              disabled={disabled || busy}
              onClick={() => fileRef.current?.click()}
              className="brand-focus inline-flex items-center gap-1.5 rounded-md border border-[var(--color-brand-border)] bg-white/90 px-3 py-1.5 text-[12.5px] font-semibold text-[var(--color-brand-ink)] backdrop-blur-sm hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
            >
              {busy ? (
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-[2px] border-[var(--color-brand-border)] border-t-[var(--color-brand-terracotta)]" />
              ) : (
                <IconUpload size={14} className="text-[var(--color-brand-muted)]" />
              )}
              Add cover photo
            </button>
          </div>
        )}

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file && !RAW_RE.test(file.name)) void onSetFromFile(file);
          }}
        />
      </div>

      {fullscreen && coverUrl && (
        <FullscreenPreview url={coverUrl} onClose={() => setFullscreen(false)} />
      )}
    </>
  );
}

/**
 * "Locked", top-left of a cover that can no longer be changed. Always visible
 * (unlike the hover cluster opposite), because it is the answer to "where did
 * Change cover go?", and it explains itself on hover, focus and tap.
 */
function CoverLockChip() {
  const { anchorProps, tip } = useTip<HTMLButtonElement>(
    "The cover can't be changed once it is set on pay per event plans.",
  );
  return (
    <>
      <button
        type="button"
        {...anchorProps}
        aria-label="Cover locked"
        className="brand-focus inline-flex cursor-help items-center gap-1.5 rounded-md border border-[var(--color-brand-border)] bg-white/90 px-2 py-1 text-[12px] font-semibold text-[var(--color-brand-ink)] shadow-raised backdrop-blur-sm"
      >
        <IconLock size={12} className="text-[var(--color-brand-muted)]" />
        Locked
      </button>
      {tip}
    </>
  );
}

/** One icon action inside the hover cluster / Notion-style corner control. */
function CoverActionButton({
  onClick,
  disabled,
  busy,
  label,
  icon,
}: {
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  label: string;
  icon: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="brand-focus flex h-8 w-8 items-center justify-center text-[var(--color-brand-muted)] transition-colors hover:bg-[var(--color-brand-bg)] hover:text-[var(--color-brand-ink)] disabled:cursor-not-allowed disabled:opacity-50"
    >
      {busy ? (
        <span className="h-3.5 w-3.5 animate-spin rounded-full border-[2px] border-[var(--color-brand-border)] border-t-[var(--color-brand-terracotta)]" />
      ) : (
        icon
      )}
    </button>
  );
}

/** Minimal full-screen preview of the cover — Escape or scrim click closes it. */
function FullscreenPreview({ url, onClose }: { url: string; onClose: () => void }) {
  // Shared dialog engine: Escape, scroll lock, focus in and back out.
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogLayer({ open: true, panelRef, onEscape: onClose, initialFocus: "keep-or-panel" });

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Cover preview"
      className="fixed inset-0 z-[200] flex items-center justify-center p-6 outline-none"
      style={{ background: "rgba(42,34,24,0.9)" }}
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close preview"
        className="brand-focus absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
      >
        <IconX size={18} />
      </button>
      <img
        src={url}
        alt="Cover photo, full size"
        className="max-h-full max-w-full rounded-field object-contain shadow-[0_20px_60px_rgba(0,0,0,0.5)]"
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  );
}

/** Normalise an object-position string, defaulting to centre. */
function parsePos(p?: string): string {
  if (!p) return "50% 50%";
  const [x, y] = parsePosNums(p);
  return `${x}% ${y}%`;
}

