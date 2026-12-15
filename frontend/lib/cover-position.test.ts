import { test } from "node:test";
import assert from "node:assert/strict";
import { COVER_FRAMES, coverOverflow, formatPos, normalizePos, panPos, parsePosNums } from "./cover-position.ts";

test("the stored focal point round-trips", () => {
  assert.deepEqual(parsePosNums(formatPos(12.34, 87.66)), [12.3, 87.7]);
  assert.equal(formatPos(...parsePosNums("50% 35%")), "50.0% 35.0%");
});

test("out-of-range points clamp, and an unreadable one is the centre", () => {
  assert.equal(formatPos(-5, 140), "0.0% 100.0%");
  assert.deepEqual(parsePosNums("center"), [50, 50]);
  assert.equal(normalizePos(undefined), "50.0% 50.0%");
});

test("a landscape photo overflows sideways on the phone and vertically on a wide frame", () => {
  const img = { w: 6000, h: 4000 };
  const phone = coverOverflow(img, COVER_FRAMES.mobile);
  assert.equal(phone.y, 0);
  assert.ok(phone.x > 0);
  const wide = coverOverflow(img, { w: 1600, h: 300 });
  assert.equal(wide.x, 0);
  assert.ok(wide.y > 0);
});

test("a drag only moves the axis that frame can show", () => {
  const img = { w: 6000, h: 4000 };
  const frame = { w: 195, h: 394 }; // half-size phone frame
  const [x, y] = panPos([50, 50], 20, 80, img, frame);
  assert.ok(x < 50);
  assert.equal(y, 50);
});

test("dragging the full overflow moves the point edge to edge", () => {
  const img = { w: 4000, h: 6000 };
  const frame = { w: 400, h: 300 };
  const o = coverOverflow(img, frame);
  assert.deepEqual(panPos([100, 100], 0, o.y, img, frame), [100, 0]);
});
