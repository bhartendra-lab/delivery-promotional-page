import { test } from "node:test";
import assert from "node:assert/strict";
import { isTouchUploadDevice } from "./upload-device.ts";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const ANDROID_PHONE = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const ANDROID_TABLET = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

test("phones and tablets get the photos-first upload", () => {
  assert.equal(isTouchUploadDevice({ ua: IPHONE, maxTouchPoints: 5 }), true);
  assert.equal(isTouchUploadDevice({ ua: ANDROID_PHONE, uaMobile: true, maxTouchPoints: 5 }), true);
  assert.equal(isTouchUploadDevice({ ua: ANDROID_TABLET, uaMobile: false, maxTouchPoints: 5 }), true);
  // iPadOS reports a Mac; the touch screen gives it away.
  assert.equal(isTouchUploadDevice({ ua: MAC, maxTouchPoints: 5 }), true);
});

test("laptops keep the folder upload, touch screen or not", () => {
  assert.equal(isTouchUploadDevice({ ua: MAC, maxTouchPoints: 0 }), false);
  assert.equal(isTouchUploadDevice({ ua: WINDOWS, uaMobile: false, maxTouchPoints: 0 }), false);
  assert.equal(isTouchUploadDevice({ ua: WINDOWS, uaMobile: false, maxTouchPoints: 10 }), false);
});
