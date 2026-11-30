import { test } from "node:test";
import assert from "node:assert/strict";
import { indianMobile, lookUpCampaignPhone } from "./campaign-phone.ts";

const RID = "01JD8K3M5N7P9Q1R2S4T6V8W0X";
const env = { clickUrl: "https://crm.test/webhooks/click", secret: "s".repeat(32) };
const cookie = `a=1; vy_acq=${RID}`;

function fake(body: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}

test("asks the CRM which number the message went to, and answers its 10 digits", async () => {
  const { f, calls } = fake({ phone: "919876543210" });
  assert.equal(await lookUpCampaignPhone(cookie, env, f), "9876543210");
  assert.equal(calls[0].url, "https://crm.test/webhooks/login-phone");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { token: RID });
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, `Bearer ${env.secret}`);
});

test("without a campaign cookie, or with the CRM not set up, the CRM is never asked", async () => {
  const { f, calls } = fake({ phone: "919876543210" });
  assert.equal(await lookUpCampaignPhone(null, env, f), null);
  assert.equal(await lookUpCampaignPhone("vy_acq=919876543210", env, f), null);
  assert.equal(await lookUpCampaignPhone(cookie, { ...env, secret: undefined }, f), null);
  assert.equal(await lookUpCampaignPhone(cookie, { ...env, clickUrl: undefined }, f), null);
  assert.equal(calls.length, 0);
});

test("a number the CRM holds back, an older CRM or a broken one leaves the field empty", async () => {
  assert.equal(await lookUpCampaignPhone(cookie, env, fake({ phone: null }).f), null);
  assert.equal(await lookUpCampaignPhone(cookie, env, fake(null).f), null);
  assert.equal(await lookUpCampaignPhone(cookie, env, fake({}, 404).f), null);
  const down = (async () => {
    throw new Error("down");
  }) as unknown as typeof fetch;
  assert.equal(await lookUpCampaignPhone(cookie, env, down), null);
});

test("only Indian mobile numbers are filled in", () => {
  assert.equal(indianMobile("919876543210"), "9876543210");
  assert.equal(indianMobile("917554001234"), "7554001234");
  assert.equal(indianMobile("912228001234"), null); // a landline
  assert.equal(indianMobile("14155550123"), null);
  assert.equal(indianMobile("9876543210"), null);
  assert.equal(indianMobile(919876543210), null);
});
