import { test } from "node:test";
import assert from "node:assert/strict";
import { eventDeepLink, withoutEventDeepLink } from "./event-deep-link.ts";

test("reads the tab and the upload flag", () => {
  assert.deepEqual(eventDeepLink("?tab=access"), { tab: "access", upload: false, section: null });
  assert.deepEqual(eventDeepLink("?upload=1"), { tab: null, upload: true, section: null });
  assert.deepEqual(eventDeepLink("?tab=gallery&upload=1"), { tab: "gallery", upload: true, section: null });
});

test("reads the Guests section of the Access tab, and only there", () => {
  assert.deepEqual(eventDeepLink("?tab=access&section=guests"), { tab: "access", upload: false, section: "guests" });
  assert.deepEqual(eventDeepLink("?tab=gallery&section=guests"), { tab: "gallery", upload: false, section: null });
  assert.deepEqual(eventDeepLink("?section=guests"), { tab: null, upload: false, section: null });
  assert.deepEqual(eventDeepLink("?tab=access&section=other"), { tab: "access", upload: false, section: null });
});

test("anything else asks for nothing, and Smart Selects keeps its own reader", () => {
  assert.deepEqual(eventDeepLink(""), { tab: null, upload: false, section: null });
  assert.deepEqual(eventDeepLink("?tab=smart&collection=abc"), { tab: null, upload: false, section: null });
  assert.deepEqual(eventDeepLink("?tab=nope&upload=yes"), { tab: null, upload: false, section: null });
});

test("the read parameters are dropped and the rest kept", () => {
  assert.equal(withoutEventDeepLink("http://x.test/dashboard/events/1?tab=access&upload=1&keep=2#h"), "/dashboard/events/1?keep=2#h");
  assert.equal(withoutEventDeepLink("http://x.test/dashboard/events/1?tab=access&section=guests"), "/dashboard/events/1");
  assert.equal(withoutEventDeepLink("http://x.test/dashboard/events/1?tab=smart&collection=a"), "/dashboard/events/1?tab=smart&collection=a");
});
