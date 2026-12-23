import type { ClientInvites, EventClient, EventClientRole, EventExpiryChoice } from "./types";
import { isValidPhone, storedPhoneDigits } from "./phone.ts";

/**
 * Who an event is for, how a couple event is named, and when a storage plan
 * event expires: the pure rules behind the "Add new event" modal and the
 * expiry control in "Edit event details".
 *
 * Client-side mirror of the backend's rules (backend: `isCoupleEventType`,
 * `coupleEventName` and `sanitizeEventClients` in src/utils/bookings.utils.js,
 * and `resolveEventExpiry` in src/utils/ist-time.utils.js). The backend is the
 * authority and repeats every check; this exists so the modal can preview the
 * event name and the expiry date, and point at the wrong field, before
 * anything is sent. A preview that promised a different name or day than the
 * server stores would be worse than no preview.
 *
 * If you change a rule here, change it there in the same commit.
 *
 * Dependency-free on purpose (type-only imports, plus the pure lib/phone), so `node --test` can load it
 * directly.
 */

/* ── couple events ──────────────────────────────────────────────────────── */

/** Event types that are about two people. These ask for a Bride and a Groom
 *  instead of an event name. */
export const COUPLE_EVENT_TYPES: readonly string[] = ["Wedding", "Pre-wedding", "Engagement", "Anniversary"];

export function isCoupleEventType(type: string | null | undefined): boolean {
  return typeof type === "string" && COUPLE_EVENT_TYPES.includes(type);
}

const collapseWhitespace = (value: string | null | undefined): string =>
  String(value ?? "").replace(/\s+/g, " ").trim();

/** The first whitespace-separated word of a name, or "" when there is none. */
export function firstNameOf(name: string | null | undefined): string {
  return collapseWhitespace(name).split(" ")[0] ?? "";
}

/** A couple event's name: the two first names, Bride first. */
export function coupleEventName(brideName: string, groomName: string): string {
  return `${firstNameOf(brideName)} & ${firstNameOf(groomName)}`;
}

/** The live "Event name: Aanya & Rohan" preview, or null until BOTH first
 *  names exist (half a name is not worth announcing). */
export function coupleEventNamePreview(brideName: string, groomName: string): string | null {
  return firstNameOf(brideName) && firstNameOf(groomName) ? coupleEventName(brideName, groomName) : null;
}

/**
 * The Event name field of a couple event: what it shows, and what is sent.
 *
 * It shows the live "Aanya & Rohan" preview until the Studio types in it; from
 * then on it shows what they typed, even when they later change a name above.
 * What is sent is that text trimmed, or nothing when it is empty (the backend
 * then names the event from the couple), so a couple event is always named.
 */
export function coupleEventNameField(args: { preview: string | null; edited: boolean; typed: string }): {
  value: string;
  send: string | null;
} {
  const value = args.edited ? args.typed : (args.preview ?? "");
  const trimmed = collapseWhitespace(value);
  return { value, send: trimmed ? trimmed : null };
}

/* ── the people ─────────────────────────────────────────────────────────── */

/** Most people one event may be created with, Bride and Groom included. */
export const EVENT_CLIENTS_MAX = 6;
/** Longest name the Studio may type for one of them. */
export const EVENT_CLIENT_NAME_MAX = 60;
/** True when a typed WhatsApp number is complete for its country (see lib/phone). */
export const isCompletePhone = (phone: string): boolean => isValidPhone(phone);

/** The same number however it was typed, for spotting two people on one number. */
const phoneKey = (phone: string): string => storedPhoneDigits(phone) ?? phone;

/** Shown under a WhatsApp number that is started but not complete. */
export const PHONE_INCOMPLETE = "Enter a valid WhatsApp number";

/** One row of the people form, as the Studio is typing it. */
export type PersonDraft = {
  /** Stable for the life of the row; keys its fields and its errors. */
  id: string;
  role: EventClientRole;
  name: string;
  /** The PhoneInput value: "" or "+<dial code><number>". */
  phone: string;
};

