// lib/back-guard.ts — where Back may not land once a studio is signed in.
// PURE: the browser part is components/auth/useLeaveOnRestore.ts.
//
// After signing in, Back from the dashboard must never show the sign-in form,
// its code step, the Google hand-off or an onboarding step already done. Those
// pages already send a signed-in studio on when they load, but a page the
// browser restores from its back-forward cache comes back exactly as it was
// left, with nothing run again. These answers are asked on that restore.

/** The login page, restored while signed in: on to onboarding if it is still owed, else where the sign-in was headed. */
export function loginRestoreTarget({
  signedIn,
  onboardingOwed,
  redirectTo,
}: {
  signedIn: boolean;
  onboardingOwed: boolean;
  redirectTo: string;
}): string | null {
  if (!signedIn) return null;
  return onboardingOwed ? "/onboarding" : redirectTo;
}

/** Onboarding, restored once it is finished: the dashboard. Null while it is still owed (the step is right where it was). */
export function onboardingRestoreTarget({ signedIn, onboardingOwed }: { signedIn: boolean; onboardingOwed: boolean | null }): string | null {
  if (!signedIn) return "/login?next=/onboarding";
  return onboardingOwed === false ? "/dashboard" : null;
}

/** The Google callback, restored: it has done its job, so the dashboard (which sends on to onboarding if owed), or sign-in. */
export function callbackRestoreTarget({ signedIn }: { signedIn: boolean }): string {
  return signedIn ? "/dashboard" : "/login";
}
