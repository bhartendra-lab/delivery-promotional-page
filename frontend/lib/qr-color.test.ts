import { test } from "node:test";
import assert from "node:assert/strict";
import { expandHex, luminance, PRESETS, qrName, tooLightToScan } from "./qr-color.ts";

test("hex input: #RGB and #RRGGBB, with or without #, to lowercase #rrggbb", () => {
  assert.equal(expandHex("#C25"), "#cc2255");
  assert.equal(expandHex("c25a3a"), "#c25a3a");
  assert.equal(expandHex(" #ABCDEF "), "#abcdef");
  assert.equal(expandHex("#abcd"), null);
  assert.equal(expandHex("red"), null);
});

test("the scan guard: white and pale colours are too light, every preset scans", () => {
  assert.equal(tooLightToScan("#ffffff"), true);
  assert.equal(tooLightToScan("#f5e6c8"), true);
  assert.equal(tooLightToScan("#000000"), false);
  for (const p of PRESETS) assert.equal(tooLightToScan(p.hex), false, p.name);
  assert.equal(luminance("not a colour"), 0.35, "unparseable never trips the guard");
});

const mk = (id: string, color_code: string, createdAt: string) => ({ unique_id: id, color_code, createdAt });

test("a QR in one of the three named colours is called by it, in any hex spelling", () => {
  const all = [mk("a", "#2A2218", "2026-11-17"), mk("b", "#c25a3a", "2026-11-16"), mk("c", "#8A5A2E", "2026-11-15"), mk("d", "#C25", "2026-11-14")];
  assert.deepEqual(all.map((q) => qrName(q, all)), ["Dark", "Terracotta", "Brown", "QR 1"]);
});

test("any other colour is QR n by creation order, so adding a newer QR does not rename the old ones", () => {
  const first = mk("1", "#1F2A44", "2026-10-01T10:00:00Z");
  const second = mk("2", "#2E6B52", "2026-10-02T10:00:00Z");
  assert.equal(qrName(first, [second, first]), "QR 1");
  assert.equal(qrName(second, [second, first]), "QR 2");
  const third = mk("3", "#6B1F3A", "2026-10-03T10:00:00Z");
  assert.equal(qrName(first, [third, second, first]), "QR 1");
  assert.equal(qrName(third, [third, second, first]), "QR 3");
});

test("a named QR still counts toward the numbering of the others", () => {
  const dark = mk("d", "#2A2218", "2026-10-01T10:00:00Z");
  const navy = mk("n", "#1F2A44", "2026-10-02T10:00:00Z");
  assert.equal(qrName(navy, [navy, dark]), "QR 2");
});