/** The key an error is stored under, and the DOM id of the field it is about. */
export const eventField = {
  eventName: "event-name",
  personName: (id: string) => `person-${id}-name`,
  personPhone: (id: string) => `person-${id}-phone`,
  expiry: "event-expiry",
  expiryDate: "event-expiry-date",
} as const;

/** True once at least one person has a complete number: only then is there
 *  anybody to message, and only then is the WhatsApp checkbox worth showing. */
export function hasCompleteNumber(people: PersonDraft[]): boolean {
  return people.some((person) => isCompletePhone(person.phone));
}

/** A row nobody has typed in. Dropped silently, never an error. */
const isEmptyRow = (person: PersonDraft): boolean => !collapseWhitespace(person.name) && !person.phone;

export type EventDraft = {
  /** A couple type: Bride and Groom name the event, and both are required. */
  couple: boolean;
  /** The typed event name. Ignored on a couple type. */
  eventName: string;
  /** The rows on screen, in display order. */
  people: PersonDraft[];
  expiry: {
    /** Storage plans only. When false the expiry is neither checked nor sent. */
    required: boolean;
    choice: EventExpiryChoice | null;
    /** "YYYY-MM-DD", used with "custom". */
    date: string;
  };
  nowMs?: number;
};

export type EventDraftResult = {
  /** Field key (see `eventField`) to the sentence shown under that field. */
  errors: Record<string, string>;
  /** The first invalid field in reading order, for focus. Null when valid. */
  firstInvalid: string | null;
  /** The people to send, with empty rows dropped. Meaningful when valid. */
  clients: EventClient[];
};

/**
 * Check the whole form at once, on submit. Returns every problem (so each
 * field can show its own message) and which one comes first on screen.
 *
 *  - A couple type needs the Bride's and the Groom's names. Every other type
 *    needs an event name; its Clients' names are optional.
 *  - A number that was started must be complete for its country.
 *  - No two people may share a number; the LATER row is the one marked, since
 *    that is the one the Studio just typed.
 *  - A row with neither a name nor a number is dropped, not flagged (the
 *    Bride and Groom rows excepted: their names are required).
 */
export function validateEventDraft(draft: EventDraft): EventDraftResult {
  const errors: Record<string, string> = {};
  const order: string[] = [];
  const flag = (key: string, message: string) => {
    if (!(key in errors)) {
      errors[key] = message;
      order.push(key);
    }
  };

  if (!draft.couple && !collapseWhitespace(draft.eventName)) {
    flag(eventField.eventName, "Enter an event name");
  }

  const clients: EventClient[] = [];
  const seenPhones = new Set<string>();
  for (const person of draft.people) {
    const role: EventClientRole = draft.couple ? person.role : "client";
    const isCouple = role === "bride" || role === "groom";
    if (!isCouple && isEmptyRow(person)) continue;

    const name = collapseWhitespace(person.name).slice(0, EVENT_CLIENT_NAME_MAX).trim();
    if (isCouple && !name) {
      flag(eventField.personName(person.id), `Enter ${COUPLE_ROLE_LABEL[role]}'s name`);
    }

    if (person.phone) {
      if (!isCompletePhone(person.phone)) {
        flag(eventField.personPhone(person.id), PHONE_INCOMPLETE);
      } else if (seenPhones.has(phoneKey(person.phone))) {
        flag(eventField.personPhone(person.id), "This number is already used above");
      } else {
        seenPhones.add(phoneKey(person.phone));
      }
    }

    clients.push({ role, ...(name ? { name } : {}), ...(person.phone ? { phone: person.phone } : {}) });
  }

  if (draft.expiry.required) {
    if (!draft.expiry.choice) {
      flag(eventField.expiry, "Choose when this event expires");
    } else if (draft.expiry.choice === "custom") {
      if (!draft.expiry.date) {
        flag(eventField.expiryDate, "Pick a date");
      } else {
        try {
          resolveEventExpiry({ choice: "custom", date: draft.expiry.date, nowMs: draft.nowMs });
        } catch (err) {
          flag(eventField.expiryDate, err instanceof Error ? err.message : "Pick a date");
        }
      }
    }
  }

  return { errors, firstInvalid: order[0] ?? null, clients };
}

