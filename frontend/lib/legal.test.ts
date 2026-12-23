import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  CHANGE_REQUEST_CONFIRM_VERSION,
  CLIENT_EXTENSION_TERMS_VERSION,
  GUEST_FACE_CONSENT_VERSION,
  GUEST_FACE_CONSENT_VERSION_FACE_FILTER,
  STUDIO_TERMS_VERSION,
} from "./legal.ts";

/**
 * The web's versions must be the backend's (backend/src/config/legalVersions.js).
 * When the backend checkout sits beside this repo, compare against it directly.
 */
const BACKEND = fileURLToPath(new URL("../../../Vyavasth/backend/src/config/legalVersions.js", import.meta.url));

function backendConstant(source: string, name: string): string | null {
  const m = source.match(new RegExp(`export const ${name} = "([^"]+)"`));
  return m ? m[1] : null;
}

test("the versions the web sends are the backend's", (t) => {
  let source: string;
  try {
    source = readFileSync(BACKEND, "utf8");
  } catch {
    t.skip("backend checkout not beside this repo");
    return;
  }
  assert.equal(backendConstant(source, "STUDIO_TERMS_VERSION"), STUDIO_TERMS_VERSION);
  assert.equal(backendConstant(source, "CLIENT_EXTENSION_TERMS_VERSION"), CLIENT_EXTENSION_TERMS_VERSION);
  assert.equal(backendConstant(source, "CHANGE_REQUEST_CONFIRM_VERSION"), CHANGE_REQUEST_CONFIRM_VERSION);
  assert.equal(backendConstant(source, "GUEST_FACE_CONSENT_VERSION"), GUEST_FACE_CONSENT_VERSION);
  assert.equal(backendConstant(source, "GUEST_FACE_CONSENT_VERSION_FACE_FILTER"), GUEST_FACE_CONSENT_VERSION_FACE_FILTER);
});

test("the guest consent component uses the same versions", () => {
  const ctx = readFileSync(fileURLToPath(new URL("../components/event/policy/PolicyContext.tsx", import.meta.url)), "utf8");
  assert.match(ctx, new RegExp(`POLICY_VERSION = "${GUEST_FACE_CONSENT_VERSION}"`));
  assert.match(ctx, new RegExp(`POLICY_VERSION_FACE_FILTER = "${GUEST_FACE_CONSENT_VERSION_FACE_FILTER}"`));
});
