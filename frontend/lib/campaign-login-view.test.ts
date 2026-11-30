import { test } from "node:test";
import assert from "node:assert/strict";
import { reportLoginView } from "./campaign-login-view.ts";

const RID = "01JD8K3M5N7P9Q1R2S4T6V8W0X";
const env = { clickUrl: "https://crm.test/webhooks/click", secret: "s".repeat(32) };
const cookie = `a=1; vy_acq=${RID}`;

function fake(status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    return new Response("{}", { status });
  }) as unknown as typeof fetch;
  return { f, calls };
}

test("tells the CRM which message's visitor opened login, and nothing else", async () => {
  const { f, calls } = fake();
  await reportLoginView(cookie, env, f);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://crm.test/webhooks/login-view");
  assert.equal(calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { token: RID });
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, `Bearer ${env.secret}`);
});

test("without a campaign cookie, or with the CRM not set up, the CRM is never told", async () => {
  const { f, calls } = fake();
  await reportLoginView(null, env, f);
  await reportLoginView("vy_acq=junk", env, f);
  await reportLoginView(cookie, { ...env, secret: undefined }, f);
  await reportLoginView(cookie, { ...env, clickUrl: undefined }, f);
  assert.equal(calls.length, 0);
});

test("an older or broken CRM never throws", async () => {
  await reportLoginView(cookie, env, fake(404).f);
  const down = (async () => {
    throw new Error("down");
  }) as unknown as typeof fetch;
  await reportLoginView(cookie, env, down);
});
