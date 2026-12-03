import { test } from "node:test";
import assert from "node:assert/strict";
import { acqCookie, answerCampaignTap, campaignLoginPath, isRecipientToken } from "./campaign-link.ts";

test("recipient tokens are CRM ULIDs only", () => {
  assert.equal(isRecipientToken("01KAXQ6Z3V8M9N2P4R5S6T7W8X"), true);
  assert.equal(isRecipientToken("__recipient__"), false);
  assert.equal(isRecipientToken("01kaxq6z3v8m9n2p4r5s6t7w8x"), false);
  assert.equal(isRecipientToken("01KAXQ6Z3V8M9N2P4R5S6T7W8"), false);
  assert.equal(isRecipientToken("01KAXQ6Z3V8M9N2P4R5S6T7WIL"), false);
  assert.equal(isRecipientToken(undefined), false);
});


const RID = "01KAXQ6Z3V8M9N2P4R5S6T7W8X";
const env = { clickUrl: "https://crm.test/webhooks/click", secret: "s".repeat(32) };

test("a tap is told to the CRM, remembered for the whole domain, and lands on sign-in", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const crm = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ campaign: "free-event-login" }));
  }) as unknown as typeof fetch;
  const res = await answerCampaignTap(RID, "deliver.vyavasth.in", env, crm);
  assert.equal(calls[0].url, env.clickUrl);
  assert.deepEqual(JSON.parse(String(calls[0].init.body)), { token: RID, via: "login" });
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, `Bearer ${env.secret}`);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/login?utm_source=whatsapp&utm_medium=campaign&utm_campaign=free-event-login");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(
    res.headers.get("set-cookie"),
    `vy_acq=${RID}; Max-Age=2592000; Path=/; Domain=vyavasth.in; Secure; SameSite=Lax`,
  );
  assert.ok(!res.headers.get("location")!.includes(RID));
});

test("a broken CRM or a bad id still lands on sign-in; a bad id is neither sent nor remembered", async () => {
  let asked = 0;
  const down = (async () => {
    asked++;
    throw new Error("down");
  }) as unknown as typeof fetch;
  const res = await answerCampaignTap(RID, "deliver.vyavasth.in", env, down);
  assert.match(res.headers.get("location")!, /^\/login\?.*utm_campaign=whatsapp-campaign$/);
  assert.match(res.headers.get("set-cookie")!, new RegExp(RID));
  const bad = await answerCampaignTap("919876543210", "deliver.vyavasth.in", env, down);
  assert.match(bad.headers.get("location")!, /^\/login/);
  assert.equal(bad.headers.get("set-cookie"), null);
  assert.equal(asked, 1);
});

test("the slug is sanitised, and off vyavasth.in the cookie stays on its host", () => {
  assert.match(campaignLoginPath("Bad Slug<script>"), /utm_campaign=whatsapp-campaign$/);
  assert.doesNotMatch(acqCookie(RID, "localhost"), /Domain=/);
  assert.doesNotMatch(acqCookie(RID, "evilvyavasth.in"), /Domain=/);
});
