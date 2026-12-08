import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/* The dashboard's text tiers must stay readable: body text at WCAG AA (4.5:1)
 * on both surfaces it sits on (white cards, the #FAFAF8 page canvas). The token
 * values are read from globals.css, so changing one cannot slip under the bar. */
const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
const token = (name: string) => {
  const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css);
  assert.ok(m, `--${name} not found`);
  return m[1];
};
const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** The declarations inside one `.class { ... }` block. */
const block = (selector: string) => {
  const m = new RegExp(`${selector.replace(".", "\\.")}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(m, `${selector} not found`);
  return m[1];
};

const WHITE = "#FFFFFF";

test("body text clears AA on white and on the page canvas", () => {
  const body = token("color-brand-body");
  assert.ok(ratio(body, WHITE) >= 4.5, `body on white ${ratio(body, WHITE).toFixed(2)}`);
  assert.ok(ratio(body, token("color-brand-bg")) >= 4.5, `body on canvas ${ratio(body, token("color-brand-bg")).toFixed(2)}`);
});

test("secondary text (body-strong) is 10:1 on white and clears AAA on the canvas", () => {
  const strong = token("color-brand-body-strong");
  assert.equal(strong, "#4A4038");
  assert.ok(ratio(strong, WHITE) >= 10, `body-strong on white ${ratio(strong, WHITE).toFixed(2)}`);
  assert.ok(ratio(strong, token("color-brand-bg")) >= 7, `body-strong on canvas ${ratio(strong, token("color-brand-bg")).toFixed(2)}`);
});

test("muted (timestamps, placeholders, completed items) still clears AA on white and on the page canvas", () => {
  const muted = token("color-brand-muted");
  assert.ok(ratio(muted, WHITE) >= 4.5, `muted on white ${ratio(muted, WHITE).toFixed(2)}`);
  assert.ok(ratio(muted, token("color-brand-bg")) >= 4.5, `muted on canvas ${ratio(muted, token("color-brand-bg")).toFixed(2)}`);
});

test("a real hierarchy: ink is darker than body-strong, body-strong than body, body than muted", () => {
  assert.ok(lum(token("color-brand-ink")) < lum(token("color-brand-body-strong")));
  assert.ok(lum(token("color-brand-body-strong")) < lum(token("color-brand-body")));
  assert.ok(lum(token("color-brand-body")) < lum(token("color-brand-muted")));
});

test("the existing token values were not changed", () => {
  assert.equal(token("color-brand-terracotta"), "#C25A3A");
  assert.equal(token("color-brand-ink"), "#2A2218");
  assert.equal(token("color-brand-muted"), "#7A6F63");
  assert.equal(token("color-brand-body"), "#5C5248");
});

test("the tier classes have the sizes and weights the spec gives", () => {
  const title = block(".type-title");
  assert.match(title, /font-size:\s*16px/);
  assert.match(title, /font-weight:\s*700/);
  assert.match(title, /var\(--color-brand-ink\)/);

  const body = block(".type-body");
  assert.match(body, /font-size:\s*14px/);
  assert.match(body, /font-weight:\s*500/);
  assert.match(body, /var\(--color-brand-body-strong\)/);

  const meta = block(".type-meta");
  assert.match(meta, /font-size:\s*13px/);
  assert.match(meta, /font-weight:\s*500/);
  assert.match(meta, /var\(--color-brand-body-strong\)/);

  const label = block(".type-label");
  assert.match(label, /font-size:\s*12px/);
  assert.match(label, /font-weight:\s*700/);
  assert.match(label, /letter-spacing:\s*0\.1em/);
  assert.match(label, /uppercase/);
  assert.match(label, /var\(--color-brand-body\)/);

  const statLabel = block(".type-stat-label");
  assert.match(statLabel, /font-size:\s*14px/);
  assert.match(statLabel, /font-weight:\s*600/);
  assert.doesNotMatch(statLabel, /uppercase/); // sentence case

  const stat = block(".type-stat");
  assert.match(stat, /font-size:\s*34px/);
  assert.match(stat, /font-weight:\s*700/);
  assert.match(stat, /letter-spacing:\s*-0\.02em/);
  assert.match(stat, /tabular-nums/);

  const page = block(".type-page-title");
  assert.match(page, /font-size:\s*28px/);
  assert.match(page, /font-weight:\s*700/);
  assert.match(page, /letter-spacing:\s*-0\.015em/);
});

test("muted survives only in .type-muted among the tier classes", () => {
  assert.match(block(".type-muted"), /var\(--color-brand-muted\)/);
  for (const sel of [".type-title", ".type-body", ".type-meta", ".type-label", ".type-stat-label", ".type-stat", ".type-page-title"]) {
    assert.doesNotMatch(block(sel), /--color-brand-muted/, sel);
  }
});

test("font smoothing is left to the browser: no antialiased on <html>, none in the CSS", () => {
  assert.doesNotMatch(layout, /antialiased/);
  assert.doesNotMatch(css, /font-smoothing/);
});

test("500 is the base weight inside the dashboard, and nowhere else", () => {
  assert.match(css, /\.dash-root,\s*body:has\(\.dash-root\)\s*\{[^}]*font-weight:\s*500/);
  assert.doesNotMatch(css, /\nbody\s*\{[^}]*font-weight/); // the plain body rule (guest gallery) keeps 400
});

test("chip text (Client badge, On chip) clears AA on its tint", () => {
  assert.ok(ratio(token("color-brand-terracotta-deep"), token("color-brand-terracotta-soft")) >= 4.5, "terracotta-deep on terracotta-soft");
});
