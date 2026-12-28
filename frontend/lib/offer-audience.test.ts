import { test } from "node:test";
import assert from "node:assert/strict";
import {
  allowsFreeFirstEvent,
  isRefereeOfferCode,
  loginOfferMode,
  offerAudienceOf,
  referralInvitedTitle,
  referralOfferLabel,
  referralRewardLine,
  referralThanksLine,
  referralWelcomeCopy,
  referredCardCopy,
  shouldSetNoOffersFlag,
} from "./offer-audience.ts";

test("offerAudienceOf reads only the three known values", () => {
  assert.equal(offerAudienceOf({ offer_audience: "new" }), "new");
  assert.equal(offerAudienceOf({ offer_audience: "referred" }), "referred");
  assert.equal(offerAudienceOf({ offer_audience: "customer" }), "customer");
  assert.equal(offerAudienceOf({ offer_audience: "vip" }), null);
  assert.equal(offerAudienceOf({}), null);
  assert.equal(offerAudienceOf(null), null);
});

test("the free first event: only a new studio, and an unknown audience keeps today's behaviour", () => {
  assert.equal(allowsFreeFirstEvent("new"), true);
  assert.equal(allowsFreeFirstEvent("referred"), false);
  assert.equal(allowsFreeFirstEvent("customer"), false);
  assert.equal(allowsFreeFirstEvent(null), true, "an older API: nothing changes");
  assert.equal(allowsFreeFirstEvent(undefined), true);
});

test("the website's offers go off for a customer or a referred studio, never for a new one or an unknown one", () => {
  assert.equal(shouldSetNoOffersFlag("customer"), true);
  assert.equal(shouldSetNoOffersFlag("referred"), true);
  assert.equal(shouldSetNoOffersFlag("new"), false);
  assert.equal(shouldSetNoOffersFlag(null), false);
});

test("login panel: a kept referral wins, then the offers-off flag, else the offers", () => {
  assert.equal(loginOfferMode({ hasStoredReferral: false, noOffersFlag: false }), "offers");
  assert.equal(loginOfferMode({ hasStoredReferral: false, noOffersFlag: true }), "brand");
  assert.equal(loginOfferMode({ hasStoredReferral: true, noOffersFlag: false }), "referral");
  assert.equal(loginOfferMode({ hasStoredReferral: true, noOffersFlag: true }), "referral");
});

test("the invitation names the referrer, and promises only what the program does", () => {
  assert.equal(referralInvitedTitle("Pixel Studio"), "Pixel Studio invited you to Vyavasth");
  assert.equal(referralInvitedTitle(null), "You were invited to Vyavasth");
  assert.equal(referralRewardLine("Buy your first event and get 1 more free"), "Buy your first event and get 1 more free. Your referral offer is applied at checkout.");
  assert.equal(referralRewardLine("Get 20% off your first purchase."), "Get 20% off your first purchase. Your referral offer is applied at checkout.");
  // No coupon, or the program is off: no promise at all.
  assert.equal(referralRewardLine(null), null);
  assert.equal(referralRewardLine(""), null);

  const withReward = referredCardCopy({ studioName: "Pixel Studio", rewardSentence: "Buy your first event and get 1 more free" });
  assert.deepEqual(withReward, {
    title: "Pixel Studio invited you.",
    body: "Buy your first event and get 1 more free. Your referral offer is applied at checkout.",
    cta: "Create my first event",
  });
  const none = referredCardCopy({ studioName: "Pixel Studio", rewardSentence: null });
  assert.equal(none.body, null);
  assert.equal(none.title, "Pixel Studio invited you.");

  const welcome = referralWelcomeCopy({ studioName: "Pixel Studio", rewardSentence: "Buy your first event and get 1 more free" });
  assert.equal(welcome.title, "Pixel Studio invited you to Vyavasth");
  assert.equal(welcome.cta, "Create my first event");
  assert.equal(referralWelcomeCopy({ studioName: "Pixel Studio", rewardSentence: null }).body, null);
});

test("the applied referral offer is named by its referrer, never by a code", () => {
  assert.equal(referralOfferLabel("Pixel Studio"), "Referral offer from Pixel Studio");
  assert.equal(referralOfferLabel(null), "Referral offer");
  assert.equal(isRefereeOfferCode("referee1", "REFEREE1"), true);
  assert.equal(isRefereeOfferCode("BUY5GET2", "REFEREE1"), false);
  assert.equal(isRefereeOfferCode("REFEREE1", null), false);
  assert.equal(isRefereeOfferCode(null, "REFEREE1"), false);
});

