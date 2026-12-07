import { test } from "node:test";
import assert from "node:assert/strict";
import {
  REFERRAL_STORAGE_KEY,
  REFERRAL_TTL_MS,
  normalizeReferralCode,
  getStoredReferral,
  storeReferral,
  clearStoredReferral,
  captureReferralFromUrl,
  rewardForMyPlanSentence,
  referralStatusChip,
  ticketsHeadline,
  ticketPerkLine,
  allTicketsUsedNote,
  ticketSlots,
  truncateStudioName,
  readTicketsSeen,
  writeTicketsSeen,
  ticketToTear,
  MAX_TICKET_STUBS,
  EMPTY_TICKETS_LINE,
  emptyTicketsLine,
  whatsappShareUrl,
  referralBonusDaysLine,
} from "./referral.ts";

function memoryStore() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

const T0 = Date.UTC(2026, 10, 7);

test("normalizeReferralCode: trims and uppercases; refuses what cannot be a code", () => {
  assert.equal(normalizeReferralCode(" pixl7k2q "), "PIXL7K2Q");
  assert.equal(normalizeReferralCode("A"), null);
  assert.equal(normalizeReferralCode("has space"), null);
  assert.equal(normalizeReferralCode(null), null);
});

test("captureReferralFromUrl: keeps ?ref= normalised, ignores a page without it", () => {
  const store = memoryStore();
  assert.equal(captureReferralFromUrl("?next=/dashboard", store, T0), null);
  assert.deepEqual(captureReferralFromUrl("?ref=pixl7k2q&next=/x", store, T0), { code: "PIXL7K2Q", captured_at: T0 });
  assert.deepEqual(JSON.parse(store.map.get(REFERRAL_STORAGE_KEY)!), { code: "PIXL7K2Q", captured_at: T0 });
});

test("storeReferral: first touch wins until it expires", () => {
  const store = memoryStore();
  storeReferral("FIRST234", store, T0);
  assert.equal(storeReferral("SECOND23", store, T0 + 1000)?.code, "FIRST234");
  // 30 days later the first one is gone and a new link is kept.
  assert.equal(getStoredReferral(store, T0 + REFERRAL_TTL_MS + 1), null);
  assert.equal(storeReferral("SECOND23", store, T0 + REFERRAL_TTL_MS + 1)?.code, "SECOND23");
});

test("getStoredReferral: a malformed or expired entry is dropped", () => {
  const store = memoryStore();
  store.setItem(REFERRAL_STORAGE_KEY, "not json");
  assert.equal(getStoredReferral(store, T0), null);
  store.setItem(REFERRAL_STORAGE_KEY, JSON.stringify({ code: "x", captured_at: T0 }));
  assert.equal(getStoredReferral(store, T0), null);
  assert.equal(store.map.has(REFERRAL_STORAGE_KEY), false);
  store.setItem(REFERRAL_STORAGE_KEY, JSON.stringify({ code: "GOOD1234", captured_at: T0 }));
  assert.equal(getStoredReferral(store, T0 + REFERRAL_TTL_MS)?.code, "GOOD1234", "exactly 30 days is still kept");
});

test("storage that throws never breaks anything", () => {
  const broken = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {
      throw new Error("blocked");
    },
  };
  assert.equal(getStoredReferral(broken, T0), null);
  assert.equal(storeReferral("GOOD1234", broken, T0), null);
  assert.doesNotThrow(() => clearStoredReferral(broken));
  assert.equal(getStoredReferral(null, T0), null);
});

test("clearStoredReferral: forgets it", () => {
  const store = memoryStore();
  storeReferral("GOOD1234", store, T0);
  clearStoredReferral(store);
  assert.equal(getStoredReferral(store, T0), null);
});

test("copy: reward sentence, list labels, share link", () => {
  assert.equal(rewardForMyPlanSentence({ type: "event_credit", quantity: 1 }), "You get 1 free event for every studio that joins with your code and pays.");
  assert.equal(rewardForMyPlanSentence({ type: "validity_days", quantity: 7 }), "Your plan runs 7 days longer for every studio that joins with your code and pays.");
  assert.equal(rewardForMyPlanSentence(null), null);
  const link = "https://deliver.vyavasth.in/login?ref=PIX%2B7K2Q";
  assert.equal(whatsappShareUrl(`Join me: ${link}`, link), `https://wa.me/?text=${encodeURIComponent(`Join me: ${link}`)}`);
  assert.equal(whatsappShareUrl(null, link), `https://wa.me/?text=${encodeURIComponent(link)}`);
  assert.doesNotMatch(rewardForMyPlanSentence({ type: "pending", quantity: null }) ?? "", /[–—]/);
});

