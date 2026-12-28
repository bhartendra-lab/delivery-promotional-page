import { test } from "node:test";
import assert from "node:assert/strict";
import { UploadJournal } from "./journal.ts";
import type { UploadRecord } from "./types.ts";

const rec = (id: string, status = "pending") => ({ id, bookingId: "b", status, updatedAt: 1 }) as UploadRecord;

function setup() {
  const memory = new Map<string, UploadRecord>();
  const stored = new Map<string, UploadRecord>();
  const state = { down: false, hang: false, puts: 0 };
  const guard = async () => {
    if (state.hang) await new Promise(() => {});
    if (state.down) throw new DOMException("closing", "InvalidStateError");
  };
  const journal = new UploadJournal("b", (id) => memory.get(id), {
    list: async () => (await guard(), [...stored.values()]),
    put: async (records) => {
      state.puts++;
      await guard();
      for (const r of records) stored.set(r.id, r);
    },
    clear: async () => (await guard(), stored.clear()),
  }, 60_000);
  const change = (r: UploadRecord) => (memory.set(r.id, r), journal.mark(r.id));
  return { memory, stored, state, journal, change };
}

test.before(() => (console.warn = () => {}));

test("a write that failed goes out with the next one, as the record stands by then", async () => {
  const { stored, state, journal, change } = setup();
  state.down = true;
  change(rec("a"));
  await journal.flush();
  assert.deepEqual(journal.report(), { reason: "InvalidStateError", recovered: false });

  change(rec("a", "uploaded"));
  state.down = false;
  change(rec("b"));
  await journal.flush();
  assert.equal(stored.get("a")?.status, "uploaded");
  assert.equal(stored.size, 2);
  assert.deepEqual(journal.report(), { reason: "InvalidStateError", recovered: true });
});

test("records finished with are not brought back when clearing them failed", async () => {
  const { memory, stored, state, journal, change } = setup();
  change(rec("a", "uploaded"));
  await journal.flush();
  state.down = true;
  memory.clear();
  await journal.clear();
  assert.deepEqual(await journal.load(), []);

  state.down = false;
  change(rec("b"));
  await journal.flush();
  assert.deepEqual([...stored.keys()], ["b"]);
});

test("storage that never answers neither blocks the upload nor piles up writes", async () => {
  const { state, journal, change } = setup();
  state.hang = true;
  for (let i = 0; i < 20; i++) {
    change(rec(`r${i}`));
    await journal.flush(1);
  }
  assert.equal(state.puts, 1);
});
