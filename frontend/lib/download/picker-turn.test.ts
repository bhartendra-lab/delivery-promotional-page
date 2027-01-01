import { test } from "node:test";
import assert from "node:assert/strict";
import { isPermissionRefusal } from "./failure-step.ts";
import { domError } from "./fake-folder.ts";
import { createPickerTurns, PICKER_GRACE_MS } from "./picker-turn.ts";

function turnsWithClock() {
  const clock = { now: 1000 };
  return { clock, turns: createPickerTurns(() => clock.now) };
}

test("a double tap opens one picker, and the first tap's answer still counts", () => {
  const { clock, turns } = turnsWithClock();
  const first = turns.take();
  assert.ok(first);
  clock.now += 300;
  assert.equal(turns.take(), null);
  assert.equal(first.live(), true);
});

test("once the picker has answered, the next tap opens one at once", () => {
  const { turns } = turnsWithClock();
  turns.take()?.done();
  assert.ok(turns.take());
});

test("a picker that never answers does not lock the guest out, and its late answer is dropped", () => {
  const { clock, turns } = turnsWithClock();
  const hung = turns.take();
  clock.now += PICKER_GRACE_MS;
  const next = turns.take();
  assert.ok(next);
  assert.equal(hung?.live(), false);
  // The hung one finishing late must not free the turn now in use.
  hung?.done();
  assert.equal(next.live(), true);
  assert.equal(turns.take(), null);
});

test("closing the download drops whatever the picker answers afterwards", () => {
  const { turns } = turnsWithClock();
  const open = turns.take();
  turns.clear();
  assert.equal(open?.live(), false);
  assert.ok(turns.take());
});

test("'File picker already active' is not the browser refusing permission", () => {
  const busy = "Failed to execute 'showDirectoryPicker' on 'Window': File picker already active.";
  assert.equal(isPermissionRefusal(domError("NotAllowedError", busy)), false);
  assert.equal(isPermissionRefusal(domError("NotAllowedError")), true);
  assert.equal(isPermissionRefusal(domError("SecurityError")), true);
});
