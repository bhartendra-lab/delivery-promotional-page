import { test } from "node:test";
import assert from "node:assert/strict";
import { SETUP_CHECKLIST, setupDone, setupProgress } from "./setup-progress.ts";
import type { ReminderStatus } from "./types.ts";

const status = (o: { presets?: number; google?: boolean; social?: boolean; logo?: boolean; email?: boolean }) =>
  ({
    watermark: { preset_count: o.presets ?? 0 },
    branding: {
      checkpoints: {
        google_business: o.google ?? false,
        social_links: o.social ?? false,
        studio_logo: o.logo ?? false,
        business_email: o.email ?? false,
      },
    },
  }) as unknown as ReminderStatus;

test("unknown status gives no progress", () => {
  assert.equal(setupDone(null), null);
  assert.equal(setupProgress(null), null);
});

test("identity needs both the logo and the email", () => {
  assert.equal(setupDone(status({ logo: true }))?.identity, false);
  assert.equal(setupDone(status({ logo: true, email: true }))?.identity, true);
});

test("the checklist order and links follow the brief, custom domain is not in it", () => {
  assert.deepEqual(
    SETUP_CHECKLIST.map((i) => i.label),
    ["Studio identity", "Watermark presets", "Google reviews", "Social links"],
  );
  assert.ok(SETUP_CHECKLIST.every((i) => !/domain/i.test(i.label)));
});

test("progress counts what is done and reports completion", () => {
  const p = setupProgress(status({ presets: 2, google: true }));
  assert.equal(p?.done, 2);
  assert.equal(p?.total, 4);
  assert.equal(p?.complete, false);
  const all = setupProgress(status({ presets: 1, google: true, social: true, logo: true, email: true }));
  assert.equal(all?.complete, true);
});
