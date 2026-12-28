import test from "node:test";
import assert from "node:assert/strict";
import { deviceIdFromCookies, phoneStoreFrom, studioAppEventUrl, studioAppStoreUrl, studioDeviceFrom } from "./studio-device.ts";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const PIXEL = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const TAB = "Mozilla/5.0 (Linux; Android 14; SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const LINUX = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

test("phones are phones, tablets and computers are not", () => {
  assert.equal(studioDeviceFrom({ ua: IPHONE, maxTouchPoints: 5, shortSide: 390 }), "phone");
  assert.equal(studioDeviceFrom({ ua: PIXEL, uaMobile: true, maxTouchPoints: 5, shortSide: 412 }), "phone");
  assert.equal(studioDeviceFrom({ ua: TAB, uaMobile: false, maxTouchPoints: 10, shortSide: 800 }), "tablet");
  assert.equal(studioDeviceFrom({ ua: MAC, maxTouchPoints: 5, shortSide: 820 }), "tablet", "an iPad says it is a Mac");
  assert.equal(studioDeviceFrom({ ua: MAC, maxTouchPoints: 0, shortSide: 900 }), "computer");
  assert.equal(studioDeviceFrom({ ua: WINDOWS, uaMobile: false, maxTouchPoints: 10, shortSide: 900 }), "computer", "a touch laptop");
});

test("a phone asking for the desktop site is still a phone", () => {
  assert.equal(studioDeviceFrom({ ua: LINUX, uaMobile: false, maxTouchPoints: 5, shortSide: 412 }), "phone");
  assert.equal(studioDeviceFrom({ ua: MAC, maxTouchPoints: 5, shortSide: 390 }), "phone");
  assert.equal(phoneStoreFrom({ ua: LINUX }), "android");
  assert.equal(phoneStoreFrom({ ua: MAC }), "ios");
});

test("the app links: the right store, and the event inside the app", () => {
  assert.equal(phoneStoreFrom({ ua: IPHONE }), "ios");
  assert.equal(phoneStoreFrom({ ua: PIXEL }), "android");
  assert.match(studioAppStoreUrl("ios"), /^https:\/\/apps\.apple\.com\/app\/id\d+$/);
  assert.match(studioAppStoreUrl("android"), /id=in\.vyavasth\.studio$/);
  assert.equal(studioAppEventUrl("ios", "abc"), "vyavasth-studio://dashboard/events/abc");
  const intent = studioAppEventUrl("android", "abc");
  assert.match(intent, /^intent:\/\/dashboard\/events\/abc#Intent;/);
  // Android throws the whole link away over one key it does not know.
  for (const part of intent.split("#Intent;")[1].split(";").slice(0, -1)) assert.match(part, /^(scheme|package|S\.browser_fallback_url)=/);
  assert.match(intent, /;end$/);
});

test("the device id is read from its cookie, and a malformed one is ignored", () => {
  const id = "3f2b8c1e-9d4a-4f6b-8a7c-1e2d3c4b5a69";
  assert.equal(deviceIdFromCookies(`a=1; vy_device=${id}; b=2`), id);
  assert.equal(deviceIdFromCookies("vy_device=short"), null);
  assert.equal(deviceIdFromCookies("other_vy_device=x"), null);
  assert.equal(deviceIdFromCookies(""), null);
});
