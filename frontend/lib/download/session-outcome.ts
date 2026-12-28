import type { EngineResult } from "./engines.ts";

/** How a download ended, as the `download-sessions` record stores it. */
export type DownloadSessionOutcome =
  | { status: "success" }
  | { status: "failed"; failureReason: string; failedMediaIds?: string[] };

/**
 * A finished bulk run → its session outcome. "success" only when every photo
 * saved (handed to the browser's own download manager counts: the page cannot
 * see further). Anything else is "failed" with a reason and, when the engine
 * knows them, the photos that did not save; without them the server treats
 * every photo of the session as not saved.
 */
export function bulkOutcome(
  result: (EngineResult & { partial?: boolean }) | null,
  error: string | null,
): DownloadSessionOutcome {
  if (!result) return { status: "failed", failureReason: error || "The download did not finish" };
  // Every photo the guest did not get, which for a stopped download is more
  // than the photos that were tried and failed.
  const missing = result.unsavedIds ?? result.failedIds;
  const failedMediaIds = missing?.length ? missing : undefined;
  if (result.cancelled) return { status: "failed", failureReason: "Cancelled before it started" };
  // Stopped, but everything had already arrived. Without ids the server would
  // read it as every photo missing.
  if (result.aborted && result.unsavedIds?.length === 0) return { status: "success" };
  if (result.aborted) return { status: "failed", failureReason: "Stopped by the guest", failedMediaIds };
  if (result.failed > 0 || result.stopped || missing?.length || error) {
    const reason = result.failureReasons?.filter(Boolean).join("; ") || error || "Some photos could not be saved";
    return { status: "failed", failureReason: reason, failedMediaIds };
  }
  return { status: "success" };
}

/** Marks a session whose guest carried on with another method, so the failure
 *  rate can leave it out. The photos are recorded exactly as before. */
export const SWITCHED_PREFIX = "Switched method:";

export function switchedOutcome(outcome: DownloadSessionOutcome): DownloadSessionOutcome {
  if (outcome.status !== "failed") return outcome;
  return { ...outcome, failureReason: `${SWITCHED_PREFIX} ${outcome.failureReason}` };
}
