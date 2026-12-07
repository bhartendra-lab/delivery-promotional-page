// lib/referral.ts — the Studio referral program on the client. PURE: the
// storage is always handed in (lib/referral-storage.ts binds the browser's
// localStorage and location; the studio app binds its own store).
//
// A Studio invited by another arrives through a link such as
// /login?ref=PIXL7K2Q (or the short /r/PIXL7K2Q). The code is kept in this
// browser from the first page it lands on until onboarding attaches it to the
// new studio, across the email sign-in, the Google round trip (same origin, so
// localStorage survives it; the code is never put in OAuth state) and a closed
// tab.
//
//  - First touch wins: a second link does not replace a code already kept.
//  - It is forgotten after 30 days.
//  - Every read and write is wrapped: private windows and blocked storage
//    throw, and a referral must never break sign-in.
//
// The code is only ever attribution. It is not a coupon, and nothing here
// knows what the reward is: every figure comes from the API.

export const REFERRAL_STORAGE_KEY = "vy_referral";
/** How long a captured referral is remembered in this browser. */
export const REFERRAL_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Same charset as a coupon code on the backend (a Referral code is a subset of it). */
const CODE_PATTERN = /^[A-Z0-9+_-]{2,24}$/;

export type StoredReferral = { code: string; captured_at: number };

/** Where a referral is kept: localStorage on the web (lib/referral-storage.ts), MMKV in the studio app. */
export type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** A typed or linked code as the backend stores it (trimmed, uppercased), or null when it cannot be one. */
export function normalizeReferralCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const code = input.trim().toUpperCase();
  return CODE_PATTERN.test(code) ? code : null;
}

