// The check of what users install (scripts/check-production-bundle.mjs), on the XPI that
// a build has just packed and on spoilt copies of it:
//   node test/trackerStore/productionBundle.mjs .scaffold/build/zotero-craft.xpi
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
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { after, test } from "node:test";
import AdmZip from "adm-zip";

const [artifact] = process.argv.slice(2);
assert.ok(artifact?.endsWith(".xpi"), "Name the XPI that the build packed");

const checker = resolve("scripts/check-production-bundle.mjs");
const main = "content/scripts/zoterocraft.js";
const otherScript = "content/scripts/unrelated.js";
const setup = "content/zotero_craft_sync.sql";
const script = new AdmZip(artifact).readAsText(main);
const sql = readFileSync("supabase/sync/zotero_craft_sync.sql");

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

// A syntactically valid script with the store entry removed.
function scriptWithoutStore() {
  return "void 0;";
}

test("the build passes as it is", () => {
  accepted(check([artifact]));
});

test("a build without the store is refused, also with the setup in it", () => {
  const without = scriptWithoutStore();
  refused(check([copyWith({ [main]: without })]), "state.sqlite");
  refused(
    check([copyWith({ [main]: without, [setup]: null })]),
    "state.sqlite",
  );
});

test("the store in another script does not count", () => {
  const files = { [main]: scriptWithoutStore(), [otherScript]: script };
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

test("without a name it checks what the build has packed", () => {
  const packed = join(root, "tree", ".scaffold", "build");
  mkdirSync(packed, { recursive: true });
  const tree = join(root, "tree");
  refused(check([], tree), "No XPI");
  copyFileSync(artifact, join(packed, "zotero-craft.xpi"));
  accepted(check([], tree));
  copyFileSync(copyWith({ [setup]: null }), join(packed, "other.xpi"));
  refused(check([], tree), setup);
});

test("the package and its update agree on Zotero 11 and the installed identity", () => {
  const manifest = JSON.parse(new AdmZip(artifact).readAsText("manifest.json"));
  const id = "zotero-craft@wangshang-one";
  const packed = manifest.applications.zotero;
  assert.equal(packed.id, id);
  assert.equal(
    packed.update_url,
    "https://github.com/wangshang-one/zotero-craft/releases/download/release/update.json",
  );
  const updates = JSON.parse(
    readFileSync(join(dirname(artifact), "update.json"), "utf8"),
  ).addons[id].updates;
  const update = updates.find((entry) => entry.version === manifest.version);
  assert.ok(update);
  assert.equal(
    update.update_link,
    packed.update_url.replace(
      "/release/update.json",
      "/v" + manifest.version + "/zotero-craft.xpi",
    ),
  );
  for (const limits of [packed, update.applications.zotero]) {
    assert.equal(limits.strict_min_version, "11.0");
    assert.equal(limits.strict_max_version, "11.*");
  }
});
