/**
 * Whether the dashboard offers uploading on phones.
 *
 * On everywhere (dev and production) since 2026-12-12: studios add photos
 * from their phones too. Phone browsers can't hand over a folder with its
 * subfolders intact, so on a phone the upload modal uses the plain
 * multi-photo picker. Kept as a constant so the phone-only paths stay easy
 * to find; NEXT_PUBLIC_ALLOW_MOBILE_UPLOAD is no longer read.
 */
export const MOBILE_UPLOAD_ENABLED = true;