test("referralStatusChip: the four ways a referred studio reads, over_limit as a plain fact", () => {
  const tickets = { total: 10 };
  assert.deepEqual(referralStatusChip({ status: "joined", reward: null }, tickets), { text: "Joined, reward on first payment", tone: "neutral" });
  assert.deepEqual(referralStatusChip({ status: "rewarded", reward: { type: "event_credit", quantity: 1 } }, tickets), {
    text: "Paid, reward added: 1 free event",
    tone: "positive",
  });
  assert.equal(referralStatusChip({ status: "rewarded", reward: { type: "event_credit", quantity: 2 } }).text, "Paid, reward added: 2 free events");
  assert.equal(referralStatusChip({ status: "rewarded", reward: { type: "validity_days", quantity: 7 } }).text, "Paid, reward added: 7 more days on your plan");
  assert.equal(referralStatusChip({ status: "rewarded", reward: null }).text, "Paid, reward added");
  assert.deepEqual(referralStatusChip({ status: "reward_saved", reward: null }, tickets), {
    text: "Paid, reward saved for your next plan",
    tone: "waiting",
  });
  assert.deepEqual(referralStatusChip({ status: "over_limit", reward: null }, tickets), { text: "Joined after your 10 rewards", tone: "neutral" });
  assert.equal(referralStatusChip({ status: "over_limit", reward: null }).text, "Joined after your rewards");
});

test("ticketsHeadline: how many are left, all used, or no limit", () => {
  assert.equal(ticketsHeadline({ total: 10, used: 3, left: 7 }), "7 of 10 tickets left");
  assert.equal(ticketsHeadline({ total: 10, used: 9, left: 1 }), "1 of 10 tickets left");
  assert.equal(ticketsHeadline({ total: 10, used: 10, left: 0 }), "All 10 tickets used");
  assert.equal(ticketsHeadline({ total: 1, used: 0, left: 1 }), "1 of 1 ticket left");
  assert.equal(ticketsHeadline({ total: 1, used: 1, left: 0 }), "Your ticket is used");
  assert.equal(ticketsHeadline({ total: null, used: 12, left: null }), "No limit on rewards");
  assert.equal(ticketsHeadline({ total: 0, used: 0, left: 0 }), "No rewards on offer right now");
});

test("ticketPerkLine and allTicketsUsedNote: what a ticket gives on this plan, and the calm note", () => {
  assert.equal(
    ticketPerkLine({ type: "event_credit", quantity: 1 }),
    "Each ticket: 1 free event when a studio you invite makes its first payment",
  );
  assert.equal(
    ticketPerkLine({ type: "validity_days", quantity: 7 }),
    "Each ticket: 7 more days on your plan when a studio you invite makes its first payment",
  );
  assert.match(ticketPerkLine({ type: "pending", quantity: null }) ?? "", /^Each ticket: a reward that is saved until your plan is active again/);
  assert.equal(
    ticketPerkLine({ type: "event_credit", quantity: 1 }, { total: null }),
    "You get 1 free event when a studio you invite makes its first payment",
    "no limit: no tickets to speak of",
  );
  assert.equal(ticketPerkLine({ type: "event_credit", quantity: 1 }, { total: 10 }), "Each ticket: 1 free event when a studio you invite makes its first payment");
  assert.equal(ticketPerkLine(null), null);
  assert.equal(emptyTicketsLine({ total: 10 }), "Share your code. Your first ticket is used when a studio you invite pays.");
  assert.equal(emptyTicketsLine({ total: null }), "Share your code. You are rewarded when a studio you invite pays.");
  assert.equal(ticketPerkLine({ type: "event_credit", quantity: 0 }), null);

  assert.equal(
    allTicketsUsedNote({ total: 10, used: 10, left: 0 }),
    "You have used all your rewards. Your code still works, so keep inviting studios; they still get their joining offer.",
  );
  assert.equal(allTicketsUsedNote({ total: 10, used: 9, left: 1 }), null);
  assert.equal(allTicketsUsedNote({ total: null, used: 50, left: null }), null);
});

