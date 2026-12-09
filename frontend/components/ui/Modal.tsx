"use client";

import { useId, useRef } from "react";
import { createPortal } from "react-dom";
import { IconX } from "@/components/ui/icons";
import { useDialogLayer } from "./useDialogLayer";

type Size = "sm" | "md" | "lg" | "xl";

const SIZE_CLASSES: Record<Size, string> = {
  sm: "sm:max-w-md",
  md: "sm:max-w-lg",
  lg: "sm:max-w-2xl",
  xl: "sm:max-w-5xl",
};

type ModalProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  /** sm ≈ max-w-md, md ≈ max-w-lg (default), lg ≈ max-w-2xl, xl ≈ max-w-5xl — desktop only. */
  size?: Size;
  /** Defaults true. Set false for the welcome dialog — Escape and the X still close it. */
  dismissOnBackdrop?: boolean;
  /** Optional left-side header control, e.g. a Back button in a multi-step flow. */
  headerLeading?: React.ReactNode;
  footer?: React.ReactNode;
  /** Defaults true. False: no close button, and Escape and the backdrop do nothing (a blocking notice). */
  closable?: boolean;
  children: React.ReactNode;
};

/**
 * Shared modal primitive: full-screen sheet under 640px (sticky
 * header/footer, scrolling body), centered card at 640px+.
 *
 * The sheet is exactly one dynamic viewport tall (100dvh, so a phone's
 * collapsing URL bar never hides the footer), and the panel and body carry
 * min-h-0: a flex item's default min-height is its content, so without it a
 * long form grew the panel past the screen and the body never scrolled. Every new dialog
 * in this app should build on this rather than a bespoke overlay.
 */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  size = "md",
  dismissOnBackdrop = true,
  headerLeading,
  footer,
  closable = true,
  children,
}: ModalProps) {
  const titleId = useId();
  const subtitleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  useDialogLayer({ open, panelRef, onEscape: onClose, closable });

  if (!open) return null;
  // SSR-guarded: no DOM to portal into during server rendering. Every
  // consumer's `open` starts false until client-side data (a fetched
  // company/subscription/reminder status, or direct user interaction)
  // flips it, so this never costs a visible first-paint frame in practice.
  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-x-0 top-0 z-(--layer-dialog) flex h-[100dvh] flex-col sm:items-center sm:justify-center sm:p-4">
      <button
        type="button"
        aria-label="Close dialog"
        tabIndex={-1}
        onClick={dismissOnBackdrop && closable ? onClose : undefined}
        className={`modal-fade absolute inset-0 hidden bg-[var(--color-brand-ink)]/40 backdrop-blur-sm sm:block ${
          dismissOnBackdrop && closable ? "cursor-pointer" : "cursor-default"
        }`}
      />

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subtitleId : undefined}
        tabIndex={-1}
        className={`modal-pop modal-slide-up relative flex min-h-0 w-full flex-1 flex-col bg-[var(--color-brand-bg)] sm:flex-none sm:rounded-card sm:border sm:border-[var(--color-brand-border)] sm:shadow-modal sm:max-h-[85vh] ${SIZE_CLASSES[size]}`}
      >
        <header className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)] px-5 pb-4 pt-[max(1rem,env(safe-area-inset-top))] sm:static sm:rounded-t-card sm:px-7 sm:py-5">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {headerLeading}
            <div className="min-w-0">
              <h2 id={titleId} className="text-xl font-bold text-[var(--color-brand-ink)]">
                {title}
              </h2>
              {subtitle && (
                <p id={subtitleId} className="mt-0.5 text-sm text-[var(--color-brand-muted)]">
                  {subtitle}
                </p>
              )}
            </div>
          </div>
          {closable && (
            <button
              type="button"
              onClick={onClose}
              className="brand-focus flex h-8 w-8 shrink-0 items-center justify-center rounded-field text-[var(--color-brand-muted)] transition-colors hover:bg-[var(--color-brand-border)] hover:text-[var(--color-brand-ink)]"
              aria-label="Close"
            >
              <IconX size={16} />
            </button>
          )}
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-7 sm:py-6">{children}</div>

        {footer && (
          <footer className="sticky bottom-0 z-10 border-t border-[var(--color-brand-border)] bg-[var(--color-brand-surface-raised)] px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 sm:static sm:rounded-b-card sm:px-7 sm:py-5">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}
