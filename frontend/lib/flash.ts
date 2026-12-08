/** How long a linked-to thing stays highlighted (the `.flash-highlight` class in globals.css). */
export const FLASH_MS = 2100;

/**
 * Scrolls an element into view and highlights it briefly: the row or heading a
 * link pointed at. The scroll is instant under prefers-reduced-motion.
 */
export function flashElement(el: HTMLElement | null): void {
  if (!el) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  el.classList.remove("flash-highlight");
  // Restart the animation if it was already running.
  void el.offsetWidth;
  el.classList.add("flash-highlight");
  window.setTimeout(() => el.classList.remove("flash-highlight"), FLASH_MS);
}
