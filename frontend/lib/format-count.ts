/**
 * A count as Indians write it: 20000 → "20,000", 150000 → "1,50,000".
 *
 * Its own file so pages with nothing to do with billing (the memory lane, and
 * the gallery app's synced copy of it) can use it without importing lib/plans,
 * which also holds prices. lib/plans keeps its own copy: it must stay identical
 * to the landing page's.
 */
export function formatCount(n: number): string {
  return new Intl.NumberFormat("en-IN").format(n);
}
