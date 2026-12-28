import { EVENT_TYPES } from "./types.ts";

/* Event types beyond the listed ones. A Studio picks "Other" and types its own
 * ("Baby shower"); what it typed IS the event's type, stored and shown like any
 * other. "Other" itself is only a chip and is never sent.
 *
 * Mirrors the backend's utils/event-type.utils.js, which has the final say, so
 * the two must change together. */

export const OTHER_EVENT_TYPE = "Other";

/** Longest event type a Studio may type. Mirrors the backend's EVENT_TYPE_MAX. */
export const EVENT_TYPE_MAX = 30;

/** Every chip the two event forms offer, "Other" last. */
export const EVENT_TYPE_CHOICES: readonly string[] = [...EVENT_TYPES, OTHER_EVENT_TYPE];

/** Say nothing about the event. "Event" is also the placeholder normalizeMeta
 *  gives an event whose type is unknown. */
const RESERVED = new Set(["other", "event"]);

/** Letters of any script (with their joiners), numbers, everyday punctuation. */
const ALLOWED = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}\u200c\u200d &'’.,/()+-]*$/u;

/** An event type as it is stored: whitespace collapsed, and a listed type typed
 *  by hand ("wedding") turned into that listed type. */
export function normalizeEventType(value: string | null | undefined): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  return EVENT_TYPES.find((type) => type.toLowerCase() === text.toLowerCase()) ?? text;
}

export function isListedEventType(type: string | null | undefined): boolean {
  return EVENT_TYPES.some((t) => t === type);
}

/** What is wrong with a type typed under "Other", or null when it can be saved. */
export function eventTypeError(value: string): string | null {
  const type = normalizeEventType(value);
  if (isListedEventType(type)) return null;
  if (!type || RESERVED.has(type.toLowerCase())) return "Enter the type of event, like Baby shower";
  if (type.length > EVENT_TYPE_MAX) return `Keep the event type to ${EVENT_TYPE_MAX} characters`;
  if (!ALLOWED.test(type) || !/\p{L}/u.test(type)) return "Use letters and numbers for the event type";
  return null;
}

/** `value` as `update-booking` will accept it, or undefined when it will not.
 *  A caller passing an event's current type through must drop one it cannot
 *  vouch for (the "Event" placeholder) rather than have the save refused. */
export function savableEventType(value: string | null | undefined): string | undefined {
  const type = normalizeEventType(value);
  return eventTypeError(type) ? undefined : type;
}

/** How a stored type fills the form: which chip is on, and the text under "Other".
 *  An event with no known type starts with no chip chosen. */
export function eventTypeFormValue(stored: string): { choice: string | null; custom: string } {
  const type = savableEventType(stored);
  if (!type) return { choice: null, custom: "" };
  return isListedEventType(type) ? { choice: type, custom: "" } : { choice: OTHER_EVENT_TYPE, custom: type };
}

/** The type for analytics, which only ever sees a fixed list: anything a Studio
 *  typed is reported as "Other". */
export function analyticsEventType(type: string | null | undefined): string | undefined {
  if (!type) return undefined;
  return isListedEventType(type) ? type : OTHER_EVENT_TYPE;
}
