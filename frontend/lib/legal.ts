/**
 * Versions of what people agree to on the web, mirrored from the backend's
 * src/config/legalVersions.js (GET /features answers `legal_versions`; the test
 * in lib/legal.test.ts pins these). Each wording is tied to its version string,
 * which is stored as legal proof: a new wording always gets a new version.
 */
export const STUDIO_TERMS_VERSION = "studio-v1.0";
export const CLIENT_EXTENSION_TERMS_VERSION = "ext-v1.0";
export const CHANGE_REQUEST_CONFIRM_VERSION = "change-v1.0";
// Guest face-search consent. v1.5 replaces v1.2, v1.6 replaces v1.4 (PolicyContext.tsx).
export const GUEST_FACE_CONSENT_VERSION = "v1.5";
export const GUEST_FACE_CONSENT_VERSION_FACE_FILTER = "v1.6";

export const LEGAL_PATHS = {
  studioTerms: "/legal/studio-terms",
  extensionTerms: "/legal/extension-terms",
} as const;

export const PRIVACY_POLICY_URL = "https://vyavasth.in/privacy-policy";

/** The owner's address for both support and grievances. */
export const SUPPORT_EMAIL = "support@vyavasth.in";
export const GRIEVANCE_EMAIL = "support@vyavasth.in";
export const GRIEVANCE_OFFICER = "Bhartendra Singh Chauhan";

/** Window event the API helper fires on a 403 STUDIO_TERMS_REQUIRED (StudioTermsGate opens the notice). */
export const STUDIO_TERMS_REQUIRED_EVENT = "vyavasth:studio-terms-required";

/** The Studio Terms block the backend adds to company/user details (needs_acceptance is per user). */
export type StudioTermsState = {
  required_version: string;
  user_accepted_version: string | null;
  company_accepted: boolean;
  needs_acceptance: boolean;
  accepts_for_company: boolean;
  url: string;
};
