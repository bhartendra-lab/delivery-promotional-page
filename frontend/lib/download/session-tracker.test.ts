import { test } from "node:test";
import assert from "node:assert/strict";
import { bulkOutcome, SWITCHED_PREFIX, type DownloadSessionOutcome } from "./session-outcome.ts";
import { createSessionTracker } from "./session-tracker.ts";

function port() {
  const sessions: { ids: string[]; outcomes: DownloadSessionOutcome[] }[] = [];
  return {
    sessions,
    tracker: createSessionTracker({
      record: async (ids) => String(sessions.push({ ids, outcomes: [] }) - 1),
      finish: (id, outcome) => void sessions[Number(id)].outcomes.push(outcome),
    }),
  };
}
const flush = () => new Promise((r) => setImmediate(r));

/** Photos the server will count as downloaded (`saved` in its aggregate). */
const downloaded = (sessions: ReturnType<typeof port>["sessions"]) =>
  [
    ...new Set(
      sessions.flatMap(({ ids, outcomes: [o] }) =>
        !o || o.status === "success" ? ids : ids.filter((id) => (o.failedMediaIds ?? ids).includes(id) === false),
      ),
    ),
  ].sort();

const folderLost = bulkOutcome(
  {
    saved: 1, skipped: 1, failed: 1, failedIds: ["c"], unsavedIds: ["c", "d"], failureReasons: ["open: SomeError"],
    stopped: { kind: "lost", permissionRefused: false, step: "open", error: "SomeError" },
  },
  null,
);

test("a switched download is two sessions, the first marked as a switch", async () => {
  const { tracker, sessions } = port();
  tracker.begin(["a", "b", "c", "d"], false);
  tracker.hold(folderLost);
  await flush();
  assert.deepEqual(sessions[0].outcomes, [], "nothing is recorded until the guest chooses");
  tracker.begin(["c", "d"], true);
  tracker.end({ status: "success" });
  tracker.leave();
  await flush();
  assert.equal(sessions.length, 2);
  assert.deepEqual(sessions[0].outcomes, [
    { status: "failed", failureReason: `${SWITCHED_PREFIX} open: SomeError`, failedMediaIds: ["c", "d"] },
  ]);
  assert.deepEqual(sessions[1].outcomes, [{ status: "success" }]);
  assert.deepEqual(downloaded(sessions), ["a", "b", "c", "d"]);
});

test("leaving on the recovery screen is a plain failure, recorded once", async () => {
  const { tracker, sessions } = port();
  tracker.begin(["a", "b", "c", "d"], false);
  tracker.hold(folderLost);
  tracker.leave();
  tracker.leave();
  await flush();
  assert.deepEqual(sessions[0].outcomes, [{ status: "failed", failureReason: "open: SomeError", failedMediaIds: ["c", "d"] }]);
  assert.deepEqual(downloaded(sessions), ["a", "b"]);
});

test("trying the same method again is not a switch", async () => {
  const { tracker, sessions } = port();
  tracker.begin(["a"], false);
  tracker.hold({ status: "failed", failureReason: "network" });
  tracker.begin(["a"], false);
  await flush();
  assert.deepEqual(sessions[0].outcomes, [{ status: "failed", failureReason: "network" }]);
});

test("leaving mid-run settles nothing: the run's own end does", async () => {
  const { tracker, sessions } = port();
  tracker.begin(["a"], false);
  tracker.leave();
  await flush();
  assert.deepEqual(sessions[0].outcomes, []);
});

test("a stop is never recorded as every photo missing, or as a success it was not", () => {
  const all = { saved: 2, skipped: 0, failed: 0, aborted: true };
  assert.deepEqual(bulkOutcome({ ...all, unsavedIds: [] }, null), { status: "success" });
  const lost = bulkOutcome({ saved: 2, skipped: 0, failed: 0, unsavedIds: ["x"] }, null);
  assert.equal(lost.status, "failed");
});

test("when every photo failed the ids are left out, so a closing page can still send it", async () => {
  const { tracker, sessions } = port();
  tracker.begin(["a", "b"], false);
  tracker.end({ status: "failed", failureReason: "x", failedMediaIds: ["b", "a"] });
  await flush();
  assert.deepEqual(sessions[0].outcomes, [{ status: "failed", failureReason: "x" }]);
});
