import { test } from "node:test";
import assert from "node:assert/strict";
import { hasNoOffersFlag, hasSignedInFlag, noOffersFlagCookie, noOffersFlagName, signedInFlagCookie } from "./signed-in-flag.ts";

test("on vyavasth.in the flag reaches the website, and dev keeps its own", () => {
  assert.equal(signedInFlagCookie("deliver.vyavasth.in", 60, true), "vy_signed_in=1; Max-Age=60; Path=/; Domain=vyavasth.in; SameSite=Lax; Secure");
  assert.match(signedInFlagCookie("dev.deliver.vyavasth.in", 60, true), /^vy_signed_in_dev=1;.*Domain=vyavasth\.in;/);
});

test("elsewhere it stays on the host, and Max-Age 0 removes it", () => {
  assert.equal(signedInFlagCookie("localhost", 0, false), "vy_signed_in=; Max-Age=0; Path=/; SameSite=Lax");
});

test("each environment reads only its own flag", () => {
  assert.equal(hasSignedInFlag("a=b; vy_signed_in=1", "deliver.vyavasth.in"), true);
  assert.equal(hasSignedInFlag("vy_signed_in_dev=1", "deliver.vyavasth.in"), false);
  assert.equal(hasSignedInFlag("vy_signed_in=", "deliver.vyavasth.in"), false);
});

test("the offers-off flag: its own name per environment, on vyavasth.in, for a year", () => {
  assert.equal(noOffersFlagName("deliver.vyavasth.in"), "vy_no_offers");
  assert.equal(noOffersFlagName("dev.deliver.vyavasth.in"), "vy_no_offers_dev");
  assert.equal(noOffersFlagCookie("deliver.vyavasth.in", true), "vy_no_offers=1; Max-Age=31536000; Path=/; Domain=vyavasth.in; SameSite=Lax; Secure");
  assert.equal(noOffersFlagCookie("dev.deliver.vyavasth.in", true), "vy_no_offers_dev=1; Max-Age=31536000; Path=/; Domain=vyavasth.in; SameSite=Lax; Secure");
  // Off vyavasth.in it stays on the host, and http has no Secure.
  assert.equal(noOffersFlagCookie("localhost", false), "vy_no_offers=1; Max-Age=31536000; Path=/; SameSite=Lax");
  // Same domain rule as the signed-in flag.
  const domainOf = (c: string) => /Domain=([^;]+)/.exec(c)?.[1];
  assert.equal(domainOf(noOffersFlagCookie("deliver.vyavasth.in", true)), domainOf(signedInFlagCookie("deliver.vyavasth.in", 60, true)));
});

test("each environment reads only its own offers-off flag", () => {
  assert.equal(hasNoOffersFlag("a=b; vy_no_offers=1", "deliver.vyavasth.in"), true);
  assert.equal(hasNoOffersFlag("vy_no_offers_dev=1", "deliver.vyavasth.in"), false);
  assert.equal(hasNoOffersFlag("vy_no_offers_dev=1", "dev.deliver.vyavasth.in"), true);
  assert.equal(hasNoOffersFlag("vy_no_offers=", "deliver.vyavasth.in"), false);
  assert.equal(hasNoOffersFlag("vy_signed_in=1", "deliver.vyavasth.in"), false);
});
