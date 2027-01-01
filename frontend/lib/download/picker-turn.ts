/**
 * One picker at a time.
 *
 * A folder or file picker takes a moment to appear, and on a phone the Download
 * button stays tappable until it does. A second tap then asked for a second
 * picker, the browser refused ("File picker already active"), and a guest with a
 * perfectly good picker on its way was shown a folder error instead.
 *
 * So a tap soon after another is ignored. Only SOON after: a picker that is open
 * covers the page, so a tap that lands much later means the picker never came or
 * never answered, and that guest must be let through to another way of saving.
 *
 * PURE apart from the clock, which a test can supply.
 */

/** How long a picker may take to cover the page before a tap counts again. */
export const PICKER_GRACE_MS = 5000;

export type PickerTurn = {
  /** False once a later tap has taken over, or the download was closed: the
   *  answer came too late and must be dropped. */
  live(): boolean;
  /** The picker answered. The next tap may open one. */
  done(): void;
};

export function createPickerTurns(now: () => number = Date.now) {
  let current: { at: number } | null = null;
  return {
    /** Null when this tap is a repeat of one whose picker is still opening. */
    take(): PickerTurn | null {
      if (current && now() - current.at < PICKER_GRACE_MS) return null;
      const mine = { at: now() };
      current = mine;
      return {
        live: () => current === mine,
        done: () => {
          if (current === mine) current = null;
        },
      };
    },
    /** The download was closed: whatever a picker still answers is stale. */
    clear(): void {
      current = null;
    },
  };
}
