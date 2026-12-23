"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import type { QrCode } from "@/lib/types";
import type { QrCenter } from "@/lib/api";
import { DEFAULT_HEX, expandHex, luminance, MAX_SCANNABLE_LUMINANCE, PRESETS } from "@/lib/qr-color";
import { useCompany } from "@/lib/useCompany";
import { IconX, IconPlus, IconCheck, IconPalette, IconImage } from "@/components/ui/icons";
import { Button, buttonClass } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";

/**
 * F1a — the "paint style" generate modal, opened from the "New QR"
 * button. This is the one place in the app allowed more than one colour on
 * screen (it's literally a colour picker); all chrome stays on the
 * terracotta/cream tokens, only the swatches carry arbitrary hues.
 *
 * A curated palette of dark/saturated jewel tones (kept dark so the QR stays
 * scannable), plus a Custom swatch (native colour input + validated hex field)
 * and a "colours you've already used" row derived from the existing QRs. Guards
 * against near-white customs that won't scan, and against the plan's QR cap.
 *
 * "Centre of the QR": the studio logo (pre-selected), no logo, or another
 * image. Generating with the logo picked while none is uploaded asks first:
 * upload it in Settings, or generate without a logo.
 *
 * Portaled to `document.body` (like `LinkEventModal`) rather than rendered
 * where it's triggered from, so its `fixed inset-0` overlay isn't trapped by a
 * `dash-rise`-animated ancestor — that animation's `transform` never fully
 * clears (fill-mode `both`), which makes the ancestor a containing block/
 * stacking context for fixed descendants and breaks both sizing and z-index.
 */



