// lib/signed-in-flag.ts — tells the marketing website (landing repo,
// vyavasth.in) that this browser is signed in here, so its nav offers "Go to
// Dashboard" instead of "Log in". The session token stays on the dashboard's
// own host: this cookie holds "1" and nothing else. The names and the rule for
// picking one are repeated in the landing repo's lib/signed-in-flag.ts.

/** Dev has its own name: both environments share the vyavasth.in domain. */
export function signedInFlagName(appHostname: string): string {
  return appHostname === "dev.deliver.vyavasth.in" ? "vy_signed_in_dev" : "vy_signed_in";
}

/** The domain the flag is shared on; none off vyavasth.in (local, preview), where it stays on the host. */
export function signedInFlagDomain(appHostname: string): string | undefined {
  return appHostname.endsWith(".vyavasth.in") ? "vyavasth.in" : undefined;
}

/** The Set-Cookie / document.cookie value. A maxAge of 0 removes the flag. */
export function signedInFlagCookie(appHostname: string, maxAge: number, secure: boolean): string {
  const domain = signedInFlagDomain(appHostname);
  return `${signedInFlagName(appHostname)}=${maxAge > 0 ? "1" : ""}; Max-Age=${maxAge}; Path=/;${domain ? ` Domain=${domain};` : ""} SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function hasSignedInFlag(cookies: string, appHostname: string): boolean {
  return cookies.split("; ").includes(`${signedInFlagName(appHostname)}=1`);
}

/* ── "Offers off": the second flag ─────────────────────────────────────────
 * Set once the dashboard learns this studio is an existing customer or was
 * referred (company.offer_audience), so neither the website's banner and
 * pop-up nor the login page's slides ever offer it a free first event.
 * Unlike the signed-in flag it is NOT removed on sign-out: a customer who
 * signs out must still see no offers. It is never cleared: a studio does not go
 * back to being new. Same names and rules in both repos' lib/signed-in-flag.ts. */

/** One year: renewed every time the dashboard sets it. */
export const NO_OFFERS_FLAG_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/** Dev has its own name, as the signed-in flag does. */
export function noOffersFlagName(appHostname: string): string {
  return appHostname === "dev.deliver.vyavasth.in" ? "vy_no_offers_dev" : "vy_no_offers";
}

/** The Set-Cookie / document.cookie value: "1", on vyavasth.in exactly as the signed-in flag is, for a year. */
export function noOffersFlagCookie(appHostname: string, secure: boolean): string {
  const domain = signedInFlagDomain(appHostname);
  return `${noOffersFlagName(appHostname)}=1; Max-Age=${NO_OFFERS_FLAG_MAX_AGE_SECONDS}; Path=/;${domain ? ` Domain=${domain};` : ""} SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function hasNoOffersFlag(cookies: string, appHostname: string): boolean {
  return cookies.split("; ").includes(`${noOffersFlagName(appHostname)}=1`);
}