test("the success line: only for a studio that was referred, and only once its referrer was thanked", () => {
  assert.equal(referralThanksLine({ wasReferred: true, thanked: true, studioName: "Pixel Studio" }), "Your referral offer was applied. Pixel Studio has been thanked for inviting you.");
  assert.equal(referralThanksLine({ wasReferred: true, thanked: true, studioName: null }), "Your referral offer was applied. Your referrer has been thanked for inviting you.");
  assert.equal(referralThanksLine({ wasReferred: true, thanked: false, studioName: "Pixel Studio" }), null, "a ₹0 purchase rewards nobody");
  assert.equal(referralThanksLine({ wasReferred: true, thanked: null, studioName: "Pixel Studio" }), null);
  assert.equal(referralThanksLine({ wasReferred: false, thanked: true, studioName: "Pixel Studio" }), null, "a later purchase by a customer");
});

test("none of the copy uses a dash or the word coupon", () => {
  const all = [
    referralInvitedTitle("Pixel Studio"),
    referralInvitedTitle(null),
    referralRewardLine("Buy your first event and get 1 more free"),
    referredCardCopy({ studioName: "Pixel Studio", rewardSentence: "Get 20% off your first purchase" }).title,
    referredCardCopy({ studioName: null, rewardSentence: "Get 20% off your first purchase" }).body,
    referralWelcomeCopy({ studioName: "Pixel Studio", rewardSentence: "x" }).cta,
    referralOfferLabel("Pixel Studio"),
    referralThanksLine({ wasReferred: true, thanked: true, studioName: "Pixel Studio" }),
  ];
  for (const line of all) assert.doesNotMatch(String(line), /[–—]|coupon/i);
});

test("the login page: the offer codes cookie decides while it is there", async () => {
  const { loginOfferMode: mode } = await import("./offer-audience.ts");
  assert.equal(mode({ hasStoredReferral: false, noOffersFlag: true, offerCodes: ["TIER"] }), "offers", "a pay per event customer sees TIER");
  assert.equal(mode({ hasStoredReferral: false, noOffersFlag: false, offerCodes: [] }), "offers", "the slides are narrowed per coupon (loginVisibleCoupons)");
  assert.equal(mode({ hasStoredReferral: true, noOffersFlag: false, offerCodes: ["TIER"] }), "referral");
  assert.equal(mode({ hasStoredReferral: false, noOffersFlag: true, offerCodes: null }), "brand", "no cookie: the old flag");
});

test("offer codes pick the coupons, in the list's order; an older API filters nothing", async () => {
  const { offerCodesOf, onlyOfferCodes } = await import("./offer-audience.ts");
  const list = [{ code: "FIRSTONUS" }, { code: "TIER" }, { code: "STORAGE5" }];
  assert.deepEqual(offerCodesOf({ offer_codes: ["tier"] }), ["TIER"]);
  assert.equal(offerCodesOf({}), null);
  assert.equal(offerCodesOf(null), null);
  assert.deepEqual(onlyOfferCodes(list, ["TIER", "STORAGE5"]).map((c) => c.code), ["TIER", "STORAGE5"]);
  assert.deepEqual(onlyOfferCodes(list, []), []);
  assert.deepEqual(onlyOfferCodes(list, null).map((c) => c.code), ["FIRSTONUS", "TIER", "STORAGE5"]);
});

test("the tiered offer: its own tiers, smallest first, worded as Buy N get M free", async () => {
  const { isTierOffer, offerTiers, tierLabel, moreTiersLine } = await import("./offer-audience.ts");
  const tier = {
    reward_type: "bonus_events",
    bonus_tiers: [
      { min_quantity: 10, bonus_events: 3 },
      { min_quantity: 5, bonus_events: 2 },
      { min_quantity: 15, bonus_events: 4 },
      { min_quantity: 20, bonus_events: 5 },
      { min_quantity: 25, bonus_events: 6 },
    ],
  };
  assert.equal(isTierOffer(tier), true);
  assert.equal(isTierOffer({ reward_type: "percent_off", bonus_tiers: null }), false);
  assert.equal(isTierOffer({ reward_type: "bonus_events", bonus_tiers: [] }), false);
  assert.deepEqual(offerTiers(tier, 3).map(tierLabel), ["Buy 5 get 2 free", "Buy 10 get 3 free", "Buy 15 get 4 free"]);
  assert.equal(moreTiersLine(tier, 3), "Up to 6 free events when you buy 25");
  assert.equal(moreTiersLine(tier, 5), null);
  for (const line of offerTiers(tier).map(tierLabel)) assert.doesNotMatch(line, /[–—]/);
});

