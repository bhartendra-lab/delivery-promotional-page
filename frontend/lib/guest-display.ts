/**
 * How a Guest row shows what is stored. Display only: the stored value is never
 * touched, and the export still carries it exactly as saved.
 */

import { formatPhone, isValidPhone } from "./phone.ts";

/** `+91 98273 88808`, `+44 7400 123456`: a complete number for a listed
 *  country however it was stored (`919827388808`, `+919827388808`,
 *  `9827388808`, with spaces or dashes). Anything else is shown as it is,
 *  trimmed: a number we cannot place is better read than guessed at. Not
 *  masked: studios use these numbers as leads. */
export function formatPhoneForDisplay(phone: string | null | undefined): string {
  const raw = (phone ?? "").trim();
  if (!raw) return "";
  return isValidPhone(raw) ? formatPhone(raw) : raw;
}

/** A name with the whitespace tidied (trimmed, runs collapsed), nothing else. */
export function tidyName(name: string | null | undefined): string {
  return (name ?? "").trim().replace(/\s+/g, " ");
}