/* ── event expiry ───────────────────────────────────────────────────────── */

/** The five answers, in the order the chips show them. */
export const EVENT_EXPIRY_OPTIONS: ReadonlyArray<{ value: EventExpiryChoice; label: string }> = [
  { value: "1m", label: "1 month" },
  { value: "3m", label: "3 months" },
  { value: "6m", label: "6 months" },
  { value: "never", label: "Never" },
  { value: "custom", label: "Custom date" },
];

const DAY_MS = 24 * 60 * 60 * 1000;
/** IST is a fixed UTC+05:30 with no DST, so a constant offset is exact. */
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const EVENT_EXPIRY_PRESET_MONTHS: Partial<Record<EventExpiryChoice, number>> = { "1m": 1, "3m": 3, "6m": 6 };
/** A custom date further out than this is a typo, not a plan. */
const EVENT_EXPIRY_MAX_YEARS = 10;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const pad2 = (n: number): string => String(n).padStart(2, "0");

/** Epoch ms of 23:59:59.999 IST on the given calendar day (month is 0-based). */
const istEndOfDay = (year: number, month: number, day: number): number =>
  Date.UTC(year, month, day) + DAY_MS - 1 - IST_OFFSET_MS;

/** The IST calendar day `ms` falls on, as its three numbers. */
function istDayOf(ms: number): { year: number; month: number; day: number } {
  const d = new Date(ms + IST_OFFSET_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate() };
}

/**
 * Turn the Studio's expiry answer into the instant the event is archived: the
 * END of that day in IST, or null for "never". Throws an Error with a sentence
 * the Studio can read. Same rules, same messages, as the backend's function of
 * the same name:
 *
 *  - a preset counts calendar months from TODAY (the IST day of `nowMs`), with
 *    the day clamped to the target month's last one (31 Aug plus 6 months is
 *    28 or 29 Feb);
 *  - a custom date must be tomorrow (IST) or later, and at most 10 years out.
 */
export function resolveEventExpiry({
  choice,
  date,
  nowMs = Date.now(),
}: {
  choice: EventExpiryChoice | null | undefined;
  date?: string | null;
  nowMs?: number;
}): { choice: EventExpiryChoice; at: number | null } {
  if (choice === "never") return { choice, at: null };
  const { year, month, day } = istDayOf(nowMs);

  const months = choice ? EVENT_EXPIRY_PRESET_MONTHS[choice] : undefined;
  if (choice && months) {
    const targetIndex = month + months;
    const targetYear = year + Math.floor(targetIndex / 12);
    const targetMonth = targetIndex % 12;
    // Day 0 of the following month is the last day of the target one.
    const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    return { choice, at: istEndOfDay(targetYear, targetMonth, Math.min(day, lastDay)) };
  }

  if (choice === "custom") {
    const match = typeof date === "string" ? DATE_ONLY.exec(date) : null;
    if (!match) throw new Error("Pick a valid expiry date");
    const [y, m, d] = match.slice(1).map(Number);
    const probe = new Date(Date.UTC(y, m - 1, d));
    if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) {
      throw new Error("Pick a valid expiry date");
    }
    const at = istEndOfDay(y, m - 1, d);
    if (at <= istEndOfDay(year, month, day)) {
      throw new Error("The expiry date must be tomorrow or later");
    }
    if (at > istEndOfDay(year + EVENT_EXPIRY_MAX_YEARS, month, day)) {
      throw new Error(`The expiry date can be at most ${EVENT_EXPIRY_MAX_YEARS} years away`);
    }
    return { choice, at };
  }

  throw new Error("Choose when this event expires");
}

