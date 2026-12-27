import { test } from "node:test";
import assert from "node:assert/strict";
import { failedPhotoCount, savedSince, uploadFailureEvents, uploadFailureLines, uploadFailureOf, uploadFailureTitle } from "./upload-failure.ts";

const rec = (over: object = {}) => ({ status: "failed", filename: "a.jpg", lastError: "Failed to fetch", updatedAt: 100, ...over });

test("a clean run has nothing to report", () => {
  assert.equal(uploadFailureOf([], 0, false), null);
  assert.equal(uploadFailureOf([rec({ status: "saved" }), rec({ status: "pending" })], 0, false), null);
});

test("each failure is counted by its cause", () => {
  const f = uploadFailureOf(
    [
      rec(),
      rec({ lastError: undefined }),
      rec({ filename: "IMG_1.HEIC", lastError: "compression: decode failed" }),
      rec({ filename: "b.jpg", lastError: "compression: decode failed" }),
      // Opened fine, then the connection dropped: the format is not the cause.
      rec({ filename: "IMG_2.heic" }),
    ],
    0,
    false,
  );
  assert.deepEqual(f, { heic: 1, unreadable: 1, notSent: 3, notSaved: 0 });
  assert.equal(failedPhotoCount(f!), 5);
});

test("a failure from before this run is not reported again", () => {
  assert.equal(uploadFailureOf([rec({ updatedAt: 99 })], 100, false), null);
  assert.equal(uploadFailureOf([rec({ updatedAt: 100 })], 100, false)?.notSent, 1);
});

test("only photos this run saved count as added", () => {
  const rows = [rec({ status: "saved", updatedAt: 99 }), rec({ status: "saved" }), rec(), rec({ status: "uploaded" })];
  assert.equal(savedSince(rows, 100), 1);
});

test("photos waiting to be saved count only when the save was refused", () => {
  const waiting = [rec({ status: "uploaded" })];
  assert.equal(uploadFailureOf(waiting, 0, false), null);
  assert.equal(uploadFailureOf(waiting, 0, true)?.notSaved, 1);
});

test("the words count correctly, give a next step and use no dashes", () => {
  const f = { heic: 1, unreadable: 1, notSent: 1250, notSaved: 2 };
  assert.equal(uploadFailureTitle(f), "1,252 photos didn't upload");
  assert.equal(uploadFailureTitle({ heic: 0, unreadable: 0, notSent: 1, notSaved: 0 }), "1 photo didn't upload");
  assert.equal(uploadFailureTitle({ heic: 0, unreadable: 0, notSent: 0, notSaved: 1 }), "1 photo not in the gallery yet");
  const lines = uploadFailureLines(f);
  assert.equal(lines.length, 4);
  assert.match(lines[0], /internet connection/);
  assert.match(lines[1], /1 HEIC photo .*JPG/);
  for (const line of [...lines, uploadFailureTitle(f)]) assert.doesNotMatch(line, /[–—]/);
});

test("analytics gets one entry per cause, in fixed words", () => {
  assert.deepEqual(uploadFailureEvents({ heic: 3, unreadable: 0, notSent: 60, notSaved: 0 }, 0), [
    { type: "heic", scope: "none_saved", photo_count_bucket: "1-50" },
    { type: "not_sent", scope: "none_saved", photo_count_bucket: "51-200" },
  ]);
  assert.deepEqual(uploadFailureEvents({ heic: 0, unreadable: 1, notSent: 0, notSaved: 2 }, 5).map((e) => [e.type, e.scope]), [
    ["unreadable", "some_saved"],
    ["not_saved", "some_saved"],
  ]);
});
