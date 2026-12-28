import type { EventType } from "./types";

/**
 * Example copy that should read like the event the Studio is setting up: the
 * Event name placeholder in "Add new event", and the sample subfolder names in
 * the upload "How it works" picture. A Sports event used to be prompted with
 * "Meera's 30th Birthday" and shown Ceremony / Reception / Portraits.
 */
type TypeCopy = { namePlaceholder: string; folders: [string, string, string] };

const COPY: Record<EventType, TypeCopy> = {
  Wedding: { namePlaceholder: "e.g. Aanya & Rohan's Wedding", folders: ["Haldi", "Ceremony", "Reception"] },
  "Pre-wedding": { namePlaceholder: "e.g. Aanya & Rohan Pre-wedding", folders: ["Beach", "City", "Golden hour"] },
  Engagement: { namePlaceholder: "e.g. Aanya & Rohan's Engagement", folders: ["Ring ceremony", "Family", "Portraits"] },
  Anniversary: { namePlaceholder: "e.g. Mehta 25th Anniversary", folders: ["Ceremony", "Dinner", "Family"] },
  Birthday: { namePlaceholder: "e.g. Meera's 30th Birthday", folders: ["Cake cutting", "Party", "Family"] },
  Corporate: { namePlaceholder: "e.g. Acme Annual Offsite 2026", folders: ["Keynote", "Sessions", "Team photos"] },
  Sports: { namePlaceholder: "e.g. City Marathon 2026", folders: ["Warm-up", "Match", "Podium"] },
};

const FALLBACK: TypeCopy = { namePlaceholder: "e.g. Aanya & Rohan's Wedding", folders: ["Ceremony", "Reception", "Portraits"] };

/** "Other", and any type a Studio typed itself. */
const CUSTOM: TypeCopy = { namePlaceholder: "e.g. Meera's Baby Shower", folders: ["Highlights", "Family", "Portraits"] };

function copyFor(eventType?: string | null): TypeCopy {
  // "Event" is the placeholder for a type that is not known.
  if (!eventType || eventType === "Event") return FALLBACK;
  // hasOwn: the type can be anything a Studio typed, "constructor" included.
  return Object.hasOwn(COPY, eventType) ? COPY[eventType as EventType] : CUSTOM;
}

/** Placeholder for the Event name field of a non-couple event. */
export function eventNamePlaceholderFor(eventType?: string | null): string {
  return copyFor(eventType).namePlaceholder;
}

/** Three example subfolder names for this kind of event. */
export function exampleFoldersFor(eventType?: string | null): [string, string, string] {
  return copyFor(eventType).folders;
}
