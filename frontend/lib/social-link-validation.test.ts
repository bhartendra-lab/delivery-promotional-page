import { test } from "node:test";
import assert from "node:assert/strict";
import { validateSocialLinkInput } from "./social-platforms.ts";

test("a link on another site is rejected in a social field", () => {
  assert.match(validateSocialLinkInput("instagram", "https://sup.com") ?? "", /should be on instagram\.com/);
  assert.match(validateSocialLinkInput("instagram", "www.sup.com") ?? "", /should be on instagram\.com/);
});

test("garbage in a portal field is rejected", () => {
  assert.ok(validateSocialLinkInput("wedmegood", "######.com"));
  assert.ok(validateSocialLinkInput("wedmegood", "radiant"));
});

test("a username, dotted or not, is accepted; one with spaces or symbols is not", () => {
  assert.equal(validateSocialLinkInput("instagram", "@radiant.studio"), null);
  assert.equal(validateSocialLinkInput("instagram", "sup"), null);
  assert.match(validateSocialLinkInput("instagram", "my studio!") ?? "", /valid Instagram username/);
});

test("the platform's own domains and short links are accepted", () => {
  assert.equal(validateSocialLinkInput("instagram", "instagram.com/radiant"), null);
  assert.equal(validateSocialLinkInput("youtube", "https://youtu.be/abc"), null);
  assert.equal(validateSocialLinkInput("x", "twitter.com/radiant"), null);
  assert.equal(validateSocialLinkInput("justdial", "https://jsdl.in/abc"), null);
});

test("a portal link in the wrong field names the right one", () => {
  assert.match(validateSocialLinkInput("instagram", "https://justdial.com/x") ?? "", /Justdial field/);
});

test("the saved value is never re-checked, so older links keep saving", () => {
  assert.equal(validateSocialLinkInput("instagram", "https://linktr.ee/radiant", "https://linktr.ee/radiant"), null);
  assert.ok(validateSocialLinkInput("instagram", "https://linktr.ee/other", "https://linktr.ee/radiant"));
});
