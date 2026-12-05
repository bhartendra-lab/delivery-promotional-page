import { test } from "node:test";
import assert from "node:assert/strict";
import { imageTypeFor, toShareFile } from "./share.ts";
import { refusesPickersFrom, resolveSaveCapability } from "./capability.ts";

test("a photo is shared under an image type even when storage says otherwise", () => {
  // iOS only offers "Save Image" for something it recognises as an image.
  assert.equal(imageTypeFor("IMG_5233.JPG", "image/jpeg"), "image/jpeg");
  assert.equal(imageTypeFor("IMG_5233.JPG", "application/octet-stream"), "image/jpeg");
  assert.equal(imageTypeFor("IMG_5233.HEIC", ""), "image/heic");
  assert.equal(imageTypeFor("scan.png", "binary/octet-stream"), "image/png");
  assert.equal(imageTypeFor("no-extension", ""), "image/jpeg");
});

test("toShareFile keeps the name and the bytes", () => {
  const file = toShareFile(new Blob(["abc"], { type: "application/octet-stream" }), "a.jpg");
  assert.equal(file.name, "a.jpg");
  assert.equal(file.size, 3);
  assert.equal(file.type, "image/jpeg");
});

test("the share sheet is the save only on an iOS device that can share files", () => {
  const picker = { showDirectoryPicker: () => {} };
  assert.equal(resolveSaveCapability({}, { ios: true, sharesFiles: true }), "share");
  // An old iOS, or a web view with no share sheet: back to building a ZIP.
  assert.equal(resolveSaveCapability({}, { ios: true, sharesFiles: false }), "memoryZip");
  // Android and desktop can share too, but their download already works.
  assert.equal(resolveSaveCapability({}, { ios: false, sharesFiles: true }), "memoryZip");
  assert.equal(resolveSaveCapability(picker, { ios: false, sharesFiles: true }), "directory");
});

test("cacheKeyed gives a download its own cache entry, and leaves signed URLs alone", async () => {
  const { cacheKeyed } = await import("../media-actions.ts");
  assert.equal(
    cacheKeyed("https://media.example/a/b.jpg", "deliver.example"),
    "https://media.example/a/b.jpg?o=deliver.example",
  );
  // Already has a query: possibly signed, so never touched.
  const signed = "https://media.example/a/b.jpg?X-Amz-Signature=abc";
  assert.equal(cacheKeyed(signed, "deliver.example"), signed);
  assert.equal(cacheKeyed("not a url", "deliver.example"), "not a url");
  assert.equal(cacheKeyed("https://media.example/a/b.jpg", ""), "https://media.example/a/b.jpg");
});

test("nativeDownloadUrl asks for a download and leaves signed URLs alone", async () => {
  const { nativeDownloadUrl } = await import("../media-actions.ts");
  assert.equal(nativeDownloadUrl("https://media.example/a/b.JPG"), "https://media.example/a/b.JPG?dl=1");
  const signed = "https://media.example/a/b.JPG?X-Amz-Signature=abc";
  assert.equal(nativeDownloadUrl(signed), signed);
});

test("a missing photo is told apart from a refused one", async () => {
  const { PhotoHttpError } = await import("../media-actions.ts");
  const err = new PhotoHttpError(404);
  assert.equal(err.status, 404);
  assert.equal(err.message, "Download failed: 404");
  assert.ok(err instanceof Error);
});

test("Samsung Internet is known to refuse its own folder picker; Chrome is not", () => {
  assert.equal(
    refusesPickersFrom(
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/31.0 Chrome/148.0.0.0 Mobile Safari/537.36",
    ),
    true,
  );
  assert.equal(
    refusesPickersFrom(
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36",
    ),
    false,
  );
  // A browser known to refuse is planned as a ZIP, never as a folder.
  assert.equal(
    resolveSaveCapability({ showDirectoryPicker: () => {} }, { ios: false, sharesFiles: false, pickersRefused: true }),
    "memoryZip",
  );
});
