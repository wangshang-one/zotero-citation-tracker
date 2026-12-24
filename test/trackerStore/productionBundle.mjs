import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import AdmZip from "adm-zip";

// Pass the actual XPI produced by the build, export or release command.
const [mode, artifact] = process.argv.slice(2);
assert.ok(mode === "production" || mode === "store");
assert.ok(artifact?.endsWith(".xpi"), "An explicit packaged XPI is required");

const checker = "scripts/check-production-bundle.mjs";
const source = readFileSync(checker, "utf8");
const list = source.match(/const forbidden\s*=\s*\[([\s\S]*?)\]/);
assert.ok(list, "checker must declare its forbidden literals");
const forbidden = [...list[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
const markers = forbidden.filter((marker) =>
  [
    "state.sqlite",
    "previous.sqlite",
    "changes.log",
    ".importing",
    "citation-tracker-changes",
  ].includes(marker),
);
assert.ok(markers.length > 0, "production check must forbid store code");
const main = "content/scripts/citationtracker.js";
const xpi = new AdmZip(artifact);
assert.ok(xpi.getEntry(main), "XPI must contain the distributed main script");
const scripts = xpi
  .getEntries()
  .filter((entry) => !entry.isDirectory && entry.entryName.endsWith(".js"));
const retained = forbidden.filter((marker) =>
  scripts.some((entry) => entry.getData().toString("utf8").includes(marker)),
);

const setup = "content/citation_tracker_sync.sql";
const sql = readFileSync("supabase/sync/citation_tracker_sync.sql");

function check(file, rejected, reasons = markers) {
  const result = spawnSync(process.execPath, [checker, file], {
    encoding: "utf8",
  });
  assert.equal(result.error, undefined);
  if (rejected) {
    assert.notEqual(result.status, 0, "checker accepted contaminated XPI");
    assert.ok(
      reasons.some((reason) => result.stderr.includes(reason)),
      "checker must identify the store code",
    );
  } else assert.equal(result.status, 0, result.stderr);
}

if (mode === "store") {
  assert.ok(
    markers.some((marker) => retained.includes(marker)),
    "switched-on XPI must contain store code",
  );
  assert.ok(
    xpi.getEntry(setup)?.getData().equals(sql),
    "switched-on XPI must contain the setup of the server as it is",
  );
  check(artifact, true);
} else {
  assert.deepEqual(retained, []);
  check(artifact, false);
  // Change only a disposable packaged copy; the clean intermediate JS is
  // deliberately untouched. A checker of the intermediate alone will pass.
  const root = mkdtempSync(path.join(tmpdir(), "tracker-xpi-check-"));
  try {
    const contaminated = path.join(root, "contaminated.xpi");
    const bytes = xpi.readAsText(main);
    xpi.updateFile(main, Buffer.from(bytes + "\n/* " + markers[0] + " */\n"));
    xpi.writeZip(contaminated);
    check(contaminated, true);
    const withSetup = new AdmZip(artifact);
    withSetup.addFile(setup, sql);
    withSetup.writeZip(contaminated);
    check(contaminated, true, [setup]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
