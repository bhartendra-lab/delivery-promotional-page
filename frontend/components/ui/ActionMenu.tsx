"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, type ButtonSize } from "./Button";
import { IconDotsThree } from "./icons";

export type ActionMenuItem = {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  /** A destructive item: danger text. */
  danger?: boolean;
  disabled?: boolean;
  /** Why it is disabled, shown on hover. */
  disabledReason?: string;
};

/**
 * The "···" button that opens a short menu of actions. Closes on an outside
 * click, on Escape and when an item is chosen. `placement` says which side of
 * the button the menu opens on: "above" for a button at the bottom of a card,
 * "below" for one in a row.
 */
export function ActionMenu({
  items,
  placement = "below",
  label = "More actions",
  size = "sm",
  buttonClassName = "w-10 px-0",
}: {
  items: ActionMenuItem[];
  placement?: "above" | "below";
  label?: string;
  /** The button's height: match the buttons beside it. */
  size?: ButtonSize;
  /** The button's width classes; the default is a 40px square. */
  buttonClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (items.length === 0) return null;
  return (
    <div className="relative shrink-0" ref={wrapRef}>
      <Button variant="secondary" size={size} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} className={buttonClassName} onClick={() => setOpen((o) => !o)}>
        <IconDotsThree size={18} />
      </Button>
      {open && (
        <div
          role="menu"
          className={`absolute right-0 z-20 w-[200px] overflow-hidden rounded-field border border-[var(--color-brand-border)] bg-white shadow-float ${
            placement === "above" ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]"
          }`}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              title={item.disabled ? item.disabledReason : undefined}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className={`flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13px] font-semibold hover:bg-[var(--color-brand-bg)] disabled:cursor-not-allowed disabled:opacity-50 ${
                item.danger ? "text-[var(--color-brand-danger)]" : "text-[var(--color-brand-ink)]"
              }`}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
