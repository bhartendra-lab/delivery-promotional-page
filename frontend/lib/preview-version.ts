/**
 * A short code on shared gallery links that changes with the cover.
 *
 * WhatsApp remembers a link's preview by its address, so a link shared before
 * the cover was set (or changed) can keep showing the old picture. A different
 * address is fetched afresh. The gallery itself ignores the code, and links
 * without it keep working. The backend's copy is previewVersion in
 * services/sharePreview.service.js: keep the two in step.
 */
export function previewVersion(coverUrl?: string | null, position?: string | null): string {
  if (!coverUrl) return "";
  let hash = 0x811c9dc5;
  for (const ch of `${coverUrl}|${position || ""}`) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

export function withPreviewVersion(url: string, coverUrl?: string | null, position?: string | null): string {
  const version = previewVersion(coverUrl, position);
  if (!url || !version) return url;
  return `${url}${url.includes("?") ? "&" : "?"}v=${version}`;
}
