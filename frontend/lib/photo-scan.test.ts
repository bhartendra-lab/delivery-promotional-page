import { test } from "node:test";
import assert from "node:assert/strict";
import {
  foundLabel,
  newPhotoCount,
  parsePhotoScan,
  RETURN_SEARCH_MS,
  shouldSearchAgain,
  withPhotoScan,
  type PhotoScan,
} from "./photo-scan.ts";

const scan = (over: Partial<PhotoScan> = {}): PhotoScan => ({ state: "processing", search_stale: false, ...over });

test("the scan status rides beside the face filter's own query, or alone", () => {
  assert.equal(withPhotoScan(), "?include=photo_scan");
  const both = new URLSearchParams(withPhotoScan("?include=face_filter&scope=mine&if_key=a%2Fb"));
  assert.equal(both.get("include"), "face_filter,photo_scan");
  assert.equal(both.get("scope"), "mine");
  assert.equal(both.get("if_key"), "a/b");
});

test("an older backend, or anything malformed, is no status at all", () => {
  assert.equal(parsePhotoScan(undefined), null);
  assert.equal(parsePhotoScan({ state: "soon" }), null);
  assert.deepEqual(parsePhotoScan({ state: "ready" }), { state: "ready", search_stale: false });
  assert.deepEqual(parsePhotoScan({ state: "processing", search_stale: true }), { state: "processing", search_stale: true });
});

test("an out of date search is redone at once, however the check came about", () => {
  assert.equal(shouldSearchAgain(scan({ search_stale: true }), { returned: false, sinceLastSearchMs: 0 }), true);
  assert.equal(shouldSearchAgain(scan({ state: "ready", search_stale: true }), { returned: true, sinceLastSearchMs: 0 }), true);
});

test("while photos are scanned, only a returning Guest searches again, and not on every return", () => {
  assert.equal(shouldSearchAgain(scan(), { returned: false, sinceLastSearchMs: RETURN_SEARCH_MS * 9 }), false);
  assert.equal(shouldSearchAgain(scan(), { returned: true, sinceLastSearchMs: RETURN_SEARCH_MS - 1 }), false);
  assert.equal(shouldSearchAgain(scan(), { returned: true, sinceLastSearchMs: RETURN_SEARCH_MS }), true);
});

test("a finished, up to date gallery never searches again", () => {
  assert.equal(shouldSearchAgain(scan({ state: "ready" }), { returned: true, sinceLastSearchMs: RETURN_SEARCH_MS * 9 }), false);
  assert.equal(shouldSearchAgain(null, { returned: true, sinceLastSearchMs: RETURN_SEARCH_MS * 9 }), false);
});

test("only photos the Guest is not already shown are counted as new", () => {
  assert.equal(newPhotoCount(["a", "b"], ["b", "c", "a", "d"]), 2);
  assert.equal(newPhotoCount(["a", "b"], ["a"]), 0, "a photo that left the set is not a new one");
  assert.equal(newPhotoCount([], ["a"]), 1);
});

test("foundLabel", () => {
  assert.equal(foundLabel(56, 86), "56 more photos of you");
  assert.equal(foundLabel(1, 86), "1 more photo of you");
  assert.equal(foundLabel(1200, 0), "1,200 photos of you");
});