/** "7 Jan 2027": the IST calendar day an expiry instant falls on. */
export function formatExpiryDay(at: number): string {
  const { year, month, day } = istDayOf(at);
  return `${day} ${MONTHS[month]} ${year}`;
}

/** A date input the Studio started typing but did not finish reads as empty,
 *  which would save no date (or keep the old one) without a word. */
export const UNFINISHED_DATE_MESSAGE = "Finish the date, or clear it";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * A date input's value spelled out, "Saturday, 6 Dec 2026", for the line under
 * the field. The browser draws the field in the computer's own order (MM/DD on
 * a US-English machine, DD/MM on an Indian one), so this is what tells the
 * Studio which date they actually picked. Null for an empty or unfinished date.
 */
export function dateInWords(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return `${WEEKDAYS[weekday]}, ${day} ${MONTHS[month - 1]} ${year}`;
}

/** "YYYY-MM-DD" for the IST day `ms` falls on: a date input's value. */
export function istDateInputOf(ms: number): string {
  const { year, month, day } = istDayOf(ms);
  return `${year}-${pad2(month + 1)}-${pad2(day)}`;
}

/** How far back and ahead an Event date may be set. Back-dated events and
 *  advance bookings are both normal; a date decades away is a typo. */
export const EVENT_DATE_YEARS_BACK = 5;
export const EVENT_DATE_YEARS_AHEAD = 2;

/** The Event date input's `min` and `max` (YYYY-MM-DD, IST), around today. */
export function eventDateBounds(nowMs: number = Date.now()): { min: string; max: string } {
  const { year, month, day } = istDayOf(nowMs);
  const at = (y: number) => `${y}-${pad2(month + 1)}-${pad2(Math.min(day, month === 1 ? 28 : day))}`;
  return { min: at(year - EVENT_DATE_YEARS_BACK), max: at(year + EVENT_DATE_YEARS_AHEAD) };
}

/** Why this Event date (a date input's value) cannot be saved, or null. A typed
 *  date can step past the picker's min/max, so this is checked on submit too. */
export function eventDateError(value: string, nowMs: number = Date.now()): string | null {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return "Enter a valid date";
  const { min, max } = eventDateBounds(nowMs);
  if (value < min) return `Pick a date within the last ${EVENT_DATE_YEARS_BACK} years`;
  if (value > max) return `Pick a date within the next ${EVENT_DATE_YEARS_AHEAD} years`;
  return null;
}

/** The earliest custom expiry date: tomorrow in IST. A date input's `min`. */
export function tomorrowIstDateInput(nowMs: number = Date.now()): string {
  return istDateInputOf(nowMs + DAY_MS);
}

/**
 * The line under the expiry control: what will actually happen, named with a
 * real date, so "3 months" is never left for the Studio to work out.
 * `at` null is "never".
 *
 * Archiving does not close a gallery. It starts a 7 day countdown that Guests
 * can see, and the event's Clients are sent their memory lane link in that
 * evening's 9 PM run. An event that never expires sends it two months after
 * it was created, or when it is archived if that comes first.
 */
export function expiryOutcomeLine(at: number | null): string {
  return at == null
    ? "This gallery stays live until you archive it. Its Clients are sent their memory lane link two months after the event is created, or the evening you archive it if that comes first."
    : `This gallery is archived on ${formatExpiryDay(at)}. Guests keep it for 7 more days, with a countdown, and its Clients are sent their memory lane link that evening. Its photos are then deleted unless you restore it.`;
}

/** The outcome line for an answer still being chosen, or null when there is
 *  nothing to say yet (no choice, or a custom date that is missing or wrong). */
export function eventExpiryPreview({
  choice,
  date,
  nowMs = Date.now(),
}: {
  choice: EventExpiryChoice | null | undefined;
  date?: string | null;
  nowMs?: number;
}): string | null {
  if (!choice) return null;
  try {
    return expiryOutcomeLine(resolveEventExpiry({ choice, date, nowMs }).at);
  } catch {
    return null;
  }
}

/* ── after create ───────────────────────────────────────────────────────── */

