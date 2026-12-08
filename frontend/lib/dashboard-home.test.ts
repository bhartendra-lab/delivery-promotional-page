import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ATTENTION_MAX_ROWS,
  attentionRowOf,
  attentionTitle,
  bigNumber,
  groupAttention,
  groupSummary,
  mergeAttention,
  monthLine,
  monthTiles,
  STEP_ORDER,
  todayLabel,
  type ServerAttentionItem,
  type UploadItem,
} from "./dashboard-home.ts";

const item = (o: Partial<ServerAttentionItem> & { kind: ServerAttentionItem["kind"] }, i = 1): ServerAttentionItem =>
  ({ booking_id: `b${i}`, name: `Event ${i}`, ...o }) as ServerAttentionItem;

test("each kind has one clear action, and a change request is status only", () => {
  const exp = attentionRowOf(item({ kind: "expiring", days_left: 3, ends_at: 1, plan: "pay_per_event" }));
  assert.deepEqual(exp.action, { label: "Extend", href: "/dashboard/events/b1?extend=1" });
  assert.equal(exp.text, "Closes in 3 days");
  const storage = attentionRowOf(item({ kind: "expiring", days_left: 1, ends_at: 1, plan: "storage" }));
  assert.deepEqual(storage.action, { label: "Extend", href: "/dashboard/events/b1" });
  assert.equal(storage.text, "Closes in 1 day");
  assert.equal(attentionRowOf(item({ kind: "expiring", days_left: 0, ends_at: 1, plan: "storage" })).text, "Closes today");
  assert.deepEqual(attentionRowOf(item({ kind: "deactivated" })).action, { label: "Reactivate", reactivate: true });
  assert.deepEqual(attentionRowOf(item({ kind: "missing_number", roles: ["bride", "groom"] })).action, { label: "Add number", href: "/dashboard/events/b1?tab=access" });
  assert.deepEqual(attentionRowOf(item({ kind: "no_photos", created_at: 1 })).action, { label: "Upload photos", href: "/dashboard/events/b1", primary: true });
  const cr = attentionRowOf(item({ kind: "change_request", request_type: "event_name" }));
  assert.equal(cr.action, null);
  assert.match(cr.text, /event name/);
});

test("the missing number row names who", () => {
  assert.match(attentionRowOf(item({ kind: "missing_number", roles: ["bride", "groom"] })).text, /either partner/);
  assert.match(attentionRowOf(item({ kind: "missing_number", roles: ["groom"] })).text, /Partner 2$/);
  assert.match(attentionRowOf(item({ kind: "missing_number", roles: ["bride"] })).text, /Partner 1$/);
});

test("one event with several steps is one group, steps in the set order whatever order the server sent them", () => {
  const server = [
    item({ kind: "change_request", request_type: "cover_photo" }),
    item({ kind: "deactivated" }),
    item({ kind: "expiring", days_left: 3, ends_at: 1, plan: "storage" }),
    item({ kind: "missing_number", roles: ["bride"] }),
    item({ kind: "no_photos", created_at: 1 }),
  ];
  const { groups, hidden } = mergeAttention(server, [{ booking_id: "b1", name: "Event 1", paused: false, percent: 5 }]);
  assert.equal(groups.length, 1);
  assert.equal(hidden, 0);
  assert.equal(groups[0].booking_id, "b1");
  assert.deepEqual(groups[0].steps.map((s) => s.kind), ["upload", "no_photos", "missing_number", "expiring", "deactivated", "change_request"]);
  assert.deepEqual([...STEP_ORDER], ["upload", "no_photos", "missing_number", "expiring", "deactivated", "change_request"]);
});

test("different events stay separate groups, one per booking, in the order they first appear (uploads first)", () => {
  const server = [item({ kind: "expiring", days_left: 2, ends_at: 1, plan: "storage" }, 2), item({ kind: "deactivated" }, 3), item({ kind: "no_photos", created_at: 1 }, 2)];
  const { groups } = mergeAttention(server, [{ booking_id: "b9", name: "Uploading", paused: false, percent: 1 }]);
  assert.deepEqual(groups.map((g) => g.booking_id), ["b9", "b2", "b3"]);
  assert.deepEqual(groups[1].steps.map((s) => s.kind), ["no_photos", "expiring"]);
  assert.equal(groups[1].name, "Event 2");
});

