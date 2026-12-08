import { test } from "node:test";
import assert from "node:assert/strict";
import { THEME_CHOICES, applyTheme, effectiveTheme } from "./theme.ts";

test("only Light is available in this pass", () => {
  assert.deepEqual(THEME_CHOICES.filter((t) => t.available).map((t) => t.id), ["light"]);
  assert.deepEqual(THEME_CHOICES.map((t) => t.label), ["Light", "Dark", "Match my device"]);
});

test("an unavailable choice falls back to light, and applyTheme writes data-theme once", () => {
  assert.equal(effectiveTheme("dark"), "light");
  assert.equal(effectiveTheme("system"), "light");
  const root = { dataset: {} as DOMStringMap };
  assert.equal(applyTheme("dark", root), "light");
  assert.equal(root.dataset.theme, "light");
});