/**
 * The toast the new event's page shows once, from what `create-booking` said
 * about the WhatsApp invitations. Null when there is nothing worth saying:
 * nobody was given a number, or the template is not live yet. WhatsApp is only
 * ever mentioned when something was sent or deliberately not sent.
 */
export function createdEventNotice(invites: ClientInvites | null | undefined): string | null {
  if (!invites) return null;
  if (invites.status === "sending" && invites.count > 0) {
    const who = invites.count === 1 ? "1 person" : `${invites.count} people`;
    return `Event created. Sending the gallery link to ${who} on WhatsApp.`;
  }
  if (invites.status === "skipped") return "Event created. Your Clients were not messaged.";
  return null;
}

/** sessionStorage key carrying that toast across the navigation to the new
 *  event. Written by the create modal, read once and removed by the event
 *  page: no URL change, and a refresh cannot replay it. */
export function createdEventNoticeKey(bookingId: string): string {
  return `event_created_notice_${bookingId}`;
}

/* ── after restore ──────────────────────────────────────────────────────── */

/**
 * Said when a restored event's own expiry had already passed. The backend
 * sets such an expiry back to Never (or the next nightly run would archive
 * the event again), and the Studio should hear that rather than discover it.
 * Shared by the two places an event can be restored from.
 */
export const RESTORED_WITH_EXPIRY_RESET =
  "Restored. Its expiry is now set to Never; change it in Edit event details.";

/* ── adding the couple's numbers later ──────────────────────────────────── */

export type CoupleRole = "bride" | "groom";

/**
 * What the Studio sees for each half of a couple. The stored roles stay
 * "bride" / "groom" (the backend's values), but the dashboard never assumes a
 * bride and a groom: every couple is shown as Partner 1 and Partner 2.
 */
export const COUPLE_ROLE_LABEL: Record<CoupleRole, string> = { bride: "Partner 1", groom: "Partner 2" };

/** One half of the couple that still has no number on record. `name` is the
 *  recorded name, or null on an event made before names were recorded (the
 *  Studio is then asked for one). */
export type CoupleSlot = { role: CoupleRole; name: string | null };

/**
 * The Bride and the Groom that still have no WhatsApp number, Bride first.
 * Empty on anything that is not a couple type, so the Access & Sharing card
 * only ever shows where a Bride and Groom exist. A role with no record at all
 * (an event made before `clients` existed) counts as missing, name unknown.
 * Mirrors the backend's planCoupleContacts, which is the authority.
 */
export function coupleSlotsMissingNumber(
  eventType: string | null | undefined,
  clients: EventClient[] | null | undefined,
): CoupleSlot[] {
  if (!isCoupleEventType(eventType)) return [];
  const list = Array.isArray(clients) ? clients : [];
  const slots: CoupleSlot[] = [];
  for (const role of ["bride", "groom"] as const) {
    const record = list.find((c) => c.role === role);
    if (record?.phone) continue;
    slots.push({ role, name: collapseWhitespace(record?.name) || null });
  }
  return slots;
}

/** The DOM id / error key of a couple row's field. */
export const coupleField = {
  name: (role: CoupleRole) => `couple-${role}-name`,
  phone: (role: CoupleRole) => `couple-${role}-phone`,
} as const;

export type CoupleContactDraft = { name: string; phone: string };

export type CoupleContactsResult = {
  errors: Record<string, string>;
  firstInvalid: string | null;
  /** What to send: only rows with a number. Meaningful when valid. */
  contacts: Array<{ role: CoupleRole; name?: string; phone: string }>;
};

/**
 * Check the couple card on submit. A row with no number is left out (the
 * Studio may have only one of the two). At least one number is needed; each
 * must be ten digits; the two must differ; and a row whose name is not on
 * record needs one typed.
 */
