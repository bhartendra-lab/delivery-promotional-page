/**
 * What is still missing on the onboarding studio details step, so the button
 * can stay on and say it. Only the required answers: how they heard about us
 * is checked by validateStudioAbout (lib/studio-about.ts).
 */

import { isValidPhone } from "./phone.ts";

export type StudioDetailsField = "studioName" | "phone" | "city" | "state";

/** The fields top to bottom, as the step shows them: the first one missing takes the focus. */
export const STUDIO_DETAILS_ORDER: readonly StudioDetailsField[] = ["studioName", "phone", "city", "state"];

export const STUDIO_DETAILS_MESSAGES: Record<StudioDetailsField, string> = {
  studioName: "Enter your studio name.",
  phone: "Enter your full WhatsApp number.",
  city: "Enter your city.",
  state: "Choose your state.",
};

export type StudioDetailsAnswers = {
  studioName: string;
  /** The number is asked only of a studio that signed up by email or Google. */
  needsNumber: boolean;
  phone: string;
  city: string;
  /** The step is asking for the state, and the city does not already place it. */
  stateRequired: boolean;
  stateCode: string;
};

/** The missing fields, top to bottom. Empty when the step can be sent. */
export function missingStudioDetails(a: StudioDetailsAnswers): StudioDetailsField[] {
  const missing: Record<StudioDetailsField, boolean> = {
    studioName: !a.studioName.trim(),
    phone: a.needsNumber && !isValidPhone(a.phone),
    city: !a.city.trim(),
    state: a.stateRequired && !a.stateCode,
  };
  return STUDIO_DETAILS_ORDER.filter((field) => missing[field]);
}