test("login slides: the cookie narrows event offers only; STORAGE5 shows as it always did", async () => {
  const { loginVisibleCoupons } = await import("./offer-audience.ts");
  const list = [
    { code: "TIER", audience: "event", exclusive: false },
    { code: "STORAGE5", audience: "storage", exclusive: false },
    { code: "FIRSTONUS", audience: "event", exclusive: true },
  ];
  // A browser already marked as a customer's, except where said otherwise.
  const codes = (c: string[] | null) => loginVisibleCoupons(list, c, { noOffersFlag: true }).map((x) => x.code);
  assert.deepEqual(codes(null), ["STORAGE5", "FIRSTONUS"], "no cookie: everything showcased, the free event alone among event offers");
  assert.deepEqual(codes(["TIER"]), ["TIER", "STORAGE5"], "a pay per event studio");
  assert.deepEqual(codes([]), ["STORAGE5"], "a storage studio, or one that redeemed TIER");
  assert.deepEqual(codes(["TIER", "FIRSTONUS"]), ["STORAGE5", "FIRSTONUS"], "a new studio while the free event is on");
});

test("one event's price beside the bulk offer comes from the plan, worded with its GST switch", async () => {
  const { oneEventPriceLine } = await import("./offer-audience.ts");
  assert.equal(oneEventPriceLine([{ service_type: "Event-based", event_unit_price: 399, gst_inclusive: false }]), "1 event: ₹399 + GST");
  assert.equal(oneEventPriceLine([{ service_type: "Event-based", event_unit_price: 471 }]), "1 event: ₹471", "absent switch = GST included");
  assert.equal(oneEventPriceLine([{ service_type: "Monthly", event_unit_price: null }]), null);
  assert.equal(oneEventPriceLine([{ service_type: "Event-based", event_unit_price: 0 }]), null);
  assert.equal(oneEventPriceLine(null), null);
});

test("login slides: the free first event stands alone, and never shows to a referred visitor", async () => {
  const { loginVisibleCoupons } = await import("./offer-audience.ts");
  const list = [
    { code: "FIRSTONUS", audience: "event", exclusive: true },
    { code: "TIER", audience: "event", exclusive: false },
    { code: "STORAGE5", audience: "storage", exclusive: false },
  ];
  const codes = (c: string[] | null, o = {}) => loginVisibleCoupons(list, c, o).map((x) => x.code);
  assert.deepEqual(codes(null), ["FIRSTONUS", "STORAGE5"], "a new visitor");
  assert.deepEqual(codes(["TIER"], { noOffersFlag: false }), ["FIRSTONUS", "STORAGE5"], "never paid; its cookie is from before the free event was on");
  assert.deepEqual(codes(["TIER"], { noOffersFlag: true }), ["TIER", "STORAGE5"], "a customer");
  assert.deepEqual(codes([], { noOffersFlag: true }), ["STORAGE5"], "a storage customer");
  assert.deepEqual(codes(null, { referred: true }), ["TIER", "STORAGE5"], "came by a referral link");
});

test("awaiting the first payment: new, referred, and an old Free plan that is used up", async () => {
  const { isAwaitingFirstPayment: awaiting } = await import("./offer-audience.ts");
  const free = (remaining: number) => ({ service_type: "Free", remaining });
  assert.equal(awaiting({ planRequired: true, audience: "new", usage: null }), true);
  assert.equal(awaiting({ planRequired: true, audience: "referred", usage: free(0) }), true);
  assert.equal(awaiting({ planRequired: true, audience: "new", usage: { service_type: "Event-based", remaining: 1 } }), false, "just paid, the cached company is behind");
  assert.equal(awaiting({ planRequired: true, audience: "customer", usage: free(0) }), false);
  assert.equal(awaiting({ planRequired: false, audience: "new", usage: free(0) }), true, "used its old free events");
  assert.equal(awaiting({ planRequired: false, audience: "new", usage: free(1) }), false, "still has one");
  assert.equal(awaiting({ planRequired: false, audience: "customer", usage: free(0) }), false);
  assert.equal(awaiting({ planRequired: false, audience: null, usage: free(0) }), false, "an older API");
});

test("the referral event is worded without a code, a dash or the word coupon", async () => {
  const { referralBonusLine, referralBonusRowLabel } = await import("./checkout-summary.ts");
  assert.equal(referralBonusRowLabel(1), "Referral offer: +1 free event");
  assert.equal(referralBonusLine(1), "Referral offer: you also get 1 free event.");
  assert.equal(referralBonusLine(0), null);
  assert.equal(referralBonusLine(undefined), null);
});
