import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FOLDER_REFUSAL_DAYS,
  forgetFolderRefusal,
  pickersHere,
  refusalStillCounts,
  rememberFolderRefusal,
  saveCapability,
} from "./capability.ts";

const DAY = 24 * 60 * 60 * 1000;

/** A browser with both pickers and its own storage. */
function withBrowser(stored: Record<string, string>, run: (store: Map<string, string>) => void, ua = "Chrome/150 Mobile") {
  const g = globalThis as { window?: unknown };
  const realWindow = g.window;
  const realNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const store = new Map(Object.entries(stored));
  g.window = {
    showDirectoryPicker() {},
    showSaveFilePicker() {},
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  };
  Object.defineProperty(globalThis, "navigator", { value: { userAgent: ua, maxTouchPoints: 5 }, configurable: true });
  try {
    run(store);
  } finally {
    g.window = realWindow;
    if (realNavigator) Object.defineProperty(globalThis, "navigator", realNavigator);
  }
}

test("a refusal lasts 30 days, then the folder is offered again", () => {
  const at = 1_800_000_000_000;
  assert.equal(FOLDER_REFUSAL_DAYS, 30);
  assert.equal(refusalStillCounts(String(at), at + 29 * DAY), true);
  assert.equal(refusalStillCounts(String(at), at + 30 * DAY), false);
  assert.equal(refusalStillCounts(String(at), at - DAY), false, "a clock set back does not extend it");
  for (const junk of [null, "", "yes"]) assert.equal(refusalStillCounts(junk, at), false);
});

test("the old permanent flag is ignored; a new refusal is honoured and can be cleared", () =>
  withBrowser({ "vy-dl-pickers-refused": "1" }, () => {
    forgetFolderRefusal(); // also drops the memoised answer
    assert.equal(saveCapability(), "directory");
    rememberFolderRefusal();
    assert.equal(saveCapability(), "memoryZip");
    assert.deepEqual(pickersHere(), { folder: true, saveFile: true }, "another folder can still be tried");
    forgetFolderRefusal();
    assert.equal(saveCapability(), "directory");
  }));

test("Samsung Internet is never offered either picker", () =>
  withBrowser(
    {},
    () => {
      forgetFolderRefusal();
      assert.equal(saveCapability(), "memoryZip");
      assert.deepEqual(pickersHere(), { folder: false, saveFile: false });
    },
    "SamsungBrowser/31.0 Chrome/148 Mobile",
  ));
