/**
 * Pure. The cover's focal point, stored on the booking as a CSS
 * object-position ("50% 35%"): the point of the IMAGE (x% across, y% down)
 * that stays in view however the cover is cropped. Every surface renders it
 * with the same rule — `background-size: cover; background-position: <it>`
 * on the web, `contentFit="cover"` + `{ left, top }` in the gallery app,
 * gravity in the share preview — so one value frames both the wide desktop
 * cover and the tall phone cover. The Studio app shares it through its core sync.
 */

/** Clamp a percentage to the valid [0, 100] range. */
export function clamp(v: number): number {
  return Math.max(0, Math.min(100, v));
}

/** Parse a CSS object-position into numeric [x, y] percentages. */
export function parsePosNums(p: string | null | undefined): [number, number] {
  const m = (p ?? "").match(/(-?[\d.]+)%\s+(-?[\d.]+)%/);
  return m ? [clamp(parseFloat(m[1])), clamp(parseFloat(m[2]))] : [50, 50];
}

/** The stored form of a focal point, one decimal place (the reposition drag writes this). */
export function formatPos(x: number, y: number): string {
  return `${clamp(x).toFixed(1)}% ${clamp(y).toFixed(1)}%`;
}

/** Any stored value (or none) as a valid stored form; unreadable means centre. */
export function normalizePos(p: string | null | undefined): string {
  return formatPos(...parsePosNums(p));
}

/**
 * The two shapes guests actually see, in CSS px. Desktop: the lounge cover is
 * the viewport under the 64px top bar (1440×900 laptop). Phone: the Home cover
 * under the 56px top bar (390×844). The preview frames use these ratios, so
 * what the studio frames is what each guest gets.
 */
export const COVER_FRAMES = {
  desktop: { w: 1440, h: 900 - 64 },
  mobile: { w: 390, h: 844 - 56 },
} as const;

/** Of the frame's covering scale, how many px the image overflows on each axis. */
export function coverOverflow(
  img: { w: number; h: number },
  frame: { w: number; h: number },
): { x: number; y: number } {
  if (!img.w || !img.h) return { x: 0, y: 0 };
  const s = Math.max(frame.w / img.w, frame.h / img.h);
  return { x: Math.max(0, img.w * s - frame.w), y: Math.max(0, img.h * s - frame.h) };
}

/**
 * A drag of (dx, dy) screen px inside a frame of that size: the photo follows
 * the pointer. An axis the image doesn't overflow in that frame is left alone
 * — the old banner drag changed it anyway, invisibly, which is what cropped
 * the phone cover somewhere the studio never saw.
 */
export function panPos(
  start: [number, number],
  dx: number,
  dy: number,
  img: { w: number; h: number },
  frame: { w: number; h: number },
): [number, number] {
  const o = coverOverflow(img, frame);
  const x = o.x > 0.5 ? clamp(start[0] - (dx / o.x) * 100) : start[0];
  const y = o.y > 0.5 ? clamp(start[1] - (dy / o.y) * 100) : start[1];
  return [x, y];
}