export function validateCoupleContacts(
  slots: CoupleSlot[],
  drafts: Partial<Record<CoupleRole, CoupleContactDraft>>,
): CoupleContactsResult {
  const errors: Record<string, string> = {};
  const order: string[] = [];
  const flag = (key: string, message: string) => {
    if (!(key in errors)) {
      errors[key] = message;
      order.push(key);
    }
  };
  const contacts: CoupleContactsResult["contacts"] = [];
  const seen = new Set<string>();
  for (const slot of slots) {
    const draft = drafts[slot.role] ?? { name: "", phone: "" };
    if (!draft.phone) continue;
    const typedName = collapseWhitespace(draft.name).slice(0, EVENT_CLIENT_NAME_MAX).trim();
    if (!slot.name && !typedName) {
      flag(coupleField.name(slot.role), `Enter ${COUPLE_ROLE_LABEL[slot.role]}'s name`);
    }
    if (!isCompletePhone(draft.phone)) {
      flag(coupleField.phone(slot.role), PHONE_INCOMPLETE);
    } else if (seen.has(phoneKey(draft.phone))) {
      flag(coupleField.phone(slot.role), "The two partners need different numbers");
    } else {
      seen.add(phoneKey(draft.phone));
    }
    contacts.push({ role: slot.role, ...(!slot.name && typedName ? { name: typedName } : {}), phone: draft.phone });
  }
  if (contacts.length === 0 && slots.length > 0) {
    flag(coupleField.phone(slots[0].role), PHONE_INCOMPLETE);
  }
  return { errors, firstInvalid: order[0] ?? null, contacts };
}

/**
 * The toast after numbers were added: who is now a Client, and what happened
 * on WhatsApp. WhatsApp is mentioned only when something was sent or
 * deliberately not sent, as after create.
 */
export function coupleContactsNotice(names: string[], invites: ClientInvites | null | undefined): string {
  const firsts = names.map((n) => firstNameOf(n) || n).filter(Boolean);
  const who =
    firsts.length === 0
      ? "Number added."
      : firsts.length === 1
        ? `${firsts[0]} is now a Client.`
        : `${firsts.slice(0, -1).join(", ")} and ${firsts[firsts.length - 1]} are now Clients.`;
  if (invites?.status === "after_processing" && invites.count > 0) {
    return `${who} We'll send ${invites.count === 1 ? "them" : "each of them"} the gallery on WhatsApp as soon as it's ready.`;
  }
  if (invites?.status === "sending" && invites.count > 0) return `${who} Sending the gallery link on WhatsApp.`;
  if (invites?.status === "skipped") return `${who} Not messaged on WhatsApp.`;
  return who;
}

/* ── Clients' numbers after setup, on any event type ─────────────────────── */

/** True when at least one person on the event (couple or Client) has a number. */
export function hasClientNumber(clients: EventClient[] | null | undefined): boolean {
  return (Array.isArray(clients) ? clients : []).some((c) => !!c?.phone);
}

/**
 * What the "Add Clients" card can offer on an event that is not a couple type
 * (a couple event uses the Partner 1 / Partner 2 card instead): the names setup
 * recorded WITHOUT a number, offered first so the Studio only types the number,
 * and how many more people fit within EVENT_CLIENTS_MAX. Empty `room` and no
 * names: the card is not shown.
 */
export function eventClientsToAdd(
  eventType: string | null | undefined,
  clients: EventClient[] | null | undefined,
): { names: string[]; room: number } {
  if (isCoupleEventType(eventType)) return { names: [], room: 0 };
  const list = Array.isArray(clients) ? clients : [];
  const names = list.filter((c) => c?.role === "client" && !c.phone && collapseWhitespace(c.name)).map((c) => collapseWhitespace(c.name));
  return { names, room: Math.max(0, EVENT_CLIENTS_MAX - list.length) };
}

export type EventClientDraft = { name: string; phone: string };

/** The DOM id / error key of an "Add Clients" row's field. */
export const eventClientField = {
  name: (i: number) => `event-client-${i}-name`,
  phone: (i: number) => `event-client-${i}-phone`,
} as const;