test("the cap counts EVENTS, not steps: 6 events with 3 steps each still show 6, and the rest are counted as events", () => {
  const server = Array.from({ length: 8 }, (_, e) =>
    (["no_photos", "missing_number", "expiring"] as const).map((kind) => item({ kind, roles: ["bride"], days_left: 4, ends_at: 1, plan: "storage", created_at: 1 } as never, e + 1)),
  ).flat();
  const { groups, hidden } = mergeAttention(server, []);
  assert.equal(groups.length, ATTENTION_MAX_ROWS);
  assert.equal(groups.reduce((n, g) => n + g.steps.length, 0), 18);
  assert.equal(hidden, 2);
  const open = mergeAttention(server, [], Number.POSITIVE_INFINITY);
  assert.equal(open.groups.length, 8);
  assert.equal(open.hidden, 0);
});

test("a paused upload says so, and an upload is the first step of its event", () => {
  const out = mergeAttention([item({ kind: "no_photos", created_at: 1 })], [{ booking_id: "b1", name: "N", paused: true, percent: 10 }]);
  assert.equal(out.groups[0].steps[0].text, "Upload paused at 10%");
  assert.deepEqual(out.groups[0].steps[0].action, { label: "Open", href: "/dashboard/events/b1" });
  assert.equal(out.groups[0].steps[0].dismissKey, null);
  assert.equal(mergeAttention([], [{ booking_id: "u1", name: "U", paused: false, percent: 42.4 }]).groups[0].steps[0].text, "Uploading, 42% done");
});

test("rows the server did not send (its total is larger) are counted as hidden events", () => {
  const out = mergeAttention([item({ kind: "no_photos", created_at: 1 })], [], 6, 40);
  assert.equal(out.groups.length, 1);
  assert.equal(out.hidden, 39);
});

test("nothing to do gives no groups", () => {
  assert.deepEqual(mergeAttention([], []), { groups: [], hidden: 0 });
});

test("an event with one step has no summary line; with two or more it says how many things are left", () => {
  const one = mergeAttention([item({ kind: "expiring", days_left: 2, ends_at: 1, plan: "storage" })], []).groups[0];
  assert.equal(groupSummary(one), null);
  const two = mergeAttention([item({ kind: "expiring", days_left: 2, ends_at: 1, plan: "storage" }), item({ kind: "missing_number", roles: ["groom"] })], []).groups[0];
  assert.equal(groupSummary(two), "2 things left");
});

test("a live event with no photos adds that the link is live and can be shared now; a switched off one does not", () => {
  const live = mergeAttention([item({ kind: "no_photos", created_at: 1 }), item({ kind: "missing_number", roles: ["bride", "groom"] })], []).groups[0];
  assert.equal(live.status, "live");
  assert.equal(live.awaitingPhotos, true);
  assert.equal(groupSummary(live), "2 things left · link is live, you can share it now");
  const off = mergeAttention([item({ kind: "no_photos", created_at: 1 }), item({ kind: "deactivated" })], []).groups[0];
  assert.equal(off.status, "deactivated");
  assert.equal(groupSummary(off), "2 things left");
  const noEmpty = mergeAttention([item({ kind: "expiring", days_left: 2, ends_at: 1, plan: "storage" }), item({ kind: "missing_number", roles: ["bride"] })], []).groups[0];
  assert.equal(groupSummary(noEmpty), "2 things left");
});

test("Upload photos is the one filled step button; every other step action is secondary", () => {
  const up = attentionRowOf(item({ kind: "no_photos", created_at: 1 }));
  assert.ok(up.action && "primary" in up.action && up.action.primary === true);
  for (const it of [
    item({ kind: "expiring", days_left: 3, ends_at: 1, plan: "pay_per_event" }),
    item({ kind: "missing_number", roles: ["bride"] }),
    item({ kind: "deactivated" }),
  ]) {
    const a = attentionRowOf(it).action;
    assert.ok(a && !("primary" in a && a.primary));
  }
});

test("the section label counts events", () => {
  assert.equal(attentionTitle(3), "Needs attention · 3 events");
  assert.equal(attentionTitle(1), "Needs attention · 1 event");
});

test("four tiles in order, each the all time total with this month under it", () => {
  const tiles = monthTiles({
    month_start: 1,
    views: { total: 100, month: 30 },
    leads: { total: 50, month: 12 },
    whatsapp_free: { total: 400, month: 40 },
    review_taps: { total: 9, month: 2, month_tracked: true },
  });
  assert.deepEqual(tiles.map((t) => t.key), ["views", "leads", "whatsapp_free", "review_taps"]);
  assert.deepEqual(tiles.map((t) => t.label), ["Gallery views", "Guest contacts", "WhatsApp messages sent", "Google review taps"]);
  assert.deepEqual(tiles.map(bigNumber), [100, 50, 400, 9]);
  assert.deepEqual(monthLine(tiles[0]), { count: "30", rest: " this month" });
  assert.deepEqual(monthLine(tiles[2]), { count: "40", rest: " this month · always free" });
  assert.deepEqual(monthLine(tiles[3]), { count: "2", rest: " this month" });
});

