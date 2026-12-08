"use client";

import type { ReactNode, RefObject } from "react";

/**
 * The panel a top bar menu opens. From 640px up it is a popover under its
 * button (`widthClass` sets the width); on a phone it is a bottom sheet with a
 * dimmed page behind it (rounded top corners, rising shadow). `alwaysSheet`
 * keeps the sheet at every width, for the phone menu button.
 */
export function MenuPanel({
  panelRef,
  label,
  onClose,
  widthClass,
  alwaysSheet = false,
  align = "right",
  children,
}: {
  panelRef: RefObject<HTMLDivElement | null>;
  label: string;
  onClose: () => void;
  widthClass: string;
  alwaysSheet?: boolean;
  align?: "left" | "right";
  children: ReactNode;
}) {
  const popover = alwaysSheet
    ? ""
    : `sm:absolute sm:inset-x-auto sm:bottom-auto sm:top-[calc(100%+8px)] sm:max-h-[min(640px,calc(100dvh-80px))] sm:rounded-menu sm:border sm:shadow-menu ${
        align === "right" ? "sm:right-0" : "sm:left-0"
      } ${widthClass}`;
  return (
    <>
      <button
        type="button"
        tabIndex={-1}
        aria-hidden
        onClick={onClose}
        className={`drawer-fade fixed inset-0 z-(--layer-overlay) bg-[var(--color-brand-ink)]/40 ${alwaysSheet ? "" : "sm:hidden"}`}
      />
      <div
        ref={panelRef}
        role="menu"
        aria-label={label}
        className={`dash-rise fixed inset-x-0 bottom-0 z-(--layer-overlay) max-h-[85dvh] overflow-y-auto rounded-t-sheet border-t border-[var(--color-brand-border)] bg-white shadow-up ${popover}`}
      >
        <div aria-hidden className={`mx-auto mt-2.5 h-1 w-9 rounded-full bg-[var(--color-brand-border)] ${alwaysSheet ? "" : "sm:hidden"}`} />
        {children}
      </div>
    </>
  );
}

/** The 40px icon button every top bar menu opens from. */
export const TOPBAR_BUTTON =
  "brand-focus relative flex h-10 w-10 shrink-0 items-center justify-center rounded-field text-[var(--color-brand-body-strong)] transition-colors hover:bg-[var(--color-brand-hover)] hover:text-[var(--color-brand-ink)]";