test("ticketSlots: one per reward, the first ones stamped with the studios that used them, oldest first", () => {
  // The API lists the newest first.
  const referrals = [
    { studio_name: "Third", status: "joined" as const },
    { studio_name: "Second", status: "reward_saved" as const },
    { studio_name: "First", status: "rewarded" as const },
    { studio_name: "Late", status: "over_limit" as const },
  ];
  const slots = ticketSlots({ total: 4, used: 2, left: 2 }, referrals);
  assert.deepEqual(slots, [
    { used: true, studio_name: "First" },
    { used: true, studio_name: "Second" },
    { used: false, studio_name: null },
    { used: false, studio_name: null },
  ]);
  // More used than the list can name (a long list): still stamped, without a name.
  assert.deepEqual(ticketSlots({ total: 2, used: 2, left: 0 }, []), [
    { used: true, studio_name: null },
    { used: true, studio_name: null },
  ]);
  // Over the limit never draws more stubs than the total.
  assert.equal(ticketSlots({ total: 2, used: 2, left: 0 }, [{ studio_name: "A", status: "rewarded" }, { studio_name: "B", status: "rewarded" }, { studio_name: "C", status: "rewarded" }])?.length, 2);
  assert.equal(ticketSlots({ total: null, used: 4, left: null }, referrals), null, "no limit: no row");
  assert.equal(ticketSlots({ total: MAX_TICKET_STUBS + 1, used: 0, left: MAX_TICKET_STUBS + 1 }, []), null, "too many to draw");
  assert.equal(ticketSlots({ total: MAX_TICKET_STUBS, used: 0, left: MAX_TICKET_STUBS }, [])?.length, MAX_TICKET_STUBS);
});

test("truncateStudioName: fits a stamp", () => {
  assert.equal(truncateStudioName("Pixel Works"), "Pixel Works");
  assert.equal(truncateStudioName("Moonlight Weddings and Films"), "Moonlight Weddi…");
  assert.equal(truncateStudioName("   "), "A studio");
  assert.equal(truncateStudioName(null), "A studio");
});

test("ticketToTear: only the latest ticket used since the studio last looked", () => {
  assert.equal(ticketToTear(3, 2), 2);
  assert.equal(ticketToTear(5, 2), 4, "several at once: the latest tears");
  assert.equal(ticketToTear(3, 3), null, "nothing new");
  assert.equal(ticketToTear(2, 3), null, "the count went down");
  assert.equal(ticketToTear(3, null), null, "first visit: nothing to compare with");
  assert.equal(ticketToTear(0, 0), null);
});

test("readTicketsSeen and writeTicketsSeen: per code, and never throw", () => {
  const store = memoryStore();
  assert.equal(readTicketsSeen(store, "PIXL7K2Q"), null);
  writeTicketsSeen(store, "PIXL7K2Q", 4);
  assert.equal(readTicketsSeen(store, "PIXL7K2Q"), 4);
  assert.equal(readTicketsSeen(store, "OTHER234"), null, "another studio on this browser");
  store.setItem("vy_referral_tickets_seen:BAD", "not a number");
  assert.equal(readTicketsSeen(store, "BAD"), null);
  const broken = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
    removeItem: () => {},
  };
  assert.equal(readTicketsSeen(broken, "X"), null);
  assert.doesNotThrow(() => writeTicketsSeen(broken, "X", 1));
  assert.equal(readTicketsSeen(null, "X"), null);
  assert.doesNotThrow(() => writeTicketsSeen(null, "X", 1));
});

test("ticket copy has no dashes", () => {
  const texts = [
    EMPTY_TICKETS_LINE,
    emptyTicketsLine({ total: null }),
    ticketPerkLine({ type: "event_credit", quantity: 1 }, { total: null }),
    allTicketsUsedNote({ total: 10, used: 10, left: 0 }),
    ticketPerkLine({ type: "event_credit", quantity: 1 }),
    ticketPerkLine({ type: "validity_days", quantity: 7 }),
    ticketPerkLine({ type: "pending", quantity: null }),
    ticketsHeadline({ total: 10, used: 3, left: 7 }),
    ticketsHeadline({ total: null, used: 0, left: null }),
    ...(["joined", "rewarded", "reward_saved", "over_limit"] as const).map((status) => referralStatusChip({ status, reward: { type: "event_credit", quantity: 1 } }, { total: 10 }).text),
  ];
  for (const text of texts) assert.doesNotMatch(text ?? "", /[–—]/);
});

test("referralBonusDaysLine: says the autopay date does not move, only on autopay", () => {
  assert.equal(referralBonusDaysLine(7, true), "Includes 7 bonus days from referrals. Your autopay date does not change.");
  assert.equal(referralBonusDaysLine(7, false), "Includes 7 bonus days from referrals.");
  assert.equal(referralBonusDaysLine(1, false), "Includes 1 bonus day from referrals.");
  assert.equal(referralBonusDaysLine(0, true), null);
  assert.equal(referralBonusDaysLine(undefined, true), null);
});
