import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { formerNames } from "./check-former-names.mjs";

// Put together, because this file is looked at too.
const [ONE, TWO] = ["citation", "tracker"];

/** What the check finds in a repository with these files. */
function found(files) {
  const root = mkdtempSync(join(tmpdir(), "former-names-check-"));
  try {
    for (const folder of ["src", "addon", "supabase", "scripts"])
      mkdirSync(join(root, folder));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), text);
    }
    return formerNames(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("each spelling is found, in every folder that is looked at", () => {
  for (const name of [
    `${ONE}-${TWO}`,
    `${ONE}_${TWO}_sync_accounts`,
    `extensions.zotero.${ONE}${TWO}.x`,
    `Zotero C${ONE.slice(1)} T${TWO.slice(1)}`,
    `${ONE}T${TWO.slice(1)}StoreClaims`,
    `${ONE}_${TWO}`.toUpperCase(),
  ])
    assert.deepEqual(
      found({
        "src/modules/deep/a.ts": `one\ntwo "${name}"\n`,
        "addon/locale/en-US/a.ftl": name,
        "supabase/sync/a.sql": `\n\n-- ${name}`,
        "scripts/a.mjs": name,
      }),
      [
        "addon/locale/en-US/a.ftl: 1",
        "scripts/a.mjs: 1",
        "src/modules/deep/a.ts: 2",
        "supabase/sync/a.sql: 3",
      ],
      name,
    );
});

test("the name of a file or folder is found", () => {
  assert.deepEqual(
    found({
      [`addon/${ONE}-${TWO}/icon.png`]: "",
      [`src/${ONE}_${TWO}.ts`]: "",
    }),
    [`addon/${ONE}-${TWO}`, `src/${ONE}_${TWO}.ts`],
  );
});

test("other words, and the texts that speak of the past, are no finding", () => {
  assert.deepEqual(
    found({
      "src/a.ts": `${ONE}s; tracker of a ${ONE}; ${TWO}Store; zotero-craft`,
      "README.md": `${ONE}-${TWO}`,
      "CHANGELOG.md": `${ONE}-${TWO}`,
      "doc/a.md": `${ONE}-${TWO}`,
      "test/a.test.ts": `${ONE}-${TWO}`,
    }),
    [],
  );
});
