/**
 * The upload journal: a copy of the engine's records in browser storage, kept
 * so an interrupted upload can be resumed after a reload.
 *
 * It is a COPY. The engine's in-memory records are the truth while the page is
 * open, and the backend is the truth about what is in the gallery. So nothing
 * here ever rejects into the pipeline: a photo must not fail, and create-media
 * must not be skipped, because a note about it could not be written.
 *
 * That is not hypothetical. Safari drops IndexedDB connections while a page is
 * open (its network process is killed or suspended, typically in the
 * background: WebKit bugs 197050, 277615, 309386). When journal writes were
 * awaited by the pipeline, one drop left every photo in storage and none in
 * the gallery.
 *
 * Each operation is tried twice, because a dropped connection usually works
 * again once reopened. A write that still fails stays owed and goes out with
 * the next one, so the copy catches up by itself once storage is back.
 */

import type { UploadRecord } from "./types.ts";

export type JournalStore = {
  list(bookingId: string): Promise<UploadRecord[]>;
  put(records: UploadRecord[]): Promise<void>;
  clear(bookingId: string): Promise<void>;
};

/** What happened to the journal since `resetReport`, for error reporting. */
export type JournalReport = {
  /** The error's name (a fixed word such as "InvalidStateError"), never its message. */
  reason: string;
  /** Everything owed has been written since. */
  recovered: boolean;
};

/** The longest the pipeline waits for a journal write it would like to have. */
const FLUSH_WAIT_MS = 4000;

export class UploadJournal {
  /** Ids whose stored copy is behind memory. */
  private owed = new Set<string>();
  /** The booking's stored records must go before anything else is written. */
  private clearOwed = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<void> = Promise.resolve();
  /** A sync is waiting for its turn; it will take everything owed by then. */
  private syncWaiting = false;
  private lastFailure: string | null = null;

  private readonly bookingId: string;
  private readonly read: (id: string) => UploadRecord | undefined;
  private readonly store: JournalStore;
  private readonly flushMs: number;

  constructor(
    bookingId: string,
    /** The record as it stands in memory now; undefined once it is gone. */
    read: (id: string) => UploadRecord | undefined,
    store: JournalStore,
    flushMs: number,
  ) {
    this.bookingId = bookingId;
    this.read = read;
    this.store = store;
    this.flushMs = flushMs;
  }

  /** This record changed: write it with the next flush. */
  mark(id: string): void {
    this.owed.add(id);
    if (this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.flushMs);
  }

  /** Write what is owed. Never rejects, and never waits long on a dead store. */
  async flush(waitMs = FLUSH_WAIT_MS): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.syncWaiting) {
      this.syncWaiting = true;
      this.chain = this.chain.then(() => {
        this.syncWaiting = false;
        return this.sync();
      });
    }
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.chain,
      new Promise<void>((resolve) => {
        giveUp = setTimeout(resolve, waitMs);
      }),
    ]);
    clearTimeout(giveUp);
  }

  /** Forget the booking. Empty the in-memory records BEFORE calling this. */
  async clear(): Promise<void> {
    this.owed.clear();
    this.clearOwed = true;
    await this.flush();
  }

  /** The stored records, or none when they cannot be read. */
  async load(): Promise<UploadRecord[]> {
    await this.flush();
    // Still holding records this engine already finished with: not to be revived.
    if (this.clearOwed) return [];
    try {
      return await this.attempt("read", () => this.store.list(this.bookingId));
    } catch {
      return [];
    }
  }

  resetReport(): void {
    this.lastFailure = null;
  }

  report(): JournalReport | null {
    if (!this.lastFailure) return null;
    return { reason: this.lastFailure, recovered: this.owed.size === 0 && !this.clearOwed };
  }

  private async sync(): Promise<void> {
    if (this.clearOwed) {
      try {
        await this.attempt("clear", () => this.store.clear(this.bookingId));
        this.clearOwed = false;
      } catch {
        return;
      }
    }
    if (this.owed.size === 0) return;
    const ids = [...this.owed];
    this.owed.clear();
    const records = ids.map((id) => this.read(id)).filter((r): r is UploadRecord => !!r);
    if (records.length === 0) return;
    try {
      await this.attempt("write", () => this.store.put(records));
    } catch {
      for (const id of ids) this.owed.add(id);
    }
  }

  /** Twice at most, and every failure is on the report even when the second try works. */
  private async attempt<T>(step: string, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (err) {
      this.failed(step, err);
      // It never answered: waiting that long again helps nobody.
      if ((err as { name?: string } | null)?.name === "TimeoutError") throw err;
      return work();
    }
  }

  private failed(step: string, err: unknown): void {
    // Once per outage, not once per flush.
    if (!this.lastFailure) {
      console.warn(`[upload:journal] ${step} failed; the upload carries on regardless`, err);
    }
    this.lastFailure = (err as { name?: string } | null)?.name || "Error";
  }
}
