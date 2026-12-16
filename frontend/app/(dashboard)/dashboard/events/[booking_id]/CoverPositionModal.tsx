"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { IconX } from "./icons";
import { clamp, formatPos, parsePosNums } from "./coverPosition";
import { COVER_FRAMES, panPos } from "@/lib/cover-position";
import { GalleryCoverLanding } from "@/components/event/GalleryCoverLanding";
import { resolveTheme, type ClientTheme } from "@/lib/client-theme";
import { useCompany } from "@/lib/useCompany";
import type { DeliveryLandingPageData } from "@/lib/types";
import { useEvent } from "./EventContext";
import { Button } from "@/components/ui/Button";
import { useDialogLayer } from "@/components/ui/useDialogLayer";
import { Spinner } from "@/components/ui/Spinner";

type Size = { w: number; h: number };

/**
 * Frames a cover photo for BOTH places guests see it: the wide desktop cover
 * and the tall phone cover. Shown right after a studio picks a cover (upload
 * or "Set as cover photo") and from the banner's Reposition.
 *
 * There is one stored value, the focal point (`background_position`), and
 * both previews render it with exactly the CSS the gallery uses
 * (`background-size: cover; background-position: <it>`), at the gallery's own
 * aspect ratios — so what is framed here is what each guest gets. Inside each
 * frame is the guest's real opening page (`GalleryCoverLanding`, the component
 * the gallery itself renders) at the frame's true size, scaled down: the
 * event's name, language switch and button, in the event's theme. The studio
 * can drag inside either preview (each moves only the axis it can show) or
 * tap the part of the full photo that must stay in view.
 */
export function CoverPositionModal({
  imageUrl,
  initialPosition = "50% 50%",
  busy,
  saveLabel = "Save cover photo",
  onSave,
  onCancel,
}: {
  imageUrl: string;
  initialPosition?: string;
  busy: boolean;
  saveLabel?: string;
  onSave: (position: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [pos, setPos] = useState<[number, number]>(() => parsePosNums(initialPosition));
  const [img, setImg] = useState<Size | null>(null);

  useEffect(() => {
    let live = true;
    const el = new Image();
    el.onload = () => live && setImg({ w: el.naturalWidth, h: el.naturalHeight });
    el.src = imageUrl;
    return () => {
      live = false;
    };
  }, [imageUrl]);

  const cssPos = formatPos(pos[0], pos[1]);
  const landing = useLandingPreview(imageUrl, cssPos);

  // Shared dialog engine: Escape (not while saving), Tab trap, scroll lock,
  // focus in and back out.
  const panelRef = useRef<HTMLDivElement>(null);
  useDialogLayer({ open: true, panelRef, onEscape: onCancel, closable: !busy, initialFocus: "keep-or-panel" });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cover-position-title"
      className="fixed inset-0 z-(--layer-viewer) flex items-center justify-center px-4"
      style={{ background: "rgba(42,34,24,0.48)", backdropFilter: "blur(3px)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="dash-rise flex max-h-[94vh] w-full max-w-[780px] flex-col overflow-hidden rounded-card border border-[var(--color-brand-border)] bg-white shadow-modal outline-none"
      >
        <div className="flex items-center justify-between gap-4 border-b border-[var(--color-brand-border)] px-5 py-4">
          <div>
            <h3 id="cover-position-title" className="text-[16px] font-bold tracking-tight text-[var(--color-brand-ink)]">
              Adjust cover photo
            </h3>
            <p className="mt-0.5 text-[13px] text-[var(--color-brand-body-strong)]">
              Drag either preview, or tap the part of the photo that must stay in view. Both update together.
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label="Close"
            className="brand-focus flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-hover)] hover:text-[var(--color-brand-ink)] disabled:opacity-50"
          >
            <IconX size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {/* Equal heights at the gallery's ratios: column widths are the
              frames' w/h (1440/836 ≈ 1.72, 390/788 ≈ 0.49). */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1.72fr)_minmax(0,0.49fr)] sm:items-end">
            <PreviewFrame
              label="Desktop"
              frame={COVER_FRAMES.desktop}
              img={img}
              pos={pos}
              landing={landing}
              layout="desktop"
              onChange={setPos}
            />
            <PreviewFrame
              label="Phone"
              frame={COVER_FRAMES.mobile}
              img={img}
              pos={pos}
              landing={landing}
              layout="mobile"
              onChange={setPos}
              className="mx-auto w-[40%] sm:w-full"
              phone
            />
          </div>

          <FocalPicker imageUrl={imageUrl} img={img} pos={pos} onChange={setPos} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 whitespace-nowrap border-t border-[var(--color-brand-border)] px-5 py-4">
          <button
            type="button"
            onClick={() => setPos([50, 50])}
            disabled={busy}
            className="brand-focus rounded-md px-2 py-1 text-[13px] font-semibold text-[var(--color-brand-muted)] hover:text-[var(--color-brand-ink)] disabled:opacity-50"
          >
            Reset to centre
          </button>
          <div className="ml-auto flex items-center gap-2.5">
            <Button variant="secondary" type="button" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void onSave(cssPos)} disabled={busy}>
              {busy ? (
                <>
                  <Spinner tone="inverse" />
                  Saving…
                </>
              ) : (
                saveLabel
              )}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * One guest surface at its real aspect ratio. A drag pans by the image's real
 * overflow in THIS frame, so the photo tracks the pointer, and an axis that
 * frame can't show is never touched.
 */
function PreviewFrame({
  label,
  frame,
  img,
  pos,
  landing,
  layout,
  onChange,
  className = "",
  phone = false,
}: {
  label: string;
  frame: Size;
  img: Size | null;
  pos: [number, number];
  landing: { event: DeliveryLandingPageData; theme: ClientTheme };
  layout: "mobile" | "desktop";
  onChange: (p: [number, number]) => void;
  className?: string;
  phone?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; start: [number, number] } | null>(null);
  // Frame px per guest px: the landing is laid out at the guest's real size.
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / frame.w));
    ro.observe(el);
    return () => ro.disconnect();
  }, [frame.w]);

  return (
    <figure className={`m-0 ${className}`}>
      <div
        ref={ref}
        role="img"
        aria-label={`${label} cover preview`}
        onPointerDown={(e) => {
          if (!img) return;
          drag.current = { x: e.clientX, y: e.clientY, start: pos };
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!drag.current || !img || !ref.current) return;
          const r = ref.current.getBoundingClientRect();
          onChange(panPos(drag.current.start, e.clientX - drag.current.x, e.clientY - drag.current.y, img, { w: r.width, h: r.height }));
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        className={`relative w-full cursor-grab touch-none select-none overflow-hidden bg-[var(--color-brand-bg)] active:cursor-grabbing ${phone ? "rounded-[18px] border-[3px] border-[var(--color-brand-ink)]" : "rounded-md border border-[var(--color-brand-border)]"}`}
        style={{
          aspectRatio: `${frame.w} / ${frame.h}`,
        }}
      >
        {/* The guest's opening page itself, laid out at the frame's real
            size and scaled to fit. Inert: the frame's own drag handles input. */}
        <div
          inert
          aria-hidden
          className="pointer-events-none absolute left-0 top-0 origin-top-left"
          style={{ width: frame.w, height: frame.h, transform: `scale(${scale})`, visibility: scale ? "visible" : "hidden" }}
        >
          <GalleryCoverLanding event={landing.event} theme={landing.theme} lang="en" layout={layout} preview />
        </div>
        {!img && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Spinner />
          </div>
        )}
      </div>
      <figcaption className="mt-1.5 text-center text-[12px] font-semibold text-[var(--color-brand-muted)]">{label}</figcaption>
    </figure>
  );
}

