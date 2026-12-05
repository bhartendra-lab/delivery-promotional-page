import { test } from "node:test";
import assert from "node:assert/strict";
import { hasSignedInFlag, signedInFlagCookie } from "./signed-in-flag.ts";

test("on vyavasth.in the flag reaches the website, and dev keeps its own", () => {
  assert.equal(signedInFlagCookie("deliver.vyavasth.in", 60, true), "vy_signed_in=1; Max-Age=60; Path=/; Domain=vyavasth.in; SameSite=Lax; Secure");
  assert.match(signedInFlagCookie("dev.deliver.vyavasth.in", 60, true), /^vy_signed_in_dev=1;.*Domain=vyavasth\.in;/);
});

test("elsewhere it stays on the host, and Max-Age 0 removes it", () => {
  assert.equal(signedInFlagCookie("localhost", 0, false), "vy_signed_in=; Max-Age=0; Path=/; SameSite=Lax");
});

test("each environment reads only its own flag", () => {
  assert.equal(hasSignedInFlag("a=b; vy_signed_in=1", "deliver.vyavasth.in"), true);
  assert.equal(hasSignedInFlag("vy_signed_in_dev=1", "deliver.vyavasth.in"), false);
  assert.equal(hasSignedInFlag("vy_signed_in=", "deliver.vyavasth.in"), false);
});
