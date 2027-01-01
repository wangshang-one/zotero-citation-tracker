import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// Run with node --test test/surfaceNames.test.mjs. The Zotero bundle contains
// only shipped assets, so a search there would miss source-only references.
test("the shipped UI and source have retired the glass and frost names", () => {
  const hits = [];
  for (const root of ["addon/content", "src"]) {
    for (const entry of readdirSync(root, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      const lines = readFileSync(path, "utf8").split(/\r?\n/);
      for (const [index, line] of lines.entries()) {
        const match = line.match(/--ct-(?:glass|frost)[\w-]*/);
        if (match) hits.push(`${path}:${index + 1} ${match[0]}`);
      }
    }
  }
  assert.deepEqual(hits, []);
});