/** The whole photo, uncropped, with the focal point on it: tap or drag to place it. */
function FocalPicker({
  imageUrl,
  img,
  pos,
  onChange,
}: {
  imageUrl: string;
  img: Size | null;
  pos: [number, number];
  onChange: (p: [number, number]) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const place = (e: React.PointerEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    onChange([clamp(((e.clientX - r.left) / r.width) * 100), clamp(((e.clientY - r.top) / r.height) * 100)]);
  };
  if (!img) return null;

  return (
    <div className="mt-4 flex flex-col items-center gap-2 rounded-md bg-[var(--color-brand-bg)] p-3">
      <span className="text-[12px] font-semibold text-[var(--color-brand-muted)]">Full photo · tap what must stay in view</span>
      <div
        ref={ref}
        onPointerDown={(e) => {
          dragging.current = true;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          place(e);
        }}
        onPointerMove={(e) => dragging.current && place(e)}
        onPointerUp={() => (dragging.current = false)}
        onPointerCancel={() => (dragging.current = false)}
        className="relative cursor-crosshair touch-none select-none overflow-hidden rounded-[4px]"
        style={{
          width: `min(100%, ${(150 * img.w) / img.h}px)`,
          aspectRatio: `${img.w} / ${img.h}`,
          backgroundImage: `url(${imageUrl})`,
          backgroundSize: "100% 100%",
        }}
      >
        <span
          aria-hidden
          className="pointer-events-none absolute h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.45),0_2px_6px_rgba(0,0,0,0.4)]"
          style={{ left: `${pos[0]}%`, top: `${pos[1]}%`, background: "rgba(255,255,255,0.25)" }}
        />
      </div>
    </div>
  );
}

/**
 * The event as the guest's landing page would receive it, from what the
 * dashboard already holds: the event's details and theme, the studio's name,
 * and the cover being framed right now (not yet saved).
 */
function useLandingPreview(imageUrl: string, position: string): { event: DeliveryLandingPageData; theme: ClientTheme } {
  const { bookingId, meta } = useEvent();
  const company = useCompany();
  const theme = useMemo(() => resolveTheme(meta.styleVariant), [meta.styleVariant]);
  const event = useMemo<DeliveryLandingPageData>(
    () => ({
      delivery_landing_page_id: "",
      booking_id: bookingId,
      company_id: company?._id ?? "",
      event_name: meta.name,
      event_type: meta.type,
      event_date: meta.eventDate,
      custom_message: meta.customMessage,
      style_variant: meta.styleVariant,
      include_company_branding: meta.includeBranding,
      company_name: company?.name,
      delivery_preferences: meta.deliveryPreferences,
      background_image: imageUrl,
      background_position: position,
    }),
    [bookingId, company?._id, company?.name, meta, imageUrl, position],
  );
  return { event, theme };
}
