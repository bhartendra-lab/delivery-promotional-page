/**
 * TEST SUPPORT ONLY. An in-memory folder that behaves like the File System
 * Access API where it matters to the download engine: `create: true` leaves an
 * empty file behind at once, and what is written only replaces the file when
 * the writable is closed.
 *
 * It proves the engine's rules. It does not prove that a real phone follows
 * them, which is why the PR carries a real-device checklist.
 */

import type { FsDirHandle, FsWritable } from "./engines.ts";
import type { PlanItem } from "./plan.ts";

export const domError = (name: string, message = "refused") => new DOMException(message, name);

type Fault = (path: string) => unknown;

export type FakeFaults = {
  /** Thrown by `getFileHandle`, the first thing done to any file. */
  open?: Fault;
  createWritable?: Fault;
  write?: Fault;
  close?: Fault;
  /** Thrown by `getDirectoryHandle({ create: true })`. */
  folder?: Fault;
  remove?: Fault;
};

const bytesOf = (size: number, fill = 9) => new Uint8Array(size).fill(fill);

export function fakeFolder({
  files = {},
  faults = {},
}: { files?: Record<string, number>; faults?: FakeFaults } = {}) {
  /** "folder/name" -> contents. Seeded files are filled with 9s, so a test can
   *  tell the guest's own file from a downloaded one. */
  const disk = new Map<string, Uint8Array>(
    Object.entries(files).map(([path, size]) => [path, bytesOf(size)]),
  );
  const folders = new Set<string>();
  for (const path of disk.keys()) {
    if (path.includes("/")) folders.add(path.slice(0, path.lastIndexOf("/") + 1));
  }
  const opened: string[] = [];
  const removed: string[] = [];
  const raise = (fault: Fault | undefined, path: string) => {
    const err = fault?.(path);
    if (err) throw err;
  };

  const fileHandle = (path: string, name: string) => ({
    kind: "file" as const,
    name,
    getFile: async () => new File([(disk.get(path) ?? bytesOf(0)) as BlobPart], name),
    createWritable: async () => {
      raise(faults.createWritable, path);
      const chunks: Uint8Array[] = [];
      return new WritableStream<Uint8Array>({
        write(chunk) {
          raise(faults.write, path);
          chunks.push(chunk);
        },
        close() {
          raise(faults.close, path);
          const whole = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
          let at = 0;
          for (const chunk of chunks) {
            whole.set(chunk, at);
            at += chunk.length;
          }
          disk.set(path, whole);
        },
      }) as FsWritable;
    },
  });

  const make = (prefix: string): FsDirHandle => ({
    kind: "directory",
    name: prefix ? prefix.slice(0, -1) : "Chosen",
    async *entries() {
      for (const path of [...disk.keys()]) {
        const rest = path.startsWith(prefix) ? path.slice(prefix.length) : "/";
        if (!rest.includes("/")) yield [rest, fileHandle(path, rest)] as const as never;
      }
    },
    async getDirectoryHandle(name, opts) {
      const path = `${prefix}${name}/`;
      if (opts?.create) {
        raise(faults.folder, path);
        folders.add(path);
      } else if (!folders.has(path)) throw domError("NotFoundError");
      return make(path);
    },
    async getFileHandle(name, opts) {
      const path = prefix + name;
      opened.push(path);
      raise(faults.open, path);
      if (!disk.has(path)) {
        if (!opts?.create) throw domError("NotFoundError");
        disk.set(path, bytesOf(0));
      }
      return fileHandle(path, name);
    },
    async removeEntry(name) {
      const path = prefix + name;
      raise(faults.remove, path);
      removed.push(path);
      disk.delete(path);
    },
  });

  return {
    dir: make(""),
    disk,
    opened,
    removed,
    /** "folder/name" -> size, sorted, for whole-folder assertions. */
    listing: () => Object.fromEntries([...disk].map(([p, b]) => [p, b.length] as const).sort()),
    /** Whether a seeded file still holds the guest's own bytes. */
    untouched: (path: string) => (disk.get(path)?.length ?? 0) > 0 && disk.get(path)!.every((b) => b === 9),
  };
}

export const PHOTO = new Uint8Array([1, 2, 3]);

export const photo = (
  mediaId: string,
  { name = `${mediaId}.jpg`, folderName = "", bytes = PHOTO.length, bytesEstimated = false }: Partial<PlanItem> = {},
): PlanItem => ({
  mediaId,
  url: `https://media.example/${mediaId}.jpg`,
  needsArchiveUrl: false,
  name,
  folderName,
  bytes,
  bytesEstimated,
  degraded: false,
});

export const photos = (count: number): PlanItem[] =>
  Array.from({ length: count }, (_, i) => photo(`m${i}`));

/** Swap `fetch` for the length of `run`. `answer` gets the media id and how
 *  many times that photo has been asked for (from 1). */
export async function withFetch<T>(
  answer: (id: string, nth: number, signal?: AbortSignal | null) => Response | Promise<Response>,
  run: (fetches: () => number) => Promise<T>,
): Promise<T> {
  const real = globalThis.fetch;
  const asked = new Map<string, number>();
  let total = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const id = /\/([^/]+)\.jpg/.exec(String(input))?.[1] ?? "";
    asked.set(id, (asked.get(id) ?? 0) + 1);
    total += 1;
    return answer(id, asked.get(id)!, init?.signal);
  }) as typeof fetch;
  try {
    return await run(() => total);
  } finally {
    globalThis.fetch = real;
  }
}

export const ok = () => new Response(PHOTO.slice());

/** A photo whose connection drops after the first chunk. */
export const droppedMidway = () =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
        setTimeout(() => controller.error(new TypeError("network error")), 0);
      },
    }),
  );
