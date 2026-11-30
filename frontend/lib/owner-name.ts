// lib/owner-name.ts: the owner's name as Studio Identity shows it. PURE.

import type { UserProfile } from "./types";

/**
 * The first and last name to show. The backend names an account "New Studio"
 * when sign-up gave no name (WhatsApp and email codes do not), so that pair is
 * shown as blank: nobody has entered a name yet.
 */
export function ownerNameOf(profile: Pick<UserProfile, "first_name" | "last_name"> | null | undefined): { first: string; last: string } {
  const first = profile?.first_name?.trim() ?? "";
  const last = profile?.last_name?.trim() ?? "";
  return first === "New" && last === "Studio" ? { first: "", last: "" } : { first, last };
}
