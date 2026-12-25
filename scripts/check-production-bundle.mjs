// Checks what users install. Zotero's own update brings a published version to every
// computer with the plugin, without a question, so no XPI may leave a build that
// - lacks the tracker store (src/utils/trackerStoreSwitch.ts),
// - lacks the setup of the server that its settings give to the user, or has another, or
// - holds test-only code of the old preferences.
// With arguments it checks these XPI files, without any those that the build has just
// packed: a build empties its folder first, and the release publishes from there what
// its `npm run build` has packed.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import AdmZip from "adm-zip";

const testOnly = [
  "legacyLocalStateFallbackAllowed",
  "Could not verify local preference",
  "Could not fully roll back Citation Tracker state",
  "Could not fully roll back Citation Tracker synchronized state",
];
/** Names that the plugin's script has only with the store switched on. */
const store = [
  "state.sqlite",
  "previous.sqlite",
  "changes.log",
  "citation-tracker-changes",
  ".importing",
  "citation_tracker_sync_",
  "store-sync-",
  "trackerSyncAccount",
  "trackerSyncDeclined",
];
const main = "content/scripts/citationtracker.js";
const setup = "content/citation_tracker_sync.sql";
const setupSource = join(
  import.meta.dirname,
  "../supabase/sync/citation_tracker_sync.sql",
);

function problems(file) {
  const xpi = new AdmZip(file);
  const found = [];
  const script = xpi.readAsText(main);
  for (const name of store)
    if (!script.includes(name))
      found.push(`${main} lacks the tracker store: ${name}`);
  const packed = xpi.readFile(setup);
  if (!packed) found.push(`${setup} is missing`);
  else if (!packed.equals(readFileSync(setupSource)))
    found.push(`${setup} differs from supabase/sync/citation_tracker_sync.sql`);
  for (const entry of xpi.getEntries())
    if (entry.entryName.endsWith(".js"))
      for (const text of testOnly)
        if (xpi.readAsText(entry).includes(text))
          found.push(`${entry.entryName} has test-only code: ${text}`);
  return found.map((problem) => `${file}: ${problem}`);
}

/** The XPI files in the folder of the build. */
function packedFiles() {
  const folder = ".scaffold/build";
  const files = readdirSync(folder).filter((name) => name.endsWith(".xpi"));
  if (!files.length) throw new Error(`No XPI in ${folder}`);
  return files.map((name) => join(folder, name));
}

const named = process.argv.slice(2);
const files = named.length ? named : packedFiles();
const found = files.flatMap(problems);
if (found.length)
  throw new Error(`Not a build for users:\n${found.join("\n")}`);

process.stdout.write(
  `The tracker store and the setup of the server are in ${files.join(", ")}.\n`,
);
