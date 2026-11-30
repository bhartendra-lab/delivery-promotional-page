// lib/campaign-phone.ts — the server half of filling in the WhatsApp number on
// the login page (app/api/campaign-phone/route.ts). Pure: fetch and the
// settings are handed in.
//
// The vy_acq cookie (set by the /w tracking link) names the message; the CRM
// knows which number it went to, and decides whether that number may still be
// given out (sent in the last 30 days, studio not signed up). Only a
// convenience: signing in still needs the code sent to that WhatsApp.

import { acqFromCookieHeader, type SignupReportEnv } from "./signup-report.ts";

type CampaignPhoneEnv = Pick<SignupReportEnv, "clickUrl" | "secret">;

const TIMEOUT_MS = 3000;

/** The 10 digits of an Indian mobile number stored as "919876543210", or null: the login page takes no other kind. */
export function indianMobile(phone: unknown): string | null {
  return typeof phone === "string" ? (/^91([6-9]\d{9})$/.exec(phone)?.[1] ?? null) : null;
}

/** Null for every reason not to fill the field in, a slow or broken CRM included. */
export async function lookUpCampaignPhone(
  cookie: string | null,
  env: CampaignPhoneEnv,
  fetcher: typeof fetch = fetch,
): Promise<string | null> {
  const token = acqFromCookieHeader(cookie);
  if (!token || !env.clickUrl || !env.secret) return null;
  try {
    const res = await fetcher(new URL("login-phone", env.clickUrl).toString(), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.secret}` },
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    return indianMobile(((await res.json()) as { phone?: unknown } | null)?.phone);
  } catch {
    return null;
  }
}
