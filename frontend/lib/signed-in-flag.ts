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
