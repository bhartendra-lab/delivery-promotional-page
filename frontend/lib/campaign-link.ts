// lib/campaign-link.ts — pure helpers for the campaign tracking links. There
// are two, and they differ only in where a tap lands:
//
//   https://vyavasth.in/w/<id>          the home page (landing repo)
//   https://deliver.vyavasth.in/w/<id>  sign-in (app/w/[token]/route.ts here)
//
// Both record the tap with the CRM and set this cookie for the whole
// vyavasth.in domain. Same name and format in both repos.

/** First-party cookie holding the id of the message that brought this browser. */
export const ACQ_COOKIE = "vy_acq";
/** 30 days: long enough for a studio that taps today and signs up next week. */
export const ACQ_COOKIE_MAX_AGE = 30 * 24 * 60 * 60;

/** A CRM recipient id: a ULID, 26 Crockford base32 characters. */
export function isRecipientToken(v: unknown): v is string {
  return typeof v === "string" && /^[0-9A-HJKMNP-TV-Z]{26}$/.test(v);
}

/** Where a tap lands: sign-in, tagged for GA4. The slug comes from the CRM campaign name. */
export function campaignLoginPath(campaignSlug: string | null | undefined): string {
  const slug = campaignSlug && /^[a-z0-9-]{1,60}$/.test(campaignSlug) ? campaignSlug : "whatsapp-campaign";
  const q = new URLSearchParams({ utm_source: "whatsapp", utm_medium: "campaign", utm_campaign: slug });
  return `/login?${q.toString()}`;
}

/**
 * The Set-Cookie value. On vyavasth.in the cookie is for the whole domain, so
 * it replaces the one an earlier vyavasth.in/w link set instead of sitting
 * beside it, and the last message tapped is the one that counts. Anywhere else
 * (local, preview) it stays on that host.
 */
export function acqCookie(token: string, hostname: string): string {
  const shared = hostname === "vyavasth.in" || hostname.endsWith(".vyavasth.in");
  return `${ACQ_COOKIE}=${token}; Max-Age=${ACQ_COOKIE_MAX_AGE}; Path=/;${shared ? " Domain=vyavasth.in;" : ""} Secure; SameSite=Lax`;
}

type ClickEnv = { clickUrl?: string; secret?: string };

const CRM_TIMEOUT_MS = 1500;

/**
 * Answers a tap: tells the CRM (server to server), keeps the id in the cookie
 * and sends the Studio to sign-in. The id is not in the page's URL, so it never
 * reaches Google. Never fails the visitor: a bad id, an unset CRM, or a slow or
 * broken one all still land on sign-in. `host` is the address they opened.
 */
export async function answerCampaignTap(
  token: string,
  host: string,
  env: ClickEnv,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const valid = isRecipientToken(token);
  let campaign: string | null = null;
  if (valid && env.clickUrl && env.secret) {
    try {
      const res = await fetcher(env.clickUrl, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${env.secret}` },
        // "login": this is the sign-in button's link, so the CRM can tell it from the website's
        body: JSON.stringify({ token, via: "login" }),
        signal: AbortSignal.timeout(CRM_TIMEOUT_MS),
      });
      if (res.ok) campaign = ((await res.json()) as { campaign?: string | null }).campaign ?? null;
    } catch {
      // The tap is lost, the visitor is not.
    }
  }
  // A relative Location stays on the host they opened.
  const headers = new Headers({ location: campaignLoginPath(campaign), "cache-control": "no-store" });
  if (valid) headers.append("set-cookie", acqCookie(token, host.split(":")[0].toLowerCase()));
  return new Response(null, { status: 302, headers });
}
