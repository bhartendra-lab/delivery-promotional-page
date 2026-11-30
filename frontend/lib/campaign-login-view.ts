// lib/campaign-login-view.ts — the server half of "a campaign visitor opened
// the login page" (app/api/campaign-login-view/route.ts). Pure: fetch and the
// settings are handed in.
//
// The vy_acq cookie (set by the /w tracking link) names the message. The CRM
// keeps the first visit, for the "Opened login" step of its campaign funnel.
// Nothing is stored in the product, and nothing goes to a third party.

import { acqFromCookieHeader, type SignupReportEnv } from "./signup-report.ts";

type LoginViewEnv = Pick<SignupReportEnv, "clickUrl" | "secret">;

const TIMEOUT_MS = 3000;

/** Never throws: with a slow or broken CRM the visit is lost, the visitor is not. */
export async function reportLoginView(
  cookie: string | null,
  env: LoginViewEnv,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const token = acqFromCookieHeader(cookie);
  if (!token || !env.clickUrl || !env.secret) return;
  try {
    await fetcher(new URL("login-view", env.clickUrl).toString(), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.secret}` },
      body: JSON.stringify({ token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // See above.
  }
}
