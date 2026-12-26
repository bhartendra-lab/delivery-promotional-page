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
  result: (EngineResult & { partial?: boolean; unsavedIds?: string[] }) | null,
  error: string | null,
): DownloadSessionOutcome {
  if (!result) return { status: "failed", failureReason: error || "The download did not finish" };
  // Every photo the guest did not get, which for a stopped download is more
  // than the photos that were tried and failed.
  const missing = result.unsavedIds ?? result.failedIds;
  const failedMediaIds = missing?.length ? missing : undefined;
  if (result.cancelled) return { status: "failed", failureReason: "Cancelled before it started" };
  if (result.aborted) return { status: "failed", failureReason: "Stopped by the guest", failedMediaIds };
  if (result.failed > 0 || error) {
    const reason = result.failureReasons?.filter(Boolean).join("; ") || error || "Some photos could not be saved";
    return { status: "failed", failureReason: reason, failedMediaIds };
  }
  return { status: "success" };
}
