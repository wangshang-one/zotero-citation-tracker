// Checks what users install. Zotero's own update brings a published version to every
// computer with the plugin, without a question, so no XPI may leave a build that
// - lacks the tracker store,
// - lacks the setup of the server that its settings give to the user, or has another,
// - has a sign of others without its notice.
// With arguments it checks these XPI files, without any those that the build has just
// packed: a build empties its folder first, and the release publishes from there what
// its `npm run build` has packed.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import AdmZip from "adm-zip";

/** Names that the plugin's script has in the store. */
const store = [
  "state.sqlite",
  "previous.sqlite",
  "changes.log",
  "zotero-craft-changes",
  "zotero-craft-store",
  "zotero_craft_sync_",
  "store-sync-",
  "trackerSyncAccount",
  "trackerSyncDeclined",
];
/** The signs drawn for this plugin; every other one needs a line in the notices. */
const ownSigns = [
  "check-failed.svg",
  "checking-arrows.svg",
  "data-type.svg",
  "document-sign.svg",
  "folder-sign.svg",
  "item-type.svg",
  "map-free.svg",
  "map-rings.svg",
  "state-unreadable.svg",
  "unread-bell.svg",
];
const notices = "THIRD_PARTY_LICENSES.txt";
const main = "content/scripts/zoterocraft.js";
const setup = "content/zotero_craft_sync.sql";
const setupSource = join(
  import.meta.dirname,
  "../supabase/sync/zotero_craft_sync.sql",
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
    found.push(`${setup} differs from supabase/sync/zotero_craft_sync.sql`);
  const notice = xpi.readAsText(notices);
  for (const { entryName } of xpi.getEntries()) {
    const sign = /^content\/icons\/(.+\.svg)$/.exec(entryName)?.[1];
    if (sign && !ownSigns.includes(sign) && !notice.includes(`  ${sign} `))
      found.push(`${notices} does not name ${entryName}`);
  }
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
  `The tracker store, the setup of the server and the notices of the signs are in ${files.join(", ")}.\n`,
);
