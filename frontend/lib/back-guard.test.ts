import { test } from "node:test";
import assert from "node:assert/strict";
import { callbackRestoreTarget, loginRestoreTarget, onboardingRestoreTarget } from "./back-guard.ts";

test("Back to the login page after signing in goes on, never to the code step", () => {
  assert.equal(loginRestoreTarget({ signedIn: true, onboardingOwed: false, redirectTo: "/dashboard" }), "/dashboard");
  assert.equal(loginRestoreTarget({ signedIn: true, onboardingOwed: false, redirectTo: "/dashboard/events/1" }), "/dashboard/events/1");
  assert.equal(loginRestoreTarget({ signedIn: true, onboardingOwed: true, redirectTo: "/dashboard" }), "/onboarding");
  assert.equal(loginRestoreTarget({ signedIn: false, onboardingOwed: false, redirectTo: "/dashboard" }), null, "signed out: the form stays");
});

test("Back to a finished onboarding goes to the dashboard; an unfinished one stays", () => {
  assert.equal(onboardingRestoreTarget({ signedIn: true, onboardingOwed: false }), "/dashboard");
  assert.equal(onboardingRestoreTarget({ signedIn: true, onboardingOwed: true }), null);
  assert.equal(onboardingRestoreTarget({ signedIn: true, onboardingOwed: null }), null, "company unknown: left alone");
  assert.equal(onboardingRestoreTarget({ signedIn: false, onboardingOwed: false }), "/login?next=/onboarding");
});

test("Back to the Google callback never runs it again", () => {
  assert.equal(callbackRestoreTarget({ signedIn: true }), "/dashboard");
  assert.equal(callbackRestoreTarget({ signedIn: false }), "/login");
});
