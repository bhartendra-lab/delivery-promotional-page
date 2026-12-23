import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { generatedSource } from "../scripts/gen-legal-content.mjs";

test("lib/legal-content.generated.ts matches content/legal/*.md (run node scripts/gen-legal-content.mjs)", () => {
  const onDisk = readFileSync(fileURLToPath(new URL("./legal-content.generated.ts", import.meta.url)), "utf8");
  assert.equal(onDisk, generatedSource());
});