export function QrColorPicker({
  qrs,
  qrLimit,
  onGenerate,
  onClose,
  forEventName,
}: {
  qrs: QrCode[];
  qrLimit: number | null;
  /** Opened from an event's Link a QR: the new QR is linked to this event as soon as it's made. */
  forEventName?: string;
  /** Resolves when the new QR is in the grid; rejects (message shown) on failure. */
  onGenerate: (colorCode: string, center: QrCenter) => Promise<void>;
  onClose: () => void;
}) {
  const company = useCompany();
  const hasLogo = Boolean(company?.logo);
  // Known only once the company has loaded: never ask about a logo we can't see yet.
  const logoMissing = company != null && !hasLogo;

  const [centerKind, setCenterKind] = useState<QrCenter["kind"]>("logo");
  const [centerFile, setCenterFile] = useState<File | null>(null);
  const [askLogo, setAskLogo] = useState(false);
  const centerInputRef = useRef<HTMLInputElement>(null);
  const centerPreview = useMemo(() => (centerFile ? URL.createObjectURL(centerFile) : null), [centerFile]);
  useEffect(() => () => {
    if (centerPreview) URL.revokeObjectURL(centerPreview);
  }, [centerPreview]);

  const [selected, setSelected] = useState<string | null>(null);
  const [customHex, setCustomHex] = useState("");
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const colorInputRef = useRef<HTMLInputElement>(null);

  // Body scroll lock + Esc-to-close (gated on generating), mirroring LinkEventModal.
  useEffect(() => {
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || generating) return;
      if (askLogo) return setAskLogo(false);
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      document.removeEventListener("keydown", onKey);
    };
  }, [generating, onClose, askLogo]);

  const usedColors = useMemo(
    () => Array.from(new Set(qrs.map((q) => q.color_code).filter(Boolean))),
    [qrs],
  );

  const atCap = typeof qrLimit === "number" && qrs.length >= qrLimit;
  const tooLight = selected != null && luminance(selected) > MAX_SCANNABLE_LUMINANCE;
  const customValid = expandHex(customHex) != null;

  const centerReady = centerKind !== "custom" || centerFile != null;
  const canGenerate = selected != null && !tooLight && !atCap && !generating && centerReady;

  function pick(hex: string) {
    setSelected(expandHex(hex) ?? hex.toLowerCase());
    setError(null);
  }

  function onCustomHexChange(raw: string) {
    setCustomHex(raw);
    const norm = expandHex(raw);
    if (norm) {
      setSelected(norm);
      setError(null);
    }
  }

  async function generate(override?: QrCenter) {
    if (!selected || !canGenerate) return;
    // The logo is the default; with none uploaded, ask before making a QR without it.
    if (!override && centerKind === "logo" && logoMissing) {
      setAskLogo(true);
      return;
    }
    const center: QrCenter =
      override ?? (centerKind === "custom" && centerFile ? { kind: "custom", image: centerFile } : { kind: centerKind === "custom" ? "logo" : centerKind });
    setAskLogo(false);
    setGenerating(true);
    setError(null);
    try {
      await onGenerate(selected, center);
      onClose();
    } catch (e) {
      // Surface the backend message (e.g. the hard 400 cap) without losing the pick.
      setError(e instanceof Error ? e.message : "Could not generate the QR. Please try again.");
    } finally {
      setGenerating(false);
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-(--layer-overlay) flex items-end justify-center sm:items-center sm:px-4"
      role="dialog"
      aria-modal="true"
      aria-label="New QR"
    >
      <button
        type="button"
        aria-label="Close"
        onClick={generating ? undefined : onClose}
        className="drawer-fade absolute inset-0 bg-[var(--color-brand-ink)]/40 backdrop-blur-[1px]"
      />
      <div className="dash-rise relative flex max-h-[90vh] w-full flex-col overflow-hidden rounded-t-card border border-[var(--color-brand-border)] bg-white shadow-menu sm:max-h-[85vh] sm:max-w-[560px] sm:rounded-card">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--color-brand-border)] px-5 py-4">
          <div>
            <h2 className="text-[17px] font-bold leading-tight tracking-tight text-[var(--color-brand-ink)]">
              New QR
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[var(--color-brand-muted)]">
              {forEventName
                ? `Pick a colour. The new QR is linked to ${forEventName} as soon as it's made.`
                : "Pick a colour and print it once. You can point it at whichever event is live."}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            {typeof qrLimit === "number" && (
              <span className="rounded-full border border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] px-2.5 py-1 text-[12px] font-semibold tabular-nums text-[var(--color-brand-muted)]">
                {qrs.length} of {qrLimit} used
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              disabled={generating}
              aria-label="Close"
              className="brand-focus flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-hover)] hover:text-[var(--color-brand-ink)] disabled:opacity-50"
            >
              <IconX size={16} />
            </button>
          </div>
        </div>

        {/* Body — scrollable */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex flex-col gap-6 p-5 sm:flex-row sm:items-start">
            {/* Current-pick preview */}
            <div className="flex shrink-0 flex-col items-center gap-2">
              <span
                className="flex h-[84px] w-[84px] items-center justify-center rounded-full transition-colors"
                style={
                  selected
                    ? { background: selected, boxShadow: "0 1px 3px rgba(42,34,24,0.18)" }
                    : { border: "2px dashed var(--color-brand-outline)" }
                }
                aria-hidden
              >
                {!selected && <IconPalette size={26} className="text-[var(--color-brand-outline)]" />}
              </span>
              <span className="font-mono text-[12px] uppercase text-[var(--color-brand-muted)]">
                {selected ?? "Pick one"}
              </span>
            </div>

            {/* Palette + custom + used */}
            <div className="min-w-0 flex-1 space-y-5">
              <div>
                <Label>Preset palette</Label>
                <div className="mt-2 flex flex-wrap gap-2.5">
                  {PRESETS.map((p) => (
                    <Swatch
                      key={p.hex}
                      hex={p.hex}
                      label={p.name}
                      selected={selected === p.hex.toLowerCase()}
                      onClick={() => pick(p.hex)}
                    />
                  ))}
                </div>
              </div>

              <div>
                <Label>Custom colour</Label>
                <div className="mt-2 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => colorInputRef.current?.click()}
                    title="Pick any colour"
                    aria-label="Pick a custom colour"
                    className="brand-focus relative h-9 w-9 shrink-0 overflow-hidden rounded-full ring-1 ring-[var(--color-brand-border)] transition-transform duration-150 hover:scale-110"
                    style={{
                      background: "conic-gradient(#C25A3A,#B8860B,#2E6B52,#1F5E5E,#1F2A44,#5B3A8C,#A8425A,#C25A3A)",
                    }}
                  >
                    <span className="absolute inset-[6px] rounded-full bg-white/85" />
                    <span className="absolute inset-0 flex items-center justify-center text-[13px] font-bold text-[var(--color-brand-ink)]">
                      +
                    </span>
                  </button>
                  <input
                    ref={colorInputRef}
                    type="color"
                    value={(selected && expandHex(selected)) || DEFAULT_HEX}
                    onChange={(e) => {
                      setSelected(e.target.value.toLowerCase());
                      setCustomHex(e.target.value);
                      setError(null);
                    }}
                    className="sr-only"
                    aria-hidden
                    tabIndex={-1}
                  />
                  <div className="relative">
                    <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center font-mono text-[13px] text-[var(--color-brand-muted)]">
                      #
                    </span>
                    <input
                      type="text"
                      inputMode="text"
                      value={customHex.replace(/^#/, "")}
                      onChange={(e) => onCustomHexChange(e.target.value)}
                      placeholder="A8425A"
                      maxLength={6}
                      aria-label="Custom hex colour"
                      className="brand-focus h-9 w-[124px] rounded-field border bg-white pl-5 pr-2.5 font-mono text-[13px] uppercase text-[var(--color-brand-ink)] outline-none"
                      style={{
                        borderColor:
                          customHex.length === 0
                            ? "var(--color-brand-border)"
                            : customValid
                              ? "var(--color-brand-success)"
                              : "var(--color-brand-danger)",
                      }}
                    />
                  </div>
                </div>
              </div>

              {usedColors.length > 0 && (
                <div>
                  <Label>Colours you&apos;ve used</Label>
                  <div className="mt-2 flex flex-wrap gap-2.5">
                    {usedColors.map((hex) => (
                      <Swatch
                        key={hex}
                        hex={hex}
                        label={hex}
                        selected={selected === hex.toLowerCase()}
                        onClick={() => pick(hex)}
                        size={30}
                      />
                    ))}
                  </div>
                </div>
              )}

              <div>
                <Label>Centre of the QR</Label>
                <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Centre of the QR">
                  {(
                    [
                      { kind: "logo", label: "Studio logo", note: logoMissing ? "Not uploaded yet" : "From Settings" },
                      { kind: "none", label: "No logo", note: "Just the code" },
                      { kind: "custom", label: "Other image", note: centerFile ? "Tap to change" : "Upload one" },
                    ] as const
                  ).map((o) => {
                    const on = centerKind === o.kind;
                    return (
                      <button
                        key={o.kind}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => {
                          setCenterKind(o.kind);
                          setError(null);
                          if (o.kind === "custom" && (!centerFile || on)) centerInputRef.current?.click();
                        }}
                        className={`brand-focus flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-field border px-2 py-2 text-center transition-colors ${
                          on
                            ? "border-[var(--color-brand-terracotta)] bg-[var(--color-brand-terracotta-soft)]"
                            : "border-[var(--color-brand-border)] bg-white hover:bg-[var(--color-brand-hover)]"
                        }`}
                      >
                        {o.kind === "logo" && company?.logo ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={company.logo} alt="" className="h-6 w-6 rounded object-contain" />
                        ) : o.kind === "custom" && centerPreview ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={centerPreview} alt="" className="h-6 w-6 rounded object-contain" />
                        ) : o.kind === "custom" ? (
                          <IconImage size={18} className="text-[var(--color-brand-muted)]" />
                        ) : o.kind === "none" ? (
                          <IconX size={18} className="text-[var(--color-brand-muted)]" />
                        ) : (
                          <IconPalette size={18} className="text-[var(--color-brand-muted)]" />
                        )}
                        <span className="text-[12.5px] font-semibold text-[var(--color-brand-ink)]">{o.label}</span>
                        <span
                          className={`text-[11px] ${o.kind === "logo" && logoMissing ? "text-[var(--color-brand-warning)]" : "text-[var(--color-brand-muted)]"}`}
                        >
                          {o.note}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <input
                  ref={centerInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  aria-hidden
                  tabIndex={-1}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (!f) return;
                    setCenterFile(f);
                    setCenterKind("custom");
                    setError(null);
                  }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Footer — guards, hints, and the Generate action */}
        <div className="flex flex-col gap-3 border-t border-[var(--color-brand-border)] bg-[var(--color-brand-bg)] px-5 py-4">
          {tooLight && (
            <Hint tone="danger">
              That colour is too light to scan reliably. Pick a darker, more saturated shade.
            </Hint>
          )}
          {atCap && (
            <Hint tone="warning">
              You&apos;ve used every QR on your plan. Relink or delete an existing QR to make room for a new colour.
            </Hint>
          )}
          {centerKind === "logo" && logoMissing && (
            <Hint tone="warning">
              Your studio logo isn&apos;t uploaded yet.{" "}
              <Link href="/dashboard/settings#studio-logo" className="font-semibold underline">
                Upload it in Settings
              </Link>
              , or pick No logo or Other image.
            </Hint>
          )}
          {centerKind === "custom" && !centerFile && <Hint tone="info">Upload an image to put in the centre of the QR.</Hint>}
          {error && <Hint tone="danger">{error}</Hint>}

          <div className="flex items-center justify-end">
            <Button
              type="button"
              onClick={() => void generate()}
              disabled={!canGenerate}
              className="px-5"
            >
              {generating ? (
                <>
                  <Spinner tone="inverse" />
                  Generating…
                </>
              ) : (
                <>
                  <IconPlus size={15} />
                  {forEventName ? "Generate and link" : "Generate QR"}
                </>
              )}
            </Button>
          </div>
        </div>
      </div>
      {askLogo && (
        <div className="fixed inset-0 z-(--layer-nested) flex items-center justify-center px-4" role="alertdialog" aria-modal="true" aria-labelledby="qr-ask-logo-title">
          <button type="button" aria-label="Close" onClick={() => setAskLogo(false)} className="drawer-fade absolute inset-0 bg-[var(--color-brand-ink)]/40" />
          <div className="dash-rise relative w-full max-w-[400px] rounded-card border border-[var(--color-brand-border)] bg-white p-5 shadow-menu">
            <h3 id="qr-ask-logo-title" className="text-[16px] font-bold text-[var(--color-brand-ink)]">
              Upload your logo first?
            </h3>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--color-brand-body)]">
              Your studio logo isn&apos;t uploaded yet, so this QR would have nothing in the centre. A printed QR can&apos;t be changed later.
            </p>
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="secondary" onClick={() => void generate({ kind: "none" })}>
                Generate without logo
              </Button>
              <Link href="/dashboard/settings#studio-logo" onClick={onClose} className={buttonClass({ variant: "primary", size: "md" })}>
                Upload logo
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body,
  );
}

function Swatch({
  hex,
  label,
  selected,
  onClick,
  size = 36,
}: {
  hex: string;
  label: string;
  selected: boolean;
  onClick: () => void;
  size?: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      aria-pressed={selected}
      className="brand-focus relative rounded-full transition-transform duration-150 ease-[cubic-bezier(0.4,0,0.2,1)] hover:scale-110"
      style={{
        width: size,
        height: size,
        background: hex,
        boxShadow: selected
          ? `0 0 0 2px var(--color-brand-surface-raised), 0 0 0 4px ${hex}`
          : "0 1px 3px rgba(42,34,24,0.18)",
      }}
    >
      {selected && (
        <span className="absolute inset-0 flex items-center justify-center">
          <IconCheck
            size={16}
            weight="bold"
            style={{ color: "#FFFFFF", filter: "drop-shadow(0 1px 1px rgba(0,0,0,0.35))" }}
          />
        </span>
      )}
    </button>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--color-brand-muted)]">
      {children}
    </span>
  );
}

function Hint({ tone, children }: { tone: "info" | "warning" | "danger"; children: React.ReactNode }) {
  const styles =
    tone === "danger"
      ? { color: "var(--color-brand-danger)", background: "var(--color-brand-danger-soft)", border: "var(--color-brand-danger)" }
      : tone === "warning"
        ? { color: "var(--color-brand-warning)", background: "var(--color-brand-warning-soft)", border: "var(--color-brand-warning)" }
        : { color: "var(--color-brand-muted)", background: "var(--color-brand-surface-raised)", border: "var(--color-brand-border)" };
  return (
    <div
      className="rounded-field px-3 py-2 text-[12.5px] leading-relaxed"
      style={{ color: styles.color, background: styles.background, border: `1px solid ${tone === "info" ? styles.border : `color-mix(in srgb, ${styles.border} 30%, transparent)`}` }}
    >
      {children}
    </div>
  );
}