/** The kept referral, or null when there is none, it is malformed, or it is older than 30 days. */
export function getStoredReferral(store: KeyValueStore | null, now: number = Date.now()): StoredReferral | null {
  if (!store) return null;
  try {
    const raw = store.getItem(REFERRAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredReferral>;
    const code = normalizeReferralCode(parsed?.code);
    const capturedAt = Number(parsed?.captured_at);
    if (!code || !Number.isFinite(capturedAt) || now - capturedAt > REFERRAL_TTL_MS) {
      store.removeItem(REFERRAL_STORAGE_KEY);
      return null;
    }
    return { code, captured_at: capturedAt };
  } catch {
    return null;
  }
}

/** Keeps `code` unless a live referral is already kept (first touch wins). Returns what is kept afterwards. */
export function storeReferral(rawCode: unknown, store: KeyValueStore | null, now: number = Date.now()): StoredReferral | null {
  const existing = getStoredReferral(store, now);
  if (existing) return existing;
  const code = normalizeReferralCode(rawCode);
  if (!code || !store) return null;
  const value = { code, captured_at: now };
  try {
    store.setItem(REFERRAL_STORAGE_KEY, JSON.stringify(value));
    return value;
  } catch {
    return null;
  }
}

/** Forgets the kept referral, once it is attached (or the studio already had one). */
export function clearStoredReferral(store: KeyValueStore | null): void {
  try {
    store?.removeItem(REFERRAL_STORAGE_KEY);
  } catch {
    // Nothing to do: it expires by itself.
  }
}

/** Reads `?ref=` from a query string (location.search) and keeps it. Called on every page load of the dashboard app. */
export function captureReferralFromUrl(
  search: string,
  store: KeyValueStore | null,
  now: number = Date.now(),
): StoredReferral | null {
  let ref: string | null = null;
  try {
    ref = new URLSearchParams(search).get("ref");
  } catch {
    return null;
  }
  return ref == null ? null : storeReferral(ref, store, now);
}

/* ── API shapes (/referrals) ───────────────────────────────────────────── */

/** GET /referrals/resolve/:code */
export type ReferralResolution = { valid: false } | { valid: true; studio_name: string | null; reward_sentence?: string | null };

export type ReferralRewardType = "event_credit" | "validity_days" | "pending";

/**
 * The rewards one studio can earn. `total` is null when there is no limit;
 * `used` and `left` never pass `total` (a studio that was already over it
 * reads as all used), and `left` is null without a limit.
 */
export type ReferralTickets = { total: number | null; used: number; left: number | null };

/** How one referred studio reads on the list. over_limit: it joined after every reward was used. */
export type ReferralListStatus = "joined" | "rewarded" | "reward_saved" | "over_limit";

export type ReferralListItem = {
  studio_name: string | null;
  status: ReferralListStatus;
  reward: { type: ReferralRewardType; quantity: number } | null;
  createdAt: string;
};

/** GET /referrals/me */
export type MyReferrals = {
  /** Only a studio that has paid has a code to share. */
  eligible: boolean;
  program_active: boolean;
  code: string | null;
  link: string | null;
  /** What this studio gets per referral on the plan it is on now; null while the program is off. */
  rewards_for_my_plan: { type: ReferralRewardType; quantity: number | null } | null;
  /** The WhatsApp share text with the link already in it, or null. */
  share_message: string | null;
  stats: { joined: number; rewarded: number; pending: number } | null;
  /** The reward limit: how many are used and how many are left. */
  tickets: ReferralTickets;
  referrals: ReferralListItem[];
  referred_by: {
    studio_name: string | null;
    /** What the referred studio gets, in one sentence built from the program's referee coupon; null when nothing is promised. */
    reward_sentence?: string | null;
    /** The referrer was rewarded (or has the reward saved) for this studio's first payment. */
    thanked?: boolean;
  } | null;
  /** A coupon to pre-apply at checkout: set only for a referred studio that has not paid, while the program offers one. */
  referee_coupon_code: string | null;
};

/** POST /referrals/attach */
export type AttachReferralResult = { referral_id: string; studio_name: string | null };

/* ── Copy ──────────────────────────────────────────────────────────────── */

/** The reward on this studio's current plan, as one sentence. Figures come from the API. No dashes. */
export function rewardForMyPlanSentence(reward: MyReferrals["rewards_for_my_plan"]): string | null {
  if (!reward) return null;
  const n = reward.quantity ?? 0;
  if (reward.type === "event_credit") return `You get ${n} free event${n === 1 ? "" : "s"} for every studio that joins with your code and pays.`;
  if (reward.type === "validity_days") return `Your plan runs ${n} day${n === 1 ? "" : "s"} longer for every studio that joins with your code and pays.`;
  return "Rewards are saved while your plan is not active, and added when it is active again.";
}

/** A chip's look: neutral for the plain facts, positive once a reward is added, waiting while one is saved. */
export type ReferralChipTone = "neutral" | "positive" | "waiting";

/** "1 free event" or "7 more days on your plan": what a reward is, for the list and the tickets line. */
function rewardPhrase(reward: { type: ReferralRewardType; quantity: number | null } | null): string | null {
  if (!reward || reward.type === "pending") return null;
  const n = reward.quantity ?? 0;
  if (!(n > 0)) return null;
  if (reward.type === "event_credit") return `${n} free event${n === 1 ? "" : "s"}`;
  return `${n} more day${n === 1 ? "" : "s"} on your plan`;
}

/**
 * A referred studio's status chip. "Joined after your 10 rewards" is a plain
 * fact, not a warning, so it is neutral. Figures come from the API.
 */
export function referralStatusChip(
  referral: Pick<ReferralListItem, "status" | "reward">,
  tickets: Pick<ReferralTickets, "total"> | null = null,
): { text: string; tone: ReferralChipTone } {
  if (referral.status === "rewarded") {
    const what = rewardPhrase(referral.reward);
    return { text: what ? `Paid, reward added: ${what}` : "Paid, reward added", tone: "positive" };
  }
  if (referral.status === "reward_saved") return { text: "Paid, reward saved for your next plan", tone: "waiting" };
  if (referral.status === "over_limit") {
    return { text: tickets?.total ? `Joined after your ${tickets.total} rewards` : "Joined after your rewards", tone: "neutral" };
  }
  return { text: "Joined, reward on first payment", tone: "neutral" };
}

/* ── Tickets ───────────────────────────────────────────────────────────── */

/** Past this many rewards a row of stubs is more clutter than information, so only the line above it shows. */
export const MAX_TICKET_STUBS = 24;

/** The big line over the tickets: "7 of 10 tickets left", "All 10 tickets used", "No limit on rewards". */
export function ticketsHeadline(tickets: ReferralTickets): string {
  if (tickets.total == null) return "No limit on rewards";
  if (tickets.total <= 0) return "No rewards on offer right now";
  const noun = tickets.total === 1 ? "ticket" : "tickets";
  const left = tickets.left ?? Math.max(0, tickets.total - tickets.used);
  if (left <= 0) return tickets.total === 1 ? "Your ticket is used" : `All ${tickets.total} tickets used`;
  return `${left} of ${tickets.total} ${noun} left`;
}

/**
 * What one ticket gives on the current plan, under the headline. Null while
 * the program is off. With no limit there are no tickets to speak of, so it
 * says what a paying studio earns instead.
 */
export function ticketPerkLine(reward: MyReferrals["rewards_for_my_plan"], tickets: Pick<ReferralTickets, "total"> | null = null): string | null {
  if (!reward) return null;
  const tail = "when a studio you invite makes its first payment";
  const lead = tickets && tickets.total == null ? "You get" : "Each ticket:";
  if (reward.type === "pending") return `${lead} a reward that is saved until your plan is active again, ${tail}`;
  const what = rewardPhrase(reward);
  return what ? `${lead} ${what} ${tail}` : null;
}

/** The calm note once every ticket is used; null otherwise. */
export function allTicketsUsedNote(tickets: ReferralTickets): string | null {
  if (tickets.total == null || tickets.total <= 0 || (tickets.left ?? 1) > 0) return null;
  return "You have used all your rewards. Your code still works, so keep inviting studios; they still get their joining offer.";
}

/** The line under the clean tickets before any studio has joined. */
export const EMPTY_TICKETS_LINE = "Share your code. Your first ticket is used when a studio you invite pays.";

/** The same line for a studio with no limit, which has no tickets to use. */
export function emptyTicketsLine(tickets: Pick<ReferralTickets, "total">): string {
  return tickets.total == null ? "Share your code. You are rewarded when a studio you invite pays." : EMPTY_TICKETS_LINE;
}

/** One stub in the row: clean, or used and stamped with the studio that used it. */
export type TicketSlot = { used: boolean; studio_name: string | null };

/**
 * The stubs for the row: `tickets.total` of them, the first `tickets.used`
 * stamped with the studios whose rewards took them, oldest first. Null with
 * no limit or too many to draw.
 */
export function ticketSlots(tickets: ReferralTickets, referrals: Pick<ReferralListItem, "studio_name" | "status">[]): TicketSlot[] | null {
  const total = tickets.total;
  if (total == null || total <= 0 || total > MAX_TICKET_STUBS) return null;
  // The API lists the newest first; the first ticket went to the first studio.
  const holders = referrals.filter((r) => r.status === "rewarded" || r.status === "reward_saved").reverse();
  const used = Math.min(total, Math.max(0, tickets.used));
  return Array.from({ length: total }, (_, i) => (i < used ? { used: true, studio_name: holders[i]?.studio_name ?? null } : { used: false, studio_name: null }));
}

/** Cuts a studio name to fit a stamp: "Moonlight Weddings & Co" becomes "Moonlight Weddi…". */
export function truncateStudioName(name: string | null, max = 16): string {
  const clean = (name ?? "").trim() || "A studio";
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

/* ── Seeing a ticket tear ──────────────────────────────────────────────── */

/** Where the last count of used tickets is kept in this browser, per code so two studios on one browser do not mix. */
export const TICKETS_SEEN_KEY_PREFIX = "vy_referral_tickets_seen:";

/** The used count the studio saw last time, or null if it never looked or storage is blocked. */
export function readTicketsSeen(store: KeyValueStore | null, code: string): number | null {
  try {
    const raw = store?.getItem(TICKETS_SEEN_KEY_PREFIX + code);
    if (raw == null) return null;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

/** Remembers how many tickets were used. Blocked storage is fine: the page just will not celebrate next time. */
export function writeTicketsSeen(store: KeyValueStore | null, code: string, used: number): void {
  try {
    store?.setItem(TICKETS_SEEN_KEY_PREFIX + code, String(used));
  } catch {
    // Nothing to do.
  }
}

/**
 * The index of the ticket to tear on this visit: the latest one used since the
 * studio last looked. Null on a first visit (nothing to compare with), when
 * nothing new was used, or when the count went down.
 */
export function ticketToTear(used: number, seen: number | null): number | null {
  if (seen == null || used <= seen) return null;
  return used - 1;
}

/** https://wa.me/?text=... with the message (or just the link) encoded. */
export function whatsappShareUrl(message: string | null, link: string): string {
  const text = message && message.includes(link) ? message : [message, link].filter(Boolean).join(" ");
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/**
 * Under a storage plan's end date when referral days are part of it. On a plan
 * with autopay the days sit after the paid period and the charge date does
 * not move, which the line says, so nobody waits for a delayed charge.
 */
export function referralBonusDaysLine(days: number | null | undefined, autopay: boolean): string | null {
  if (!days || days <= 0) return null;
  const base = `Includes ${days} bonus day${days === 1 ? "" : "s"} from referrals.`;
  return autopay ? `${base} Your autopay date does not change.` : base;
}