test("review taps with no dated tap yet say the monthly count starts this month, not a number", () => {
  const t = monthTiles({
    month_start: 1,
    views: { total: 1, month: 1 },
    leads: { total: 1, month: 1 },
    whatsapp_free: { total: 1, month: 1 },
    review_taps: { total: 8, month: 0, month_tracked: false },
  })[3];
  assert.equal(bigNumber(t), 8);
  assert.deepEqual(monthLine(t), { count: null, rest: "Monthly count starts this month" });
});

test("a month with nothing yet still reads 0 this month, not as missing", () => {
  const t = monthTiles({ month_start: 1, views: { total: 7, month: 0 }, leads: { total: 0, month: 0 }, whatsapp_free: { total: 0, month: 0 }, review_taps: { total: 0, month: 0, month_tracked: true } });
  assert.deepEqual(monthLine(t[0]), { count: "0", rest: " this month" });
  assert.equal(bigNumber(t[1]), 0);
});

test("the old response shape still renders: value is the month figure and the total is hidden", () => {
  const s = (value: number) => ({ value, previous: 3, change: 10 });
  const tiles = monthTiles({ month_start: 1, views: s(30), leads: s(12), whatsapp_free: s(40), review_taps: s(9) });
  assert.deepEqual(tiles.map((t) => t.total), [null, null, null, 9]); // taps were all time before, so they stay the total
  assert.deepEqual(tiles.slice(0, 3).map(bigNumber), [30, 12, 40]);
  assert.deepEqual(monthLine(tiles[0]), { count: null, rest: "This month so far" });
  assert.deepEqual(monthLine(tiles[3]), { count: null, rest: "Monthly count starts this month" });
});

test("there is no change against last month any more", () => {
  const src = readFileSync(new URL("./dashboard-home.ts", import.meta.url), "utf8");
  assert.ok(!/changeLabel|on last month/.test(src));
});

test("no em dashes in the dashboard copy", () => {
  const src = readFileSync(new URL("./dashboard-home.ts", import.meta.url), "utf8");
  assert.ok(!src.includes(String.fromCharCode(0x2014)));
});

test("each step can be closed by its own key, so closing one step leaves its event's other steps; a change request per type; an upload step cannot be closed", () => {
  const server = [item({ kind: "no_photos", created_at: 1 }), item({ kind: "deactivated" }), item({ kind: "change_request", request_type: "event_name" }), item({ kind: "change_request", request_type: "cover_photo" })];
  const group = mergeAttention(server, []).groups[0];
  const keys = group.steps.map((s) => s.dismissKey);
  assert.deepEqual(keys, ["no_photos", "deactivated", "change_request:event_name", "change_request:cover_photo"]);
  assert.equal(new Set(group.steps.map((s) => s.key)).size, 4); // each step has its own row key
  // Close one step (what NeedsAttention does: drop the row key), regroup: the event stays with the other three.
  const closedKey = group.steps[0].key;
  const left = groupAttention(group.steps.filter((s) => s.key !== closedKey));
  assert.equal(left.length, 1);
  assert.deepEqual(left[0].steps.map((s) => s.kind), ["deactivated", "change_request", "change_request"]);
  // Close the last step and the event leaves the list.
  assert.deepEqual(groupAttention([]), []);
  const { groups } = mergeAttention([], [{ booking_id: "u", name: "N", paused: false, percent: 1 }]);
  assert.equal(groups[0].steps[0].dismissKey, null);
});

test("View all opened lists every event with none left over; closed again it is back to 6", () => {
  const server = Array.from({ length: 9 }, (_, i) => item({ kind: "deactivated" }, i + 1));
  const open = mergeAttention(server, [], Number.POSITIVE_INFINITY);
  assert.equal(open.groups.length, 9);
  assert.equal(open.hidden, 0);
  assert.equal(mergeAttention(server, []).groups.length, ATTENTION_MAX_ROWS);
});

test("today reads as weekday, day and month on the India calendar day", () => {
  assert.equal(todayLabel(new Date("2026-12-08T10:00:00+05:30")), "Tuesday, 8 December");
  // 22:00 UTC on the 7th is already the 8th in India.
  assert.equal(todayLabel(new Date("2026-12-07T22:00:00Z")), "Tuesday, 8 December");
});
