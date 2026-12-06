"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ImageUpload } from "@/components/ui/ImageUpload";
import {
  createWatermarkPreset,
  updateWatermarkPreset,
  type WatermarkPresetInput,
} from "@/lib/api";
import type { WatermarkPosition, WatermarkPreset } from "@/lib/types";
import { EDGE_MARGIN_RATIO } from "@/lib/r2-upload/watermark";
import { watermarkPixelBox } from "@/lib/watermark-samples";
import { SAMPLE_TONES, samplePairOf, type OwnPhoto, type PreviewChoice } from "./sample-photos";
import { trimmedPreviewUrl } from "@/lib/watermark-trim";
import { Spinner } from "../SettingsUI";
import { IconX } from "@/components/ui/icons";
import { Button } from "@/components/ui/Button";
import { useDialogLayer } from "@/components/ui/useDialogLayer";

export const WATERMARK_POSITIONS: WatermarkPosition[] = [
  "top-left",
  "top-center",
  "top-right",
  "middle-left",
  "center",
  "middle-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
];

// Neutral mid-tone sample "photo" so watermark opacity/placement reads clearly.
const SAMPLE_BG = "linear-gradient(135deg, var(--color-brand-muted) 0%, var(--color-brand-outline) 45%, var(--color-brand-border) 100%)";

// This preview is calibrated to the exact frames the renderer bakes onto: the
// compressor caps every photo's long edge at 2560px, so a 3:2 export is
// 2560x1707 (landscape) or 1707x2560 (portrait). The renderer sizes the mark as
// `size`% of the photo's SHORTER edge (geometry.ts `watermarkSize`), so both
// orientations get the identical mark — the editor shows both frames so the
// studio sees that.
//
// The edge gap is imported from the renderer rather than restated, so the two
// cannot drift. The renderer insets by the same number of PIXELS on both axes
// (EDGE_MARGIN_RATIO of the shorter edge), but CSS percentages resolve per
// axis — top/bottom against the container's height, left/right against its
// width. So the inset along the shorter axis is the ratio as-is, and along the
// longer one it is scaled by the aspect ratio to land on the same pixels. The
// mark's CSS width (a % of the container's WIDTH) is converted the same way.
export type PreviewOrientation = "landscape" | "portrait";
/** Shorter edge / longer edge of the reference 3:2 frame. */
const SHORT_OVER_LONG = Math.round((2560 * 2) / 3) / 2560; // 1707 / 2560

/**
 * Smallest available "Watermark N" — fills gaps left by deleted presets
 * rather than just counting existing ones, so deleting "Watermark 2" and
 * creating a new preset offers "Watermark 2" again, not "Watermark 4".
 */
function nextWatermarkName(existingNames: string[]): string {
  const taken = new Set(existingNames.map((n) => n.trim().toLowerCase()).filter(Boolean));
  let n = 1;
  while (taken.has(`watermark ${n}`)) n++;
  return `Watermark ${n}`;
}

/** Absolute-position style for the watermark box given anchor/size/opacity,
 *  on a 3:2 frame of the given orientation. */
export function watermarkBoxStyle(
  position: WatermarkPosition,
  sizePct: number,
  opacity: number,
  orientation: PreviewOrientation = "landscape",
): React.CSSProperties {
  const [v, h] = position === "center" ? ["middle", "center"] : position.split("-");
  const landscape = orientation === "landscape";
  const marginPct = EDGE_MARGIN_RATIO * 100;
  // Width is the long edge on a landscape, the short edge on a portrait.
  const widthPct = landscape ? sizePct * SHORT_OVER_LONG : sizePct;
  const EDGE_MARGIN_H = `${landscape ? marginPct * SHORT_OVER_LONG : marginPct}%`;
  const EDGE_MARGIN_V = `${landscape ? marginPct : marginPct * SHORT_OVER_LONG}%`;
  const style: React.CSSProperties = {
    position: "absolute",
    width: `${Math.min(100, widthPct)}%`,
    maxHeight: "100%",
    opacity: opacity / 100,
  };
  const transforms: string[] = [];

  if (v === "top") style.top = EDGE_MARGIN_V;
  else if (v === "bottom") style.bottom = EDGE_MARGIN_V;
  else {
    style.top = "50%";
    transforms.push("translateY(-50%)");
  }

  if (h === "left") style.left = EDGE_MARGIN_H;
  else if (h === "right") style.right = EDGE_MARGIN_H;
  else {
    style.left = "50%";
    transforms.push("translateX(-50%)");
  }

  if (transforms.length) style.transform = transforms.join(" ");
  return style;
}

