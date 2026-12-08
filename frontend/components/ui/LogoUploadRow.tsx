"use client";

import { useEffect, useRef, useState } from "react";
import { validateImageFile } from "./ImageUpload";
import { Button } from "./Button";
import { IconImages } from "./icons";

/**
 * One logo as a compact row: a 72px preview, a title and a helper line, and a
 * Replace (or Upload) button. The file is only chosen here; the Settings form
 * saves it. `onDark` draws the preview on a dark tile, for the logo that goes
 * on dark pages. `dashedWhenEmpty` gives the row a dashed border until it has
 * a logo (the optional one). A picked file is checked before it is passed up.
 */
export function LogoUploadRow({
  title,
  helper,
  existingUrl,
  file,
  onChange,
  onDark = false,
  dashedWhenEmpty = false,
}: {
  title: string;
  helper: string;
  existingUrl?: string | null;
  file: File | null;
  onChange: (file: File | null) => void;
  onDark?: boolean;
  dashedWhenEmpty?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(existingUrl ?? null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!file) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- falls back to the saved logo when the pending file is cleared
      setPreview(existingUrl ?? null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file, existingUrl]);

  function accept(candidate: File | null) {
    if (!candidate) return;
    const problem = validateImageFile(candidate);
    if (problem) {
      setError(problem);
      if (inputRef.current) inputRef.current.value = "";
      return;
    }
    setError(null);
    onChange(candidate);
  }

  const empty = !preview;
  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          accept(e.dataTransfer.files?.[0] ?? null);
        }}
        className={`flex items-center gap-3.5 rounded-card border bg-[var(--color-brand-surface-raised)] p-3.5 transition-colors ${
          dragging
            ? "border-[var(--color-brand-terracotta)] bg-[var(--color-brand-terracotta-soft)]"
            : empty && dashedWhenEmpty
              ? "border-dashed border-[var(--color-brand-outline)]"
              : "border-[var(--color-brand-border)]"
        }`}
      >
        <div
          className={`flex h-[72px] w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-field border border-[var(--color-brand-border)] ${
            onDark ? "bg-[var(--color-brand-ink)]" : "bg-[var(--color-brand-bg)]"
          }`}
        >
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt={`Logo ${title.toLowerCase()}`} className="h-full w-full object-contain p-1.5" />
          ) : (
            <span className={onDark ? "text-white/70" : "text-[var(--color-brand-muted)]"}>
              <IconImages size={22} />
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="type-title">{title}</p>
          <p className="type-meta mt-0.5">{helper}</p>
          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Button variant="secondary" size="xs" onClick={() => inputRef.current?.click()}>
              {empty ? "Upload" : "Replace"}
            </Button>
            {file && (
              <button
                type="button"
                onClick={() => {
                  onChange(null);
                  setError(null);
                  if (inputRef.current) inputRef.current.value = "";
                }}
                className="brand-focus text-[13px] font-semibold text-[var(--color-brand-terracotta-deep)] underline-offset-2 hover:underline"
              >
                Undo change
              </button>
            )}
          </div>
        </div>
        <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => accept(e.target.files?.[0] ?? null)} />
      </div>
      {error && (
        <p role="alert" className="mt-1.5 text-[13px] text-[var(--color-brand-danger)]">
          {error}
        </p>
      )}
    </div>
  );
}
