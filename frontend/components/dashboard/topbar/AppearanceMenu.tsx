"use client";

import { useEffect, useState } from "react";
import { THEME_CHOICES, applyTheme, type ThemeChoice } from "@/lib/theme";
import { IconCheck, IconMonitor, IconMoon, IconSun } from "@/components/ui/icons";
import { MenuPanel, TOPBAR_BUTTON } from "./MenuPanel";
import { useMenu } from "./useMenu";

const ICONS: Record<ThemeChoice, React.ReactNode> = {
  light: <IconSun size={18} />,
  dark: <IconMoon size={18} />,
  system: <IconMonitor size={18} />,
};

/**
 * Appearance: a button that opens Light, Dark and Match my device. Only Light
 * works for now; the other two are shown disabled, with one "Coming soon"
 * note under the list.
 * The choice reaches the page through `applyTheme` (a data-theme attribute on
 * <html>), which is where dark mode will hook in.
 */
export function AppearanceMenu() {
  const { open, toggle, close, wrapRef, triggerRef, panelRef } = useMenu();
  const [choice, setChoice] = useState<ThemeChoice>("light");

  useEffect(() => {
    applyTheme(choice);
  }, [choice]);

  return (
    <div className="relative" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Appearance"
        title="Appearance"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className={TOPBAR_BUTTON}
      >
        <IconSun size={20} />
      </button>
      {open && (
        <MenuPanel panelRef={panelRef} label="Appearance" onClose={() => close()} widthClass="sm:w-[220px]">
          <p className="type-label px-4 pb-1.5 pt-3.5 sm:pt-3.5">Appearance</p>
          <div className="px-1.5 pb-1.5">
            {THEME_CHOICES.map((t) => {
              const selected = t.id === choice;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  disabled={!t.available}
                  onClick={() => {
                    setChoice(t.id);
                    close(true);
                  }}
                  className={`brand-focus flex h-10 w-full items-center gap-2.5 rounded-field px-2.5 text-left text-[14px] disabled:cursor-not-allowed ${
                    selected
                      ? "bg-[var(--color-brand-terracotta-soft)] font-bold text-[var(--color-brand-terracotta-deep)]"
                      : t.available
                        ? "font-medium text-[var(--color-brand-ink)] hover:bg-[var(--color-brand-hover)]"
                        : "font-medium text-[var(--color-brand-body-strong)] opacity-70"
                  }`}
                >
                  <span className={selected ? "" : "text-[var(--color-brand-body-strong)]"}>{ICONS[t.id]}</span>
                  <span className="min-w-0 flex-1 truncate">{t.label}</span>
                  {selected && <IconCheck size={16} />}
                </button>
              );
            })}
          </div>
          <p className="type-meta border-t border-[var(--color-brand-divider)] px-4 py-2.5">Coming soon: Dark and Match my device.</p>
        </MenuPanel>
      )}
    </div>
  );
}
