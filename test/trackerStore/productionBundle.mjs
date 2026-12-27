// The check of what users install (scripts/check-production-bundle.mjs), on the XPI that
// a build has just packed and on spoilt copies of it:
//   node test/trackerStore/productionBundle.mjs .scaffold/build/citation-tracker.xpi
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { after, test } from "node:test";
import AdmZip from "adm-zip";
import { build } from "esbuild";

const [artifact] = process.argv.slice(2);
assert.ok(artifact?.endsWith(".xpi"), "Name the XPI that the build packed");

const checker = resolve("scripts/check-production-bundle.mjs");
const main = "content/scripts/citationtracker.js";
const otherScript = "content/scripts/unrelated.js";
const setup = "content/citation_tracker_sync.sql";
const script = new AdmZip(artifact).readAsText(main);
const sql = readFileSync("supabase/sync/citation_tracker_sync.sql");

const root = mkdtempSync(join(tmpdir(), "tracker-xpi-check-"));
after(() => rmSync(root, { recursive: true, force: true }));

/** A copy of the XPI with these files changed; `null` takes one out. */
function copyWith(files) {
  const xpi = new AdmZip(artifact);
  for (const [name, content] of Object.entries(files)) {
    if (xpi.getEntry(name)) xpi.deleteFile(name);
    if (content !== null) xpi.addFile(name, Buffer.from(content));
  }
  const file = join(root, "copy.xpi");
  xpi.writeZip(file);
  return file;
}

const check = (args, cwd = process.cwd()) =>
  spawnSync(process.execPath, [checker, ...args], { encoding: "utf8", cwd });

function accepted(result) {
  assert.equal(result.status, 0, result.stderr);
}

function refused(result, reason) {
  assert.notEqual(result.status, 0, "The check let it pass");
  assert.ok(result.stderr.includes(reason), result.stderr);
}

/** The plugin's script as the tests of the old state get it. */
async function scriptWithoutStore() {
  const { outputFiles } = await build({
    entryPoints: ["src/index.ts"],
    define: { __env__: '"production"', __trackerStore__: "false" },
    bundle: true,
    minifySyntax: true,
    target: "firefox115",
    write: false,
  });
  return outputFiles[0].text;
}

test("the build passes as it is", () => {
  accepted(check([artifact]));
});

test("a build without the store is refused, also with the setup in it", async () => {
  const without = await scriptWithoutStore();
  refused(check([copyWith({ [main]: without })]), "state.sqlite");
  refused(
    check([copyWith({ [main]: without, [setup]: null })]),
    "state.sqlite",
  );
});

test("the store in another script does not count", async () => {
  const files = { [main]: await scriptWithoutStore(), [otherScript]: script };
  refused(check([copyWith(files)]), "state.sqlite");
});

test("a build without the setup of the server is refused", () => {
  refused(check([copyWith({ [setup]: null })]), setup);
});

test("a build with another setup of the server is refused", () => {
  const other = Buffer.from(sql);
  other[other.length - 2] ^= 1;
  refused(check([copyWith({ [setup]: other })]), setup);
  refused(check([copyWith({ [setup]: `${sql}\n` })]), setup);
});

test("a build with test-only code of the old preferences is refused", () => {
  const marker = "legacyLocalStateFallbackAllowed";
  for (const name of [main, otherScript])
    refused(
      check([copyWith({ [name]: `${script}\n/* ${marker} */\n` })]),
      marker,
    );
});

test("without a name it checks what the build has packed", () => {
  const packed = join(root, "tree", ".scaffold", "build");
  mkdirSync(packed, { recursive: true });
  const tree = join(root, "tree");
  refused(check([], tree), "No XPI");
  copyFileSync(artifact, join(packed, "citation-tracker.xpi"));
  accepted(check([], tree));
  copyFileSync(copyWith({ [setup]: null }), join(packed, "other.xpi"));
  refused(check([], tree), setup);
});
