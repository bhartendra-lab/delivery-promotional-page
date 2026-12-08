"use client";

import { normalizeDeliveryPreferences } from "@/lib/delivery-preferences";
import { galleryGettingReady } from "@/lib/gallery-processing";
import { useEvent } from "./EventContext";

/**
 * The event's gallery status, and whether the Studio should be told it is
 * still getting ready: the AI is reading the photos AND face search is on
 * (without face search Guests see the gallery as it is, so there is nothing to
 * wait for). Read from the event context, which reads the status once on open
 * and once after each upload — never polled.
 */
export function useGalleryGettingReady() {
  const { meta, galleryStatus } = useEvent();
  const faceSearchOn = normalizeDeliveryPreferences(meta.deliveryPreferences).face_search_enabled;
  return { status: galleryStatus, gettingReady: galleryGettingReady(galleryStatus, faceSearchOn) };
}
