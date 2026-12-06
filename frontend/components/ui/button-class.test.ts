import { test } from "node:test";
import assert from "node:assert/strict";
import { buttonClass } from "./button-class.ts";

const has = (s: string, c: string) => s.split(" ").includes(c);

test("height, padding and label size travel together", () => {
  assert.ok(has(buttonClass({ size: "md" }), "h-10") && has(buttonClass({ size: "md" }), "text-[14px]"));
  assert.ok(has(buttonClass({ size: "sm" }), "h-9") && has(buttonClass({ size: "sm" }), "text-[13px]"));
  assert.ok(has(buttonClass({ size: "xs" }), "h-8") && has(buttonClass({ size: "xs" }), "text-[12.5px]"));
});

test("a caller's class replaces the default of its group", () => {
  const c = buttonClass({ className: "px-6 gap-1.5 w-full" });
  assert.ok(has(c, "px-6") && !has(c, "px-4"));
  assert.ok(has(c, "gap-1.5") && !has(c, "gap-2"));
  assert.ok(has(c, "w-full"));
  const pill = buttonClass({ className: "rounded-full" });
  assert.ok(has(pill, "rounded-full") && !has(pill, "rounded-field"));
  const bold = buttonClass({ variant: "secondary", className: "font-semibold" });
  assert.ok(has(bold, "font-semibold") && !has(bold, "font-medium"));
});

test("responsive overrides never remove the base", () => {
  const c = buttonClass({ className: "sm:px-5" });
  assert.ok(has(c, "px-4") && has(c, "sm:px-5"));
});

test("every button keeps the focus ring and control radius", () => {
  for (const variant of ["primary", "secondary", "danger"] as const) {
    const c = buttonClass({ variant });
    assert.ok(has(c, "brand-focus") && has(c, "rounded-field"), variant);
  }
});
