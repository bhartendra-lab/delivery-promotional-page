/**
 * The dashboard's appearance setting. Only Light works today; Dark and Match my
 * device are listed so the menu can show them, but they are not available.
 *
 * `applyTheme` is the one place the choice reaches the page: it sets a
 * `data-theme` attribute on <html>. When dark mode is built, the dark tokens
 * hook onto `[data-theme="dark"]` in globals.css and `system` resolves to one
 * of the two here. Nothing else reads or writes the attribute.
 */
export type ThemeChoice = "light" | "dark" | "system";

export const THEME_CHOICES: readonly { id: ThemeChoice; label: string; available: boolean }[] = [
  { id: "light", label: "Light", available: true },
  { id: "dark", label: "Dark", available: false },
  { id: "system", label: "Match my device", available: false },
];

/** The choice in effect: an unavailable one falls back to Light. */
export function effectiveTheme(choice: ThemeChoice): ThemeChoice {
  return THEME_CHOICES.find((t) => t.id === choice)?.available ? choice : "light";
}

export function applyTheme(choice: ThemeChoice, root: { dataset: DOMStringMap } = document.documentElement): ThemeChoice {
  const applied = effectiveTheme(choice);
  root.dataset.theme = applied;
  return applied;
}
