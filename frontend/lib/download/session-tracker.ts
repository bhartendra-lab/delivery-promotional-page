/**
 * Records a guest's downloads, one session per method that ran.
 *
 * The server lets a session be finished ONCE, and counts a session left at
 * "started" as every photo downloaded. So each run must be finished, and one
 * that failed with another method on offer has to wait: only the guest's next
 * move says whether it was a switch or a plain failure.
 *
 * PURE apart from the port it is given. Tested under `node --test`.
 */

import { switchedOutcome, type DownloadSessionOutcome } from "./session-outcome.ts";

/** The server's `session_type`. */
type SessionType = "single" | "multi_select" | "download_all";

export type SessionPort = {
  /** Record a started download; null when it could not be recorded. */
  record(ids: string[], type: SessionType): Promise<string | null>;
  finish(id: string, outcome: DownloadSessionOutcome): void;
};

export type SessionTracker = {
  /** What the next download is: a selection, or the whole view. */
  startsAs(type: SessionType): void;
  /** A method is now running. `switched` when it takes over from one on hold. */
  begin(ids: string[], switched: boolean): void;
  /** It ended, with nothing further on offer. */
  end(outcome: DownloadSessionOutcome): void;
  /** It failed, and the guest is looking at another way. */
  hold(outcome: DownloadSessionOutcome): void;
  /** The guest left. Safe to call at any time. */
  leave(): void;
};

/** The server reads "failed, no ids" as every photo. Say it that way when it is
 *  so: a browser only finishes a request from a closing page when it is small,
 *  and a whole gallery of ids is not. */
function withoutNeedlessIds(outcome: DownloadSessionOutcome, all: string[]): DownloadSessionOutcome {
  if (outcome.status !== "failed" || !outcome.failedMediaIds) return outcome;
  const missing = new Set(outcome.failedMediaIds);
  return all.every((id) => missing.has(id))
    ? { status: "failed", failureReason: outcome.failureReason }
    : outcome;
}

export function createSessionTracker(port: SessionPort): SessionTracker {
  let open: { ids: string[]; id: Promise<string | null>; held: DownloadSessionOutcome | null } | null = null;
  const settle = (outcome: DownloadSessionOutcome) => {
    const session = open;
    open = null;
    void session?.id.then((id) => {
      if (id) port.finish(id, withoutNeedlessIds(outcome, session.ids));
    });
  };
  let kind: SessionType = "multi_select";
  return {
    startsAs(type) {
      kind = type;
    },
    begin(ids, switched) {
      if (open) {
        const outcome = open.held ?? { status: "failed", failureReason: "The download did not finish" };
        settle(switched ? switchedOutcome(outcome) : outcome);
      }
      const wanted = ids.filter(Boolean);
      // One photo left over from a bigger download is still that download.
      const type = wanted.length === 1 && !switched && kind !== "download_all" ? "single" : kind;
      if (wanted.length > 0) open = { ids: wanted, id: port.record(wanted, type).catch(() => null), held: null };
    },
    end: settle,
    hold(outcome) {
      if (open) open.held = outcome;
    },
    leave() {
      if (open?.held) settle(open.held);
    },
  };
}
