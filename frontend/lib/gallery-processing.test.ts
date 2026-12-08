import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clientNotifyLine,
  galleryGettingReady,
  gettingReadyLine,
  processingChipLabel,
  readyInLabel,
  shareWaitWarning,
} from "./gallery-processing.ts";
import type { GalleryProcessingStatus } from "./types.ts";

const NOW = Date.parse("2026-12-08T10:00:00Z");
const status = (over: Partial<GalleryProcessingStatus> = {}): GalleryProcessingStatus => ({
  state: "processing",
  photos_waiting: 500,
  uploading: false,
  estimate_seconds: 470,
  estimated_ready_at: new Date(NOW + 470_000).toISOString(),
  first_notification_sent: false,
  ...over,
});

test("only a gallery still being read, with face search on, is 'getting ready'", () => {
  assert.equal(galleryGettingReady(status(), true), true);
  assert.equal(galleryGettingReady(status(), false), false);
  assert.equal(galleryGettingReady(status({ state: "ready" }), true), false);
  assert.equal(galleryGettingReady(null, true), false);
});

test("readyInLabel: minutes rounded up, hours past an hour, nothing when unknown or passed", () => {
  assert.equal(readyInLabel(status(), NOW), "about 8 min");
  assert.equal(readyInLabel(status({ estimated_ready_at: new Date(NOW + 20_000).toISOString() }), NOW), "about 1 min");
  assert.equal(readyInLabel(status({ estimated_ready_at: new Date(NOW + 80 * 60_000).toISOString() }), NOW), "about 1 hr 20 min");
  assert.equal(readyInLabel(status({ estimated_ready_at: new Date(NOW + 119 * 60_000).toISOString() }), NOW), "about 2 hr");
  assert.equal(readyInLabel(status({ uploading: true }), NOW), null);
  assert.equal(readyInLabel(status({ estimated_ready_at: null }), NOW), null);
  assert.equal(readyInLabel(status(), NOW + 471_000), null, "a dialog left open stops promising");
});

test("chip: the time while known, 'AI is reading' while uploading, 'Almost ready' after", () => {
  assert.equal(processingChipLabel(status(), NOW), "Getting ready · about 8 min");
  assert.equal(processingChipLabel(status({ uploading: true }), NOW), "AI is reading your photos");
  assert.equal(processingChipLabel(status(), NOW + 600_000), "Almost ready");
});

test("the upload dialog says what is happening in plain words", () => {
  const line = gettingReadyLine(status(), NOW);
  assert.match(line, /AI is now reading every photo/);
  assert.match(line, /about 8 min/);
  assert.doesNotMatch(line, /embed|pipeline|regroup|cluster/i);
});

test("clients: ask for a number, or say they'll be told on WhatsApp by themselves", () => {
  const ask = clientNotifyLine(status(), { hasClientNumbers: false }, NOW);
  assert.equal(ask.askForNumbers, true);
  assert.match(ask.text, /automatically as soon as it's ready \(about 8 min\)/);
  const first = clientNotifyLine(status(), { hasClientNumbers: true }, NOW);
  assert.equal(first.askForNumbers, false);
  assert.match(first.text, /automatically as soon as it's ready/);
  // A later upload: the once-a-day update, never a false "as soon as".
  const later = clientNotifyLine(status({ first_notification_sent: true }), { hasClientNumbers: true }, NOW);
  assert.match(later.text, /at most once a day, at 9 AM, 3 PM or 9 PM/);
  assert.doesNotMatch(later.text, /as soon as/);
});

test("share warning: wait this long, but sharing is never blocked", () => {
  const w = shareWaitWarning(status(), NOW);
  assert.match(w.body, /Please wait about 8 min before sharing/);
  assert.match(w.body, /You can still share now/);
  assert.match(shareWaitWarning(status({ uploading: true }), NOW).body, /until your upload finishes/);
});
