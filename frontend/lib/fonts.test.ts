import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8");
const css = read("../app/fonts.css");
const used = new Set([...css.matchAll(/url\("\/fonts\/([^"]+)"\)/g)].map((m) => m[1]));

test("every font file named in fonts.css is in public/fonts, and none is left over", () => {
  const onDisk = readdirSync(fileURLToPath(new URL("../public/fonts", import.meta.url))).filter((f) => f.endsWith(".woff2"));
  assert.deepEqual([...used].sort(), onDisk.sort());
});

test("the fonts the layout preloads are ones fonts.css uses", () => {
  const preloaded = [...read("../app/layout.tsx").matchAll(/"\/fonts\/([^"]+)"/g)].map((m) => m[1]);
  assert.ok(preloaded.length > 0);
  for (const file of preloaded) assert.ok(used.has(file), `${file} is preloaded but not used`);
});
