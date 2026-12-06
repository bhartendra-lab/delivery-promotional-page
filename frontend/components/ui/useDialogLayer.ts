"use client";

import { useEffect, useRef, type RefObject } from "react";

/**
 * The engine every dashboard dialog shares: Escape, Tab trapping, the page's
 * scroll lock, focus in and focus back out, and stacking. `Modal` uses it, and
 * so do the dialogs that keep their own frame (the type-to-confirm gate, the
 * collection dialogs, the QR and cover editors), so they all behave alike.
 *
 * Stacking: dialogs register bottom to top. Only the TOP one answers Escape or
 * traps Tab, so one Escape closes one layer (the photo-limit terms over the
 * upgrade modal, a confirm over a sheet). The page's scroll lock is released
 * only when the last dialog closes.
 */
export const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

const openDialogs: symbol[] = [];

export type InitialFocus =
  /** The first focusable element in the panel, else the panel (Modal's way). */
  | "first"
  /** Leave focus where a child already put it (autoFocus); else the panel. */
  | "keep-or-panel";

export function useDialogLayer({
  open,
  panelRef,
  onEscape,
  closable = true,
  initialFocus = "first",
  initialFocusRef,
}: {
  open: boolean;
  panelRef: RefObject<HTMLElement | null>;
  /** What Escape does when this dialog is on top. */
  onEscape: () => void;
  /** False while saving or working: Escape is ignored. Read live, so it can change while open. */
  closable?: boolean;
  initialFocus?: InitialFocus;
  /** Focus this element on open instead (the type-to-confirm input). */
  initialFocusRef?: RefObject<HTMLElement | null>;
}) {
  // Read through refs, kept current every render: callers pass inline
  // callbacks, and an effect that depended on them would re-run on every
  // keystroke in the dialog and yank focus back to its first element.
  const onEscapeRef = useRef(onEscape);
  const closableRef = useRef(closable);
  useEffect(() => {
    onEscapeRef.current = onEscape;
    closableRef.current = closable;
  });

  useEffect(() => {
    if (!open) return;

    const self = Symbol("dialog");
    openDialogs.push(self);
    const isTop = () => openDialogs[openDialogs.length - 1] === self;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const target = initialFocusRef?.current;
    if (target) {
      target.focus();
    } else if (initialFocus === "keep-or-panel") {
      if (!panel?.contains(document.activeElement)) panel?.focus();
    } else {
      const focusables = panel?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (focusables && focusables.length > 0) focusables[0].focus();
      else panel?.focus();
    }

    function onKeyDown(e: KeyboardEvent) {
      if (!isTop()) return;
      if (e.key === "Escape") {
        if (closableRef.current) onEscapeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const current = panel?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      if (!current || current.length === 0) return;
      const list = Array.from(current);
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const at = openDialogs.indexOf(self);
      if (at >= 0) openDialogs.splice(at, 1);
      if (openDialogs.length === 0) document.body.style.overflow = "";
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
    // Only open/close re-runs this; the callbacks and flags above are read live.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}
