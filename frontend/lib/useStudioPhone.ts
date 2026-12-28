"use client";

import { useSyncExternalStore } from "react";
import { useCompany } from "@/lib/useCompany";
import { currentStudioDevice } from "./studio-device";

const never = () => () => {};

/** Whether this is a phone. False on the server and on the first paint, so the markup matches. */
export function useIsStudioPhone(): boolean {
  return useSyncExternalStore(never, () => currentStudioDevice() === "phone", () => false);
}

/**
 * True when photos cannot be added in this browser: a phone, while the API
 * keeps phone uploading to the Studio app. That switch is in the database
 * (dashboard-settings.phone_web_upload, docs/OFFERS.md in the backend), so it
 * is turned back on with no deploy. A missing value counts as off.
 *
 * An upload already running is never stopped by this; only new ones are.
 */
export function usePhoneUploadBlocked(): boolean {
  const phone = useIsStudioPhone();
  const company = useCompany();
  return phone && company?.phone_web_upload !== true;
}
