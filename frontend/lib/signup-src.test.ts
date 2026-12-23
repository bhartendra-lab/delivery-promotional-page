import { test } from "node:test";
import assert from "node:assert/strict";
import { captureSignupSrc, isSignupSrc, takeSignupSrc } from "./signup-src.ts";

function memory() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

test("isSignupSrc: the site's tags pass, anything personal or odd does not", () => {
  for (const ok of ["exclusive", "welcome", "hero_bulk", "compare_photon-weddifly_top", "price_post_kwikpic-price-plans-india_inline"]) {
    assert.equal(isSignupSrc(ok), true, ok);
  }
  for (const bad of [null, "", "a@b.in", "9876543210", "Has Space", "<script>", "x".repeat(65)]) {
    assert.equal(isSignupSrc(bad), false, String(bad));
  }
});

test("the tag is kept until sign up, then counted once", () => {
  const store = memory();
  captureSignupSrc("?src=hero_bulk&next=/dashboard", store);
  captureSignupSrc("?error=auth_failed", store);
  assert.deepEqual(takeSignupSrc(store), { src: "hero_bulk" });
  assert.deepEqual(takeSignupSrc(store), {});
});

test("the latest tagged link wins; a bad tag changes nothing", () => {
  const store = memory();
  captureSignupSrc("?src=hero_bulk", store);
  captureSignupSrc("?src=compare_kwikpic_top", store);
  captureSignupSrc("?src=a@b.in", store);
  assert.deepEqual(takeSignupSrc(store), { src: "compare_kwikpic_top" });
});

test("blocked storage never throws", () => {
  const fail = () => {
    throw new Error("blocked");
  };
  const blocked = { getItem: fail, setItem: fail, removeItem: fail };
  captureSignupSrc("?src=hero_bulk", blocked);
  assert.deepEqual(takeSignupSrc(blocked), {});
  captureSignupSrc("?src=hero_bulk", null);
  assert.deepEqual(takeSignupSrc(null), {});
});
