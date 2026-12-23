"use client";

import { useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react";
import {
  DEFAULT_PHONE_COUNTRY,
  cleanNational,
  parsePhone,
  phoneCountryByIso,
  searchPhoneCountries,
  toPhoneValue,
  type PhoneCountry,
} from "@/lib/phone";

/** Colours for PhoneInput on a themed surface. */
export type PhoneInputTheme = {
  /** The field's fill. */
  field: string;
  border: string;
  /** The field's edge while focused. */
  focus: string;
  text: string;
  muted: string;
  /** The country list's fill; the field's when omitted. */
  panel?: string;
  /** The highlighted row. */
  hover?: string;
  /** The chosen country's text. */
  accent?: string;
  radius: string | number;
  font?: string;
};

// Corner radius: the theme's when given, else the dashboard's field radius.
const RADIUS = "rounded-[var(--pi-radius,var(--radius-field))]";
const RADIUS_L = "rounded-l-[var(--pi-radius,var(--radius-field))]";
const RADIUS_R = "rounded-r-[var(--pi-radius,var(--radius-field))]";

/**
 * The one phone-number control in the app: a country picker (flag and dial
 * code, India +91 by default) and the national number beside it.
 *
 * VALUE: "" while no digits are typed, else "+<dial code><national number>"
 * ("+919876543210", "+447400123456"), which is what every API that takes a
 * WhatsApp number accepts. `value` may also be given in the stored form the
 * API returns ("919876543210") or a bare 10-digit Indian mobile; it is read
 * with parsePhone. Validate with isValidPhone from lib/phone.
 *
 * The country list is only the countries our WhatsApp messages reach (see
 * lib/phone-countries.ts). The picker opens a searchable list: type a country
 * name, an ISO code or a dial code ("44", "+44"); arrow keys move, Enter
 * picks, Escape closes. Pasting a full "+44 7400 123456" into the number box
 * switches the country.
 *
 * The bare control, with no label of its own, so each caller owns its label,
 * hint and error line.
 */
export function PhoneInput({
  id,
  value,
  onChange,
  defaultCountry,
  placeholder,
  required,
  disabled,
  invalid,
  autoComplete = "tel-national",
  autoFocus,
  size = "md",
  leading,
  inputRef,
  className = "",
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
  theme,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  /** ISO code of the country shown while `value` is empty. India when omitted. */
  defaultCountry?: string;
  /** Defaults to the chosen country's example number. */
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  /** Marks the field as failing validation (border and `aria-invalid`). */
  invalid?: boolean;
  autoComplete?: string;
  autoFocus?: boolean;
  /** "md" is the dashboard's 40px field, "lg" the 48px studio sign-in field,
   *  "xl" the guest sign-in's 52px bold field. */
  size?: "md" | "lg" | "xl";
  /** An icon shown before the flag (the sign-in pages show WhatsApp's). */
  leading?: ReactNode;
  /** The number <input>, for callers that focus it or read it. */
  inputRef?: Ref<HTMLInputElement>;
  /** Extra classes for the outer box (layout only). */
  className?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  /** Colours for a surface that is not the dashboard's (the guest gallery's
   *  per-studio theme). Omitted, the brand tokens are used. */
  theme?: PhoneInputTheme;
}) {
  const fallback = phoneCountryByIso(defaultCountry) ?? DEFAULT_PHONE_COUNTRY;
  const [country, setCountry] = useState<PhoneCountry>(() => parsePhone(value)?.country ?? fallback);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);

  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const numberRef = useRef<HTMLInputElement | null>(null);
  // The caller's ref gets the number <input>.
  useImperativeHandle(inputRef, () => numberRef.current as HTMLInputElement, []);
  const uid = useId();
  const listId = `${uid}-countries`;

  // A value names its own country (a saved number loading, a campaign fill);
  // `country` is the one picked, shown while the value is empty.
  const parsed = parsePhone(value, country.iso);
  const shownCountry = parsed?.country ?? country;
  const national = parsed ? parsed.national : "";

  const results = useMemo(() => searchPhoneCountries(query), [query]);

  function openList() {
    if (disabled) return;
    setQuery("");
    setActive(Math.max(0, searchPhoneCountries("").findIndex((c) => c.iso === shownCountry.iso)));
    setOpen(true);
  }

  function closeList(focusTrigger: boolean) {
    setOpen(false);
    if (focusTrigger) triggerRef.current?.focus();
  }

  function pick(next: PhoneCountry) {
    setCountry(next);
    setOpen(false);
    onChange(toPhoneValue(next, cleanNational(national, next)));
    // Straight on to the number: the usual next thing to do.
    requestAnimationFrame(() => numberRef.current?.focus());
  }

  // Focus the search box on open, keep the active row in view, and close on
  // a click anywhere outside.
  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    wrapRef.current?.scrollIntoView?.({ block: "nearest" });
    function onPointerDown(e: PointerEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    row?.scrollIntoView?.({ block: "nearest" });
  }, [active, open]);

  function onSearchKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(results.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(Math.max(0, results.length - 1));
    } else if (e.key === "Enter") {
      // Never submits the surrounding form.
      e.preventDefault();
      const chosen = results[active];
      if (chosen) pick(chosen);
    } else if (e.key === "Escape") {
      // One Escape closes the list, not the dialog around it too.
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      closeList(true);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  function onNumberChange(raw: string) {
    // A full international number pasted or autofilled names its country.
    const trimmed = raw.trim();
    if (trimmed.startsWith("+") || /^00[1-9]/.test(trimmed)) {
      const pasted = parsePhone(trimmed, shownCountry.iso);
      if (pasted) {
        setCountry(pasted.country);
        onChange(toPhoneValue(pasted.country, cleanNational(pasted.national, pasted.country)));
        return;
      }
    }
    // Indian numbers are often pasted as "91 98765 43210" or "098765 43210".
    let digits = raw.replace(/\D/g, "");
    const max = Math.max(...shownCountry.lengths);
    if (digits.length > max && digits.startsWith(shownCountry.dial)) digits = digits.slice(shownCountry.dial.length);
    onChange(toPhoneValue(shownCountry, cleanNational(digits, shownCountry)));
  }

  const height = size === "xl" ? "h-[52px]" : size === "lg" ? "h-12" : "h-10";
  const textSize =
    size === "xl" ? "text-[15.5px] font-bold" : size === "lg" ? "text-base tracking-wide" : "text-sm";
  const themeVars = theme
    ? ({
        "--pi-bg": theme.field,
        "--pi-border": theme.border,
        "--pi-focus": theme.focus,
        "--pi-text": theme.text,
        "--pi-muted": theme.muted,
        "--pi-panel": theme.panel ?? theme.field,
        "--pi-hover": theme.hover ?? theme.field,
        "--pi-accent": theme.accent ?? theme.focus,
        "--pi-radius": typeof theme.radius === "number" ? `${theme.radius}px` : theme.radius,
        fontFamily: theme.font,
      } as CSSProperties)
    : undefined;
  const activeId = open && results[active] ? `${uid}-opt-${results[active].iso}` : undefined;

  return (
    <div ref={wrapRef} className={`relative ${className}`} style={themeVars}>
      <div
        className={`flex ${height} items-center ${RADIUS} border ${theme ? "border-[1.5px]" : ""} bg-[var(--pi-bg,var(--color-brand-surface-raised))] transition-colors focus-within:border-[var(--pi-focus,var(--color-brand-outline))] ${
          invalid ? "border-[var(--color-brand-danger)]" : "border-[var(--pi-border,var(--color-brand-control))]"
        } ${disabled ? "opacity-60" : ""}`}
      >
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          onClick={() => (open ? closeList(false) : openList())}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              openList();
            }
          }}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-label={`Country code: ${shownCountry.name} +${shownCountry.dial}. Change country`}
          className={`brand-focus flex h-full shrink-0 items-center gap-1.5 ${RADIUS_L} border-r border-[var(--pi-border,var(--color-brand-border))] pl-3 pr-2 ${textSize} ${size === "xl" ? "" : "font-medium"} text-[var(--pi-text,var(--color-brand-ink))] transition-colors hover:bg-[var(--pi-hover,var(--color-brand-hover))] disabled:cursor-not-allowed disabled:hover:bg-transparent`}
        >
          {leading && <span className="flex items-center text-[var(--pi-muted,var(--color-brand-muted))]">{leading}</span>}
          <span aria-hidden="true" className="text-base leading-none">
            {shownCountry.flag}
          </span>
          <span className="tabular-nums">+{shownCountry.dial}</span>
          <svg
            aria-hidden="true"
            viewBox="0 0 12 12"
            className={`h-3 w-3 text-[var(--pi-muted,var(--color-brand-muted))] transition-transform ${open ? "rotate-180" : ""}`}
          >
            <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <input
          ref={numberRef}
          id={id}
          type="tel"
          inputMode="tel"
          value={national}
          onChange={(e) => onNumberChange(e.target.value)}
          required={required}
          disabled={disabled}
          autoFocus={autoFocus}
          placeholder={placeholder ?? shownCountry.example}
          autoComplete={autoComplete}
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          aria-describedby={ariaDescribedBy}
          className={`brand-focus h-full min-w-0 flex-1 ${RADIUS_R} bg-transparent px-3 ${textSize} tabular-nums text-[var(--pi-text,var(--color-brand-ink))] outline-none placeholder:text-[var(--pi-muted,var(--color-brand-muted))] placeholder:font-normal disabled:cursor-not-allowed`}
        />
      </div>

      {open && (
        <div className={`absolute left-0 z-50 mt-1.5 w-full min-w-[16rem] max-w-[calc(100vw-2rem)] overflow-hidden ${RADIUS} border border-[var(--pi-border,var(--color-brand-border))] bg-[var(--pi-panel,var(--color-brand-surface-raised))] shadow-[0_12px_32px_-12px_rgba(42,34,24,0.35)] sm:w-80`}>
          <div className="border-b border-[var(--pi-border,var(--color-brand-divider))] p-2">
            <input
              ref={searchRef}
              type="text"
              role="combobox"
              aria-expanded="true"
              aria-controls={listId}
              aria-activedescendant={activeId}
              aria-autocomplete="list"
              aria-label="Search countries by name or code"
              placeholder="Search country or code"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onSearchKeyDown}
              className={`brand-focus h-9 w-full ${RADIUS} border border-[var(--pi-border,var(--color-brand-border))] bg-[var(--pi-bg,var(--color-brand-bg))] px-3 text-sm text-[var(--pi-text,var(--color-brand-ink))] outline-none placeholder:text-[var(--pi-muted,var(--color-brand-muted))] focus:border-[var(--pi-focus,var(--color-brand-outline))]`}
            />
          </div>
          <ul ref={listRef} id={listId} role="listbox" aria-label="Countries" className="max-h-64 overflow-y-auto overscroll-contain py-1">
            {results.length === 0 && (
              <li className="px-3 py-3 text-sm text-[var(--pi-muted,var(--color-brand-muted))]">
                No match. WhatsApp numbers can be added for the countries listed here.
              </li>
            )}
            {results.map((c, i) => {
              const selected = c.iso === shownCountry.iso;
              return (
                <li
                  key={c.iso}
                  id={`${uid}-opt-${c.iso}`}
                  data-index={i}
                  role="option"
                  aria-selected={selected}
                  onPointerMove={() => setActive(i)}
                  onClick={() => pick(c)}
                  className={`flex min-h-11 cursor-pointer items-center gap-3 px-3 text-sm sm:min-h-9 ${
                    i === active ? "bg-[var(--pi-hover,var(--color-brand-hover))]" : ""
                  } ${selected ? "font-semibold text-[var(--pi-accent,var(--color-brand-terracotta-deep))]" : "text-[var(--pi-text,var(--color-brand-ink))]"}`}
                >
                  <span aria-hidden="true" className="text-base leading-none">
                    {c.flag}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  <span className="tabular-nums text-[var(--pi-muted,var(--color-brand-muted))]">+{c.dial}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
