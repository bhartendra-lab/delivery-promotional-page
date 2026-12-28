import { test } from "node:test";
import assert from "node:assert/strict";
import { failedPhotoCount, uploadFailureEvents, uploadFailureLines, uploadFailureOf, uploadFailureTitle, uploadLogEvent } from "./upload-failure.ts";

const rec = (over: object = {}) => ({ status: "failed", filename: "a.jpg", lastError: "Failed to fetch", updatedAt: 100, ...over });

test("a clean run has nothing to report", () => {
  assert.equal(uploadFailureOf([], 0, false), null);
  assert.equal(uploadFailureOf([rec({ status: "saved" })], 0, false), null);
});

test("a photo still waiting when the run ended was not sent", () => {
  const f = uploadFailureOf([rec({ status: "saved" }), rec({ status: "pending" }), rec({ status: "compressed" })], 0, false);
  assert.deepEqual(f, { heic: 0, unreadable: 0, notSent: 2, notSentStep: "not_reached", notSaved: 0 });
  assert.equal(uploadFailureOf([rec({ status: "pending", updatedAt: 99 })], 100, false), null);
});

test("the step most photos stopped at is named", () => {
  const f = uploadFailureOf([rec(), rec({ lastError: "presign: refused" }), rec({ lastError: "presign: refused" }), rec({ lastError: "archive: x" })], 0, false);
  assert.equal(f?.notSentStep, "sign");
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
  assert.deepEqual(f, { heic: 1, unreadable: 1, notSent: 3, notSentStep: "send", notSaved: 0 });
  assert.equal(failedPhotoCount(f!), 5);
});

test("a failure from before this run is not reported again", () => {
  assert.equal(uploadFailureOf([rec({ updatedAt: 99 })], 100, false), null);
  assert.equal(uploadFailureOf([rec({ updatedAt: 100 })], 100, false)?.notSent, 1);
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
  assert.deepEqual(uploadFailureEvents({ heic: 3, unreadable: 0, notSent: 60, notSentStep: "sign", notSaved: 0 }, 0, "Safari 18.1"), [
    { type: "heic", step: "prepare", scope: "none_saved", photo_count_bucket: "1-50", browser: "Safari 18.1" },
    { type: "not_sent", step: "sign", scope: "none_saved", photo_count_bucket: "51-200", browser: "Safari 18.1" },
  ]);
  assert.deepEqual(uploadFailureEvents({ heic: 0, unreadable: 1, notSent: 0, notSaved: 2 }, 5, "Safari 18.1").map((e) => [e.type, e.step, e.scope]), [
    ["unreadable", "prepare", "some_saved"],
    ["not_saved", "save", "some_saved"],
  ]);
});

test("a lost upload log is reported by its error's name and whether it came back", () => {
  assert.deepEqual(uploadLogEvent({ reason: "InvalidStateError", recovered: true }, "Safari 18.1"), {
    type: "InvalidStateError",
    scope: "recovered",
    browser: "Safari 18.1",
  });
  assert.equal(uploadLogEvent({ reason: "UnknownError", recovered: false }, "Safari 18.1").scope, "lost");
});
