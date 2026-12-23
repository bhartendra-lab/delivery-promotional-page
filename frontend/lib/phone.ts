// lib/phone.ts — the one place the frontend reads, validates and writes phone
// numbers. Pure, so it is shared by the PhoneInput control, the pages that
// submit it, and display code.
//
// Two shapes:
//
//  - The VALUE every phone field holds and sends to the API: "" when nothing is
//    typed, else "+<dial code><national number>", digits only after the "+"
//    ("+919876543210", "+447400123456"). The backend's normalizePhoneNumber
//    treats a leading "+" as international and never adds +91 to it.
//  - What the API STORES and returns: the same digits without the "+"
//    ("919876543210"). Older rows may hold a bare 10-digit Indian mobile.
//    parsePhone reads both, and any "+"-prefixed value.

import {
  DEFAULT_PHONE_COUNTRY_ISO,
  PHONE_COUNTRIES,
  type PhoneCountry,
} from "./phone-countries.ts";

export { PHONE_COUNTRIES, DEFAULT_PHONE_COUNTRY_ISO, type PhoneCountry };

export const DEFAULT_PHONE_COUNTRY: PhoneCountry = PHONE_COUNTRIES.find(
  (c) => c.iso === DEFAULT_PHONE_COUNTRY_ISO,
)!;

export function phoneCountryByIso(iso: string | null | undefined): PhoneCountry | undefined {
  if (!iso) return undefined;
  const upper = iso.toUpperCase();
  return PHONE_COUNTRIES.find((c) => c.iso === upper);
}

/** National digits as typed: digits only, without a trunk 0, capped at the country's longest length. */
export function cleanNational(typed: string, country: PhoneCountry): string {
  const max = Math.max(...country.lengths);
  return typed.replace(/\D/g, "").replace(/^0+/, "").slice(0, max);
}

/** The field value for a country and national number: "" when there are no digits. */
export function toPhoneValue(country: PhoneCountry, national: string): string {
  const digits = national.replace(/\D/g, "");
  return digits ? `+${country.dial}${digits}` : "";
}

export type ParsedPhone = { country: PhoneCountry; national: string };

/**
 * Reads any phone shape this app meets: the field value ("+447400123456"),
 * the stored form ("447400123456", "919876543210"), a bare 10-digit Indian
 * mobile, or something typed or pasted with spaces and dashes.
 *
 * Returns null for an empty or unplaceable value. When two countries share a
 * dial code (+1 is the US and Canada) `prefer` breaks the tie; else the first
 * listed wins.
 */
export function parsePhone(raw: string | null | undefined, prefer?: string): ParsedPhone | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const explicit = text.startsWith("+") || /^00[1-9]/.test(text.replace(/[\s\-().]/g, ""));
  const digits = text.replace(/\D/g, "").replace(/^0+/, "");
  if (!digits) return null;

  // A bare 10-digit number written without "+" is an Indian mobile, the same
  // rule the backend applies.
  if (!explicit && digits.length === 10) {
    return { country: DEFAULT_PHONE_COUNTRY, national: digits };
  }

  // The country already chosen wins when its dial code fits: a number being
  // typed under it must never be re-read as a longer dial code.
  const preferred = prefer ? phoneCountryByIso(prefer) : undefined;
  if (preferred && digits.startsWith(preferred.dial)) {
    return { country: preferred, national: digits.slice(preferred.dial.length) };
  }

  // Longest dial code first, so "971..." is the UAE, not something under "97".
  const candidates = PHONE_COUNTRIES.filter((c) => digits.startsWith(c.dial)).sort(
    (a, b) => b.dial.length - a.dial.length,
  );
  if (candidates.length === 0) return null;
  const longest = candidates[0].dial.length;
  const sameDial = candidates.filter((c) => c.dial.length === longest);
  const country = sameDial.find((c) => c.iso === prefer?.toUpperCase()) ?? sameDial[0];
  return { country, national: digits.slice(country.dial.length) };
}

/** True when the national number has one of the country's allowed lengths (and first digits). */
export function isValidNational(country: PhoneCountry, national: string): boolean {
  if (!country.lengths.includes(national.length) || !/^\d+$/.test(national)) return false;
  return !country.firstDigits || country.firstDigits.includes(national[0]);
}

/** True when a field value (or stored number) is a complete number for a listed country. */
export function isValidPhone(raw: string | null | undefined): boolean {
  const parsed = parsePhone(raw);
  return !!parsed && isValidNational(parsed.country, parsed.national);
}

/** The digits the backend stores for this value ("919876543210"), or null if it is not a valid number. */
export function storedPhoneDigits(raw: string | null | undefined): string | null {
  const parsed = parsePhone(raw);
  if (!parsed || !isValidNational(parsed.country, parsed.national)) return null;
  return `${parsed.country.dial}${parsed.national}`;
}

/** True when two values name the same number, however each was written. */
export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = storedPhoneDigits(a);
  return x !== null && x === storedPhoneDigits(b);
}

/** National digits grouped like the country's example ("98765 43210", "7400 123456"). */
export function groupNational(country: PhoneCountry, national: string): string {
  const groups = country.example.split(" ").map((g) => g.length);
  // Only group a number whose length matches the example; else plain digits.
  if (groups.reduce((s, n) => s + n, 0) !== national.length) return national;
  const parts: string[] = [];
  let at = 0;
  for (const n of groups) {
    parts.push(national.slice(at, at + n));
    at += n;
  }
  return parts.join(" ");
}

/**
 * "+91 98765 43210", "+44 7400 123456". A value that cannot be placed is shown
 * as it was given, trimmed: better read than guessed at.
 */
export function formatPhone(raw: string | null | undefined): string {
  const parsed = parsePhone(raw);
  if (!parsed) return (raw ?? "").trim();
  return `+${parsed.country.dial} ${groupNational(parsed.country, parsed.national)}`;
}

/** "+91 98••• ••210": the dial code, then the national number with its middle hidden. */
export function maskPhone(raw: string | null | undefined): string {
  const parsed = parsePhone(raw);
  if (!parsed) return "";
  const n = parsed.national;
  if (n.length < 6) return `+${parsed.country.dial} ••••`;
  return `+${parsed.country.dial} ${n.slice(0, 2)}••• ••${n.slice(-3)}`;
}

/** Countries matching a search: name, ISO code, or dial code ("44", "+44"). India-first order is kept. */
export function searchPhoneCountries(query: string): PhoneCountry[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...PHONE_COUNTRIES];
  const dialQuery = q.replace(/^\+/, "");
  const isDial = /^\d+$/.test(dialQuery);
  const scored = PHONE_COUNTRIES.map((c) => {
    const name = c.name.toLowerCase();
    let score = -1;
    if (isDial) {
      if (c.dial === dialQuery) score = 0;
      else if (c.dial.startsWith(dialQuery)) score = 1;
    } else if (c.iso.toLowerCase() === q) score = 0;
    else if (name.startsWith(q)) score = 1;
    else if (name.split(/\s+/).some((w) => w.startsWith(q))) score = 2;
    else if (name.includes(q)) score = 3;
    return { c, score };
  }).filter((x) => x.score >= 0);
  return scored.sort((a, b) => a.score - b.score).map((x) => x.c);
}

/** Any phone shape as a PhoneInput value ("+919876543210"), or "" when it cannot be placed. */
export function phoneFieldValue(raw: string | null | undefined): string {
  const parsed = parsePhone(raw);
  return parsed ? toPhoneValue(parsed.country, cleanNational(parsed.national, parsed.country)) : "";
}
