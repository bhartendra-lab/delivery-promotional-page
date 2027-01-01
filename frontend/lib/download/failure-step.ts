/**
 * What a failed save means, decided by the STEP that failed.
 *
 * Browsers disagree about which error a bad folder raises, and new names keep
 * turning up, so a list of names is always one browser behind. The step cannot
 * be wrong in that way: if opening the file threw, the network was never
 * involved. An unknown error therefore gets safe behaviour from its step alone,
 * and a name is only ever used to refine it (permission refused, disk full).
 *
 * PURE. No globals and no aliased imports: tested under `node --test`.
 */

import { describeError } from "./failure.ts";

export type DownloadStep =
  /** Finding a free name, creating the file and opening it for writing. */
  | "open"
  /** Asking storage for the photo. */
  | "fetch"
  /** Receiving the photo's bytes. */
  | "read"
  /** Putting bytes into the file. */
  | "write"
  /** Finishing the file: the moment it really lands in the folder. */
  | "close";

/** An error that knows where it happened. `cause` is the original. */
export class StepError extends Error {
  readonly step: DownloadStep;
  constructor(step: DownloadStep, cause: unknown) {
    super(describeError(cause), { cause });
    this.name = "StepError";
    this.step = step;
  }
}

/** Run one step, naming it on whatever it throws. */
export async function during<T>(step: DownloadStep, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw err instanceof StepError ? err : new StepError(step, err);
  }
}

/** Whether the destination failed, as opposed to the photo or the network. */
export const isFileStep = (step: DownloadStep): boolean =>
  step === "open" || step === "write" || step === "close";

/** Read by name rather than `instanceof DOMException`: newer browsers throw
 *  QuotaExceededError as a class of its own. */
const nameOf = (err: unknown): string => String((err as { name?: unknown } | null)?.name ?? "");

/** Chrome's answer to a picker asked for while one is open. It arrives as a
 *  NotAllowedError, but nobody refused anything. */
const isPickerBusy = (err: unknown): boolean =>
  /picker already active/i.test(String((err as { message?: unknown } | null)?.message ?? ""));

export const isPermissionRefusal = (err: unknown): boolean =>
  (nameOf(err) === "NotAllowedError" || nameOf(err) === "SecurityError") && !isPickerBusy(err);

export const isDiskFull = (err: unknown): boolean => nameOf(err) === "QuotaExceededError";

/**
 * Different photos that must fail at a file step, with no photo saved in
 * between, before the destination itself is blamed. One is a locked file; two
 * can be bad luck.
 */
export const FOLDER_STRIKE_LIMIT = 3;

/** Why a run stopped before its last photo. */
export type StopReason = {
  kind:
    /** Nothing could be saved there. */
    | "unusable"
    /** It worked, then stopped working. */
    | "lost"
    /** No room left. Another method would hit the same wall. */
    | "diskFull";
  /** The browser said no, rather than merely failing. */
  permissionRefused: boolean;
  step: DownloadStep;
  /** The original error, as `"Name: message"`. */
  error: string;
};

/** Watches a run's file failures and says when the destination is to blame. */
export function destinationHealth() {
  let everSaved = false;
  let stopped: StopReason | undefined;
  const strikes = new Set<string>();

  const stop = (kind: StopReason["kind"], err: StepError) => {
    stopped ??= {
      kind,
      permissionRefused: isPermissionRefusal(err.cause),
      step: err.step,
      error: err.message,
    };
  };
  const broken = (err: StepError) => stop(everSaved ? "lost" : "unusable", err);

  return {
    get stopped() {
      return stopped;
    },
    saved() {
      everSaved = true;
      strikes.clear();
    },
    /** A file step just threw. True when trying again cannot help. */
    isFatal(err: StepError): boolean {
      if (!isFileStep(err.step)) return false;
      if (isDiskFull(err.cause)) stop("diskFull", err);
      else if (isPermissionRefusal(err.cause)) broken(err);
      else return false;
      return true;
    },
    /** A photo ran out of tries at a file step. */
    strike(photo: string, err: StepError) {
      strikes.add(photo);
      if (strikes.size >= FOLDER_STRIKE_LIMIT) broken(err);
    },
    /** The run ended with nothing saved and file failures only: too few photos
     *  to reach the limit, but the same verdict. */
    nothingWorked(err: StepError) {
      broken(err);
    },
  };
}
