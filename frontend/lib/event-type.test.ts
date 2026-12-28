import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EVENT_TYPE_CHOICES,
  EVENT_TYPE_MAX,
  analyticsEventType,
  eventTypeError,
  eventTypeFormValue,
  normalizeEventType,
  savableEventType,
} from "./event-type.ts";
import { eventNamePlaceholderFor, exampleFoldersFor } from "./event-type-copy.ts";
import { laneSpecOf } from "./memory-lane.ts";
import { EVENT_TYPES } from "./types.ts";

test("Other is offered last, after every listed type", () => {
  assert.deepEqual([...EVENT_TYPE_CHOICES], [...EVENT_TYPES, "Other"]);
});

test("a listed type typed by hand becomes that type", () => {
  assert.equal(normalizeEventType("  wedding "), "Wedding");
  assert.equal(normalizeEventType("Baby   shower"), "Baby shower");
});

test("eventTypeError: the same answers as the backend", () => {
  for (const ok of [...EVENT_TYPES, "Baby shower", "Mehndi & Sangeet", "गोद भराई", "50th Jubilee", "x".repeat(EVENT_TYPE_MAX)]) {
    assert.equal(eventTypeError(ok), null, ok);
  }
  for (const bad of ["", "  ", "Other", "event", "2026", "=SUM(A1)", "<b>Party</b>", "x".repeat(EVENT_TYPE_MAX + 1)]) {
    assert.equal(typeof eventTypeError(bad), "string", bad);
  }
});

test("savableEventType keeps a custom type and drops the placeholder", () => {
  assert.equal(savableEventType("Baby shower"), "Baby shower");
  for (const none of ["Event", "", null, undefined]) assert.equal(savableEventType(none), undefined);
});

test("eventTypeFormValue: which chip a stored type turns on", () => {
  assert.deepEqual(eventTypeFormValue("Sports"), { choice: "Sports", custom: "" });
  assert.deepEqual(eventTypeFormValue("Baby shower"), { choice: "Other", custom: "Baby shower" });
  assert.deepEqual(eventTypeFormValue("Event"), { choice: null, custom: "" });
});

test("analytics never sees what a Studio typed", () => {
  assert.equal(analyticsEventType("Wedding"), "Wedding");
  assert.equal(analyticsEventType("Meera's shower"), "Other");
  assert.equal(analyticsEventType(null), undefined);
});

test("copy and the memory lane cope with any typed word, even an object's own", () => {
  for (const type of ["Baby shower", "constructor", "toString"]) {
    assert.equal(eventNamePlaceholderFor(type), eventNamePlaceholderFor("Other"), type);
    assert.equal(exampleFoldersFor(type).length, 3, type);
    const spec = laneSpecOf(type);
    assert.equal(spec.mood, "gathering", type);
    assert.equal(spec.headline, "A day worth keeping.", type);
  }
});
