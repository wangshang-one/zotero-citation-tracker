import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import AdmZip from "adm-zip";

// Test-only legacy preference code, and the tracker store of stage 1, which
// only the test and store builds carry (src/utils/trackerStoreSwitch.ts). The
// store entries are names only the store's own code contains.
const forbidden = [
  "legacyLocalStateFallbackAllowed",
  "Could not verify local preference",
  "Could not fully roll back Citation Tracker state",
  "Could not fully roll back Citation Tracker synchronized state",
  "state.sqlite",
  "previous.sqlite",
  "changes.log",
  "citation-tracker-changes",
  ".importing",
  "citation_tracker_sync_",
  "store-sync-",
];
// prefs.js names them in every build; no other script of a build for users does.
const preferences = ["trackerSyncAccount", "trackerSyncDeclined"];

const build = ".scaffold/build";

/** The setup of the server is only in a build with the switch. */
const setups = [];

/** Every script of a packaged XPI: what the user installs. */
function packagedScripts(file) {
  setups.push(
    ...new AdmZip(file)
      .getEntries()
      .filter((entry) => entry.entryName.endsWith(".sql"))
      .map((entry) => `${file}!/${entry.entryName}`),
  );
  return new AdmZip(file)
    .getEntries()
    .filter((entry) => !entry.isDirectory && entry.entryName.endsWith(".js"))
    .map((entry) => ({
      name: `${file}!/${entry.entryName}`,
      text: entry.getData().toString("utf8"),
    }));
}

/**
 * With arguments: exactly the named XPI files. Without: the bundles of the
 * build that just ran and every XPI it packed (the build empties its folder
 * first, so these are the ones `build`, `export:local` and the release, which
 * publishes the artifact of `npm run build`, distribute).
 */
async function scripts() {
  const named = process.argv.slice(2);
  if (named.length) return named.flatMap(packagedScripts);
  const addon = path.join(build, "addon");
  setups.push(
    ...(await readdir(addon, { recursive: true }))
      .filter((name) => name.endsWith(".sql"))
      .map((name) => path.join(addon, name)),
  );
  const folder = path.join(addon, "content/scripts");
  const bundles = await Promise.all(
    (await readdir(folder))
      .filter((name) => name.endsWith(".js"))
      .map(async (name) => ({
        name: path.join(folder, name),
        text: await readFile(path.join(folder, name), "utf8"),
      })),
  );
  const packed = (await readdir(build))
    .filter((name) => name.endsWith(".xpi"))
    .flatMap((name) => packagedScripts(path.join(build, name)));
  return [...bundles, ...packed];
}

const retained = [];
for (const script of await scripts())
  for (const value of script.name.endsWith("prefs.js")
    ? forbidden
    : [...forbidden, ...preferences])
    if (script.text.includes(value)) retained.push(`${value} (${script.name})`);
retained.push(...setups);
if (retained.length) {
  throw new Error(
    `Production bundle retained test-only legacy preference code or tracker store code: ${retained.join(
      ", ",
    )}`,
  );
}

process.stdout.write(
  "Production bundle contains no legacy runtime fallback and no tracker store.\n",
);
