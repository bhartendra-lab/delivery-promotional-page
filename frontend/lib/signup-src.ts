// lib/signup-src.ts — which page or button on vyavasth.in sent this studio to
// sign up. The site tags its links (/login?src=compare_kwikpic_top); the tag is
// kept for this browser tab, so it survives the trip to Google and back, and
// goes out once, as `src` on the sign_up event. Every access is wrapped:
// blocked storage only loses the tag, never the sign in.

const KEY = "vy_signup_src";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** One of our own tags: lower case words, never an email, a phone number or free text. */
export function isSignupSrc(v: unknown): v is string {
  return typeof v === "string" && /^[a-z][a-z0-9_-]{0,63}$/.test(v);
}

function tabStore(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Called when the login page opens. The latest tagged link wins; a page without a tag keeps the earlier one. */
export function captureSignupSrc(search: string, store: Store | null = tabStore()): void {
  const src = new URLSearchParams(search).get("src");
  if (!isSignupSrc(src)) return;
  try {
    store?.setItem(KEY, src);
  } catch {
    /* blocked storage */
  }
}

/** The sign_up event's `src` param, or nothing. Forgets the tag, so it is counted once. */
export function takeSignupSrc(store: Store | null = tabStore()): { src?: string } {
  try {
    const src = store?.getItem(KEY);
    store?.removeItem(KEY);
    return isSignupSrc(src) ? { src } : {};
  } catch {
    return {};
  }
}
