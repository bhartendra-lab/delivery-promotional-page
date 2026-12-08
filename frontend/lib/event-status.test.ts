import { test } from "node:test";
import assert from "node:assert/strict";
import { eventDisplayStatus, EVENT_STATUS_DOT, EVENT_STATUS_HINT, EVENT_STATUS_LABEL, EVENT_STATUS_PILL, filterOf, isAwaitingPhotos, isLiveEvent } from "./event-status.ts";
import { FILTER_LABEL } from "./events-query.ts";

test("a published event is live, and deactivated once the studio switches it off", () => {
  assert.equal(eventDisplayStatus({ gallery_publish_status: "published", is_active: true }), "live");
  assert.equal(eventDisplayStatus({ gallery_publish_status: "published", is_active: false }), "deactivated");
});

test("an event with no is_active, or no status, is live (older events)", () => {
  assert.equal(eventDisplayStatus({ gallery_publish_status: "published" }), "live");
  assert.equal(eventDisplayStatus({ gallery_publish_status: "published", is_active: null }), "live");
  assert.equal(eventDisplayStatus({}), "live");
});

test("archived and expired win over the switch: an archived event that was deactivated is archived", () => {
  assert.equal(eventDisplayStatus({ gallery_publish_status: "archived", is_active: false }), "archived");
  assert.equal(eventDisplayStatus({ gallery_publish_status: "expired", is_active: false }), "expired");
  assert.equal(eventDisplayStatus({ gallery_publish_status: "archived", is_active: true }), "archived");
});

test("there is no draft: an unpublished row (pre-migration data) reads as live, or deactivated if switched off", () => {
  assert.equal(eventDisplayStatus({ gallery_publish_status: "unpublished" }), "live");
  assert.equal(eventDisplayStatus({ gallery_publish_status: "unpublished", is_active: true }), "live");
  assert.equal(eventDisplayStatus({ gallery_publish_status: "unpublished", is_active: false }), "deactivated");
});

test("the statuses are exactly Live, Deactivated, Archived and Expired, with a label, hint, dot and pill each", () => {
  const keys = ["live", "deactivated", "archived", "expired"];
  for (const table of [EVENT_STATUS_LABEL, EVENT_STATUS_HINT, EVENT_STATUS_DOT, EVENT_STATUS_PILL]) {
    assert.deepEqual(Object.keys(table).sort(), [...keys].sort());
  }
  assert.deepEqual(Object.values(EVENT_STATUS_LABEL), ["Live", "Deactivated", "Archived", "Expired"]);
  for (const text of [...Object.values(EVENT_STATUS_LABEL), ...Object.values(EVENT_STATUS_HINT)]) {
    assert.doesNotMatch(text, /draft/i);
  }
});

test("Awaiting photos is a label on a live event with no photos, never a status", () => {
  assert.equal(isAwaitingPhotos({ gallery_publish_status: "published", is_active: true, media_count: 0 }), true);
  assert.equal(isAwaitingPhotos({ media_count: 0 }), true); // an older event with no status fields is live
  assert.equal(isAwaitingPhotos({ gallery_publish_status: "unpublished", media_count: 0 }), true);
  assert.equal(isAwaitingPhotos({ gallery_publish_status: "published", media_count: 3 }), false);
  assert.equal(isAwaitingPhotos({ gallery_publish_status: "published" }), false); // count unknown
  assert.equal(isAwaitingPhotos({ gallery_publish_status: "published", media_count: null }), false);
  // Only live events wait for photos: a switched-off, archived or expired one does not.
  assert.equal(isAwaitingPhotos({ gallery_publish_status: "published", is_active: false, media_count: 0 }), false);
  assert.equal(isAwaitingPhotos({ gallery_publish_status: "archived", media_count: 0 }), false);
  assert.equal(isAwaitingPhotos({ gallery_publish_status: "expired", media_count: 0 }), false);
  // The status of an awaiting event is still Live.
  assert.equal(eventDisplayStatus({ gallery_publish_status: "published", media_count: 0 } as never), "live");
});

test("only a live event counts as live", () => {
  assert.equal(isLiveEvent({ gallery_publish_status: "published", is_active: true }), true);
  for (const row of [
    { gallery_publish_status: "published", is_active: false },
    { gallery_publish_status: "archived" },
    { gallery_publish_status: "expired" },
  ]) assert.equal(isLiveEvent(row), false);
  assert.equal(isLiveEvent({ gallery_publish_status: "unpublished" }), true); // no draft any more
});

test("the four filters: live is active, deactivated is deactivated, archived and expired are archived", () => {
  assert.equal(filterOf({ gallery_publish_status: "published" }), "active");
  assert.equal(filterOf({ gallery_publish_status: "published", is_active: false }), "deactivated");
  assert.equal(filterOf({ gallery_publish_status: "archived" }), "archived");
  assert.equal(filterOf({ gallery_publish_status: "expired" }), "archived");
  assert.equal(filterOf({ gallery_publish_status: "unpublished" }), "active");
});

test("the Active filter chip says Live; the filter id is still active", () => {
  assert.equal(FILTER_LABEL.active, "Live");
  assert.deepEqual(Object.values(FILTER_LABEL), ["All", "Live", "Deactivated", "Archived"]);
});

test("pill look: Live is success on success-soft, Deactivated is body text with a muted dot on white, Archived and Expired are muted", () => {
  assert.equal(EVENT_STATUS_PILL.live.fg, "var(--color-brand-success)");
  assert.equal(EVENT_STATUS_PILL.live.bg, "var(--color-brand-success-soft)");
  assert.equal(EVENT_STATUS_PILL.deactivated.fg, "var(--color-brand-body)");
  assert.equal(EVENT_STATUS_PILL.deactivated.bg, "var(--color-brand-surface-raised)");
  assert.equal(EVENT_STATUS_DOT.deactivated, "var(--color-brand-muted)");
  for (const s of ["archived", "expired"] as const) {
    assert.equal(EVENT_STATUS_PILL[s].fg, "var(--color-brand-muted)");
    assert.equal(EVENT_STATUS_DOT[s], "var(--color-brand-muted)");
  }
});

test("the Deactivated pill is labelled Deactivated with a neutral grey dot, not the warning colour", () => {
  assert.equal(EVENT_STATUS_LABEL.deactivated, "Deactivated");
  assert.equal(EVENT_STATUS_DOT.deactivated, "var(--color-brand-muted)");
  assert.notEqual(EVENT_STATUS_DOT.deactivated, EVENT_STATUS_DOT.live);
  assert.notEqual(EVENT_STATUS_DOT.deactivated, "var(--color-brand-warning)");
});
