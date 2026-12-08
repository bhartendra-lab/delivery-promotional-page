import { test } from "node:test";
import assert from "node:assert/strict";
import { eventMetaParts, eventsSubtitle } from "./event-card.ts";

test("subtitle is built from the counts, never fixed numbers", () => {
  assert.equal(eventsSubtitle({ all: 75, active: 13 }), "75 events · 13 live");
  assert.equal(eventsSubtitle({ all: 1, active: 1 }), "1 event · 1 live");
  assert.equal(eventsSubtitle({ all: 0, active: 0 }), "0 events");
  assert.equal(eventsSubtitle(undefined), null);
});

test("an undated event reads photos in folders", () => {
  assert.deepEqual(eventMetaParts({ event: "Wedding", media_count: 46, folder_count: 2, is_active: true, gallery_publish_status: "published" }), {
    parts: ["Wedding", "46 photos in 2 folders"],
    awaiting: false,
  });
});

test("a dated event reads the date then the photo count", () => {
  assert.deepEqual(eventMetaParts({ event: "Wedding", dateText: "9 Oct 2026", media_count: 120, folder_count: 3, is_active: true, gallery_publish_status: "published" }).parts, [
    "Wedding",
    "9 Oct 2026",
    "120 photos",
  ]);
});

test("one photo, no folders", () => {
  assert.deepEqual(eventMetaParts({ event: "Birthday", media_count: 1, folder_count: 0, is_active: true, gallery_publish_status: "published" }).parts, ["Birthday", "1 photo"]);
});

test("a live event with no photos is awaiting photos and shows no count", () => {
  const r = eventMetaParts({ event: "Wedding", media_count: 0, is_active: true, gallery_publish_status: "published" });
  assert.equal(r.awaiting, true);
  assert.deepEqual(r.parts, ["Wedding"]);
});

test("a deactivated or archived event with no photos is not awaiting photos", () => {
  assert.equal(eventMetaParts({ media_count: 0, is_active: false, gallery_publish_status: "published" }).awaiting, false);
  assert.equal(eventMetaParts({ media_count: 0, is_active: true, gallery_publish_status: "archived" }).awaiting, false);
});