/**
 * A photo with the watermark composited at the chosen placement.
 *
 * With a `photo` the frame is the reference 3:2 frame of `orientation` (the
 * photo is cropped to it) and the mark is positioned by the upload engine's own
 * math (watermarkPixelBox: size and the edge inset as a share of the shorter
 * edge, opacity as the canvas alpha), applied to the size the frame has on
 * screen, so the box matches what upload bakes in. Without one it falls back to
 * the grey gradient and the CSS box it always used.
 */
export function WatermarkPreview({
  src,
  position,
  size,
  opacity,
  photo,
  orientation = "landscape",
  className = "",
}: {
  /** The watermark image. */
  src: string | null;
  position: WatermarkPosition;
  size: number;
  opacity: number;
  /** A photo to judge it on. */
  photo?: string | null;
  orientation?: PreviewOrientation;
  className?: string;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ W: number; H: number } | null>(null);
  const [mark, setMark] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    const el = frame.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setBox({ W: el.clientWidth, H: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [photo]);

  if (!photo) {
    return (
      <div
        className={`relative overflow-hidden rounded-card ${className}`}
        style={{ background: SAMPLE_BG, aspectRatio: orientation === "landscape" ? "3 / 2" : "2 / 3" }}
      >
        {src && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" className="object-contain" style={watermarkBoxStyle(position, size, opacity, orientation)} />
        )}
      </div>
    );
  }

  const placed = box && mark && box.W > 0 && box.H > 0
    ? watermarkPixelBox({ position, size, opacity, W: box.W, H: box.H, markW: mark.w, markH: mark.h })
    : null;
  return (
    <div
      ref={frame}
      className={`relative overflow-hidden rounded-card bg-[var(--color-brand-track)] ${className}`}
      style={{ aspectRatio: orientation === "landscape" ? "3 / 2" : "2 / 3" }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={photo} alt={`Sample ${orientation} photo`} className="absolute inset-0 h-full w-full object-cover" />
      {src && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          className="absolute max-w-none"
          style={
            placed
              ? { left: placed.left, top: placed.top, width: placed.width, height: placed.height, opacity: placed.opacity }
              : { visibility: "hidden" }
          }
          onLoad={(e) => setMark({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
        />
      )}
    </div>
  );
}

/**
 * The watermark on a landscape and a portrait sample of one tone, side by side.
 * 9fr:4fr gives a 3:2 and a 2:3 frame the same height (width ratio 1.5 : 0.667). The mark is sized off the
 * shorter edge, so it comes out the same on each, as it does on upload.
 */
export function WatermarkSamplePair({
  src,
  position,
  size,
  opacity,
  tone,
  ownPhoto = null,
  className = "",
}: {
  src: string | null;
  position: WatermarkPosition;
  size: number;
  opacity: number;
  tone: PreviewChoice;
  /** The Studio's own photo, shown alone when `tone` is "own". */
  ownPhoto?: OwnPhoto | null;
  className?: string;
}) {
  if (tone === "own" && ownPhoto) {
    return (
      <div className={`flex justify-center ${className}`}>
        <WatermarkPreview
          src={src}
          position={position}
          size={size}
          opacity={opacity}
          photo={ownPhoto.url}
          orientation={ownPhoto.orientation}
          className={ownPhoto.orientation === "landscape" ? "w-full" : "w-[44%]"}
        />
      </div>
    );
  }
  const pair = samplePairOf(tone === "own" ? "light" : tone);
  return (
    <div className={`grid grid-cols-[9fr_4fr] items-start gap-2 ${className}`}>
      <WatermarkPreview src={src} position={position} size={size} opacity={opacity} photo={pair.landscape} orientation="landscape" />
      <WatermarkPreview src={src} position={position} size={size} opacity={opacity} photo={pair.portrait} orientation="portrait" />
    </div>
  );
}

/**
 * Read a photo the Studio picks into an object URL, for previewing a watermark
 * on their own work. Nothing is uploaded. The previous URL is revoked.
 */
export function useOwnPreviewPhoto() {
  const [ownPhoto, setOwnPhoto] = useState<OwnPhoto | null>(null);
  useEffect(() => () => {
    if (ownPhoto) URL.revokeObjectURL(ownPhoto.url);
  }, [ownPhoto]);
  function pick(file: File, onReady?: () => void) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      setOwnPhoto({ url, orientation: img.naturalWidth >= img.naturalHeight ? "landscape" : "portrait" });
      onReady?.();
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  }
  return { ownPhoto, pick };
}

const CHOICE_CLASS = (active: boolean) =>
  `brand-focus rounded-full border px-3 py-1 text-[12px] font-semibold transition-colors ${
    active
      ? "border-[var(--color-brand-terracotta)] bg-[var(--color-brand-terracotta-soft)] text-[var(--color-brand-terracotta-deep)]"
      : "border-[var(--color-brand-border)] bg-white text-[var(--color-brand-ink)] hover:border-[var(--color-brand-outline)]"
  }`;

/** Light or Dark sample photos, for judging a pale mark and a dark mark, or
 *  (when `onPickOwn` is given) one of the Studio's own photos. */
export function SampleToneSwitcher({
  tone,
  onChange,
  ownPhoto = null,
  onPickOwn,
}: {
  tone: PreviewChoice;
  onChange: (t: PreviewChoice) => void;
  ownPhoto?: OwnPhoto | null;
  onPickOwn?: (file: File) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <div role="group" aria-label="Preview on" className="flex flex-wrap items-center gap-1.5">
      <span className="type-label mr-1">Preview on</span>
      {SAMPLE_TONES.map((t) => (
        <button
          key={t.tone}
          type="button"
          aria-pressed={t.tone === tone}
          onClick={() => onChange(t.tone)}
          className={CHOICE_CLASS(t.tone === tone)}
        >
          {t.label}
        </button>
      ))}
      {onPickOwn && (
        <>
          <button
            type="button"
            aria-pressed={tone === "own"}
            title="Preview on one of your own photos. It stays on this device and is not uploaded."
            onClick={() => (ownPhoto && tone !== "own" ? onChange("own") : fileInput.current?.click())}
            className={CHOICE_CLASS(tone === "own")}
          >
            {ownPhoto ? "My photo" : "Use my photo"}
          </button>
          {ownPhoto && tone === "own" && (
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="brand-focus rounded text-[12px] font-semibold text-[var(--color-brand-terracotta-deep)] hover:underline"
            >
              Change
            </button>
          )}
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) onPickOwn(file);
            }}
          />
        </>
      )}
    </div>
  );
}