/**
 * Check the "Add Clients" card on submit. A row with neither a name nor a
 * number is an untouched row and is left out; any other row needs both, a ten
 * digit number, and a number no other row has. At least one row is needed.
 * Mirrors the backend's planEventClientContacts, which is the authority.
 */
export function validateEventClients(drafts: EventClientDraft[]): {
  errors: Record<string, string>;
  firstInvalid: string | null;
  contacts: Array<{ name: string; phone: string }>;
} {
  const errors: Record<string, string> = {};
  const order: string[] = [];
  const flag = (key: string, message: string) => {
    if (!(key in errors)) {
      errors[key] = message;
      order.push(key);
    }
  };
  const contacts: Array<{ name: string; phone: string }> = [];
  const seen = new Set<string>();
  drafts.forEach((draft, i) => {
    const name = collapseWhitespace(draft.name).slice(0, EVENT_CLIENT_NAME_MAX).trim();
    if (!name && !draft.phone) return;
    if (!name) flag(eventClientField.name(i), "Enter the Client's name");
    if (!isCompletePhone(draft.phone)) flag(eventClientField.phone(i), PHONE_INCOMPLETE);
    else if (seen.has(phoneKey(draft.phone))) flag(eventClientField.phone(i), "Each person needs a different number");
    else seen.add(phoneKey(draft.phone));
    contacts.push({ name, phone: draft.phone });
  });
  if (contacts.length === 0 && drafts.length > 0) flag(eventClientField.phone(0), PHONE_INCOMPLETE);
  return { errors, firstInvalid: order[0] ?? null, contacts };
}

/* ── one person added by the Studio, at the access level it picks ──────── */

/** The level a person is added at. The same three as the Guest list. */
export type AddPersonAccess = "guest" | "host" | "client";

/**
 * The three choices, least access first. "guest" is the default: adding
 * someone never hands out the whole gallery unless the Studio picks it.
 * A Guest's note depends on the event (describeGuestAccess), so the list
 * passes that in; these are the fallback words.
 */
export const ADD_PERSON_LEVELS: ReadonlyArray<{ value: AddPersonAccess; label: string; note: string }> = [
  { value: "guest", label: "Guest", note: "Their own photos and public folders" },
  { value: "host", label: "Full access", note: "Every photo in the gallery" },
  { value: "client", label: "Client", note: "Every photo, always. Kept when the passcode changes" },
];

export const DEFAULT_ADD_PERSON_ACCESS: AddPersonAccess = "guest";

/**
 * Check the Add person form on submit: a name and a ten digit number. Mirrors
 * the backend's planStudioAddedGuest / planEventClientContacts, which decide.
 */
export function validateAddPerson(draft: EventClientDraft): {
  errors: { name?: string; phone?: string };
  name: string;
  ok: boolean;
} {
  const name = collapseWhitespace(draft.name).slice(0, EVENT_CLIENT_NAME_MAX).trim();
  const errors: { name?: string; phone?: string } = {};
  if (!name) errors.name = "Enter their name";
  if (!isCompletePhone(draft.phone)) errors.phone = PHONE_INCOMPLETE;
  return { errors, name, ok: !errors.name && !errors.phone };
}

/** The toast after add-event-guest, in the voice of coupleContactsNotice. */
export function addedPersonNotice(name: string, access: AddPersonAccess, invite: ClientInvites | null | undefined): string {
  const first = firstNameOf(name) || name || "They";
  const who =
    access === "client"
      ? `${first} is now a Client.`
      : access === "host"
        ? `${first} was added with full access.`
        : `${first} was added as a Guest.`;
  if (invite?.status === "after_processing" && invite.count > 0) return `${who} We'll send them the gallery on WhatsApp as soon as it's ready.`;
  if (invite?.status === "sending" && invite.count > 0) return `${who} Sending the gallery link on WhatsApp.`;
  if (invite?.status === "skipped") return `${who} Not messaged on WhatsApp.`;
  if (invite?.status === "unavailable") return `${who} They can sign in with this number.`;
  return who;
}