function AnchorGrid({
  value,
  onChange,
}: {
  value: WatermarkPosition;
  onChange: (p: WatermarkPosition) => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {WATERMARK_POSITIONS.map((p) => {
        const active = p === value;
        return (
          <button
            key={p}
            type="button"
            aria-label={p}
            aria-pressed={active}
            onClick={() => onChange(p)}
            className={`flex h-9 items-center justify-center rounded-field border transition-colors ${
              active
                ? "border-[var(--color-brand-terracotta)] bg-[var(--color-brand-terracotta-soft)]"
                : "border-[var(--color-brand-border)] hover:border-[var(--color-brand-terracotta)]"
            }`}
          >
            <span
              className={`h-2 w-2 rounded-sm ${
                active ? "bg-[var(--color-brand-terracotta)]" : "bg-[var(--color-brand-muted)]/50"
              }`}
            />
          </button>
        );
      })}
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center justify-between text-xs font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
        {label}
        <span className="tabular-nums text-[var(--color-brand-ink)]">{value}%</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-[var(--color-brand-terracotta)]"
      />
    </label>
  );
}

export function WatermarkEditorModal({
  mode,
  initial,
  existingNames,
  onClose,
  onSaved,
}: {
  mode: "create" | "edit";
  initial?: WatermarkPreset;
  /** Every other preset's current name — used to suggest the next available
   *  "Watermark N" when creating. Ignored when editing (initial.name wins). */
  existingNames: string[];
  onClose: () => void;
  onSaved: (preset: WatermarkPreset) => void;
}) {
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [name, setName] = useState(() => initial?.name ?? nextWatermarkName(existingNames));
  const [opacity, setOpacity] = useState(initial?.opacity ?? 70);
  const [position, setPosition] = useState<WatermarkPosition>(initial?.position ?? "bottom-right");
  const [size, setSize] = useState(initial?.size ?? 20);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Live preview source: the freshly picked file with its empty border
  // cropped off exactly as the server will crop it on save (watermark-trim.ts),
  // else the existing (already trimmed) image.
  const [trimmed, setTrimmed] = useState<{ file: File; url: string } | null>(null);
  useEffect(() => {
    if (!imageFile) return;
    let url: string | null = null;
    let live = true;
    trimmedPreviewUrl(imageFile).then((u) => {
      if (live) {
        url = u;
        setTrimmed({ file: imageFile, url: u });
      } else URL.revokeObjectURL(u);
    });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [imageFile]);
  // A picked file shows nothing until its trimmed copy is ready (a few ms),
  // rather than flashing the untrimmed image.
  const previewSrc = imageFile
    ? trimmed?.file === imageFile
      ? trimmed.url
      : null
    : (initial?.image_url ?? null);
  const [tone, setTone] = useState<PreviewChoice>("light");
  const { ownPhoto, pick: pickOwnPhoto } = useOwnPreviewPhoto();

  const canSave = useMemo(
    () => (mode === "create" ? !!imageFile : true),
    [mode, imageFile],
  );

  async function handleSave() {
    if (!canSave || saving) return;
    setSaving(true);
    setError(null);
    const input: WatermarkPresetInput = { name, opacity, position, size };
    if (imageFile) input.image = imageFile;
    try {
      const res =
        mode === "create"
          ? await createWatermarkPreset(input)
          : await updateWatermarkPreset(initial!._id, input);
      onSaved(res.preset);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save preset");
      setSaving(false);
    }
  }

  // Shared dialog engine: Escape closes (not while saving), Tab trap, scroll
  // lock, focus in and back out, and only the top dialog answers Escape.
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogLayer({ open: true, panelRef, onEscape: onClose, closable: !saving, initialFocus: "keep-or-panel" });

  return (
    <div
      className="fixed inset-0 z-(--layer-dialog) flex flex-col bg-[var(--color-brand-ink)]/40 sm:items-center sm:justify-center sm:p-4"
      role="dialog"
      aria-modal
      onClick={onClose}
    >
      {/* A flex column, not one big overflow-y-auto box — the header and
          footer are fixed-height siblings of the scrolling middle section,
          not part of what scrolls. Before this, the header and Cancel/Save
          buttons scrolled away WITH the content, so on a short viewport a
          tall form (this one grew once Name/Preview stopped sharing a
          column with the other controls) could leave both ends
          simultaneously out of view with no visible way back to either. */}
      <div
        ref={panelRef}
        tabIndex={-1}
        className="flex w-full flex-1 flex-col overflow-hidden bg-[var(--color-brand-bg)] shadow-modal outline-none sm:max-h-[90vh] sm:w-full sm:max-w-2xl sm:flex-none sm:rounded-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--color-brand-border)] px-5 pb-4 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 sm:py-4">
          <h2 className="text-lg font-bold text-[var(--color-brand-ink)]">
            {mode === "create" ? "New watermark preset" : "Edit watermark preset"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="brand-focus flex h-8 w-8 items-center justify-center rounded-field text-[var(--color-brand-muted)] hover:text-[var(--color-brand-ink)]"
            aria-label="Close"
          >
            <IconX size={18} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6">
        {/* Name and the live preview span the full width — pairing them with
            a column partner (as before) left one side much taller than the
            other, trailing off into dead space before the footer buttons.
            The remaining controls pair by comparable weight instead (image
            upload ≈ position grid; slider ≈ slider), which keeps both
            columns close in height. */}
        <div className="space-y-5">
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
              Name
            </span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Light corner mark"
              className="brand-focus h-10 w-full rounded-field border border-[var(--color-brand-control)] bg-[var(--color-brand-surface-raised)] px-3 text-sm text-[var(--color-brand-ink)] outline-none placeholder:text-[var(--color-brand-muted)] focus:border-[var(--color-brand-terracotta)]"
            />
          </label>

          <div className="mx-auto w-full max-w-md space-y-1.5">
            <span className="block text-xs font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
              Preview
            </span>
            <WatermarkSamplePair src={previewSrc} position={position} size={size} opacity={opacity} tone={tone} ownPhoto={ownPhoto} />
            <SampleToneSwitcher
              tone={tone}
              onChange={setTone}
              ownPhoto={ownPhoto}
              onPickOwn={(file) => pickOwnPhoto(file, () => setTone("own"))}
            />
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <ImageUpload
                label="Watermark image"
                existingUrl={initial?.image_url ?? null}
                file={imageFile}
                onChange={setImageFile}
              />
              <p className="text-xs text-[var(--color-brand-muted)]">
                PNG with transparency recommended. Max 5 MB. Empty space around
                the logo is trimmed automatically.
              </p>
            </div>
            <div>
              <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
                Position
              </span>
              <AnchorGrid value={position} onChange={setPosition} />
            </div>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <Slider label="Size" value={size} min={2} max={60} onChange={setSize} />
            <Slider label="Opacity" value={opacity} min={5} max={100} onChange={setOpacity} />
          </div>
        </div>

        {error && (
          <p className="mt-4 text-sm text-[var(--color-brand-danger)]">{error}</p>
        )}
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--color-brand-border)] px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 sm:px-6 sm:py-4">
          <button
            type="button"
            onClick={onClose}
            className="brand-focus h-10 rounded-field border border-[var(--color-brand-border)] px-4 text-sm font-semibold text-[var(--color-brand-ink)] hover:bg-[var(--color-brand-hover)]"
          >
            Cancel
          </button>
          <Button
            type="button"
            onClick={handleSave}
            disabled={!canSave || saving}
            className="px-5"
          >
            {saving ? (
              <>
                <Spinner />
                Saving…
              </>
            ) : (
              "Save preset"
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
