import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { defineConfig } from "zotero-plugin-scaffold";
import pkg from "./package.json";

const relationshipTests =
  process.env.npm_lifecycle_event === "test:relationships";
// The files of the default suite or of the tracker store that shall run.
const selected = process.env.SELECTED_TESTS?.split(",");
const defines = {
  __env__: `"${process.env.NODE_ENV}"`,
};
// Scaffold already terminates its owned child. Its global fallback must never
// kill the user's other Zotero windows during a test run.
if (process.env.npm_lifecycle_event?.startsWith("test"))
  process.env.ZOTERO_PLUGIN_KILL_COMMAND = `"${process.execPath}" -e "process.exit(0)"`;

// The id of the computer lies outside the profile and the data folder. A Zotero that is
// started from here gets a home of its own on Windows: it would otherwise use, and at its
// start rename, the folder of the plugin that the user works with.
if (process.platform === "win32" && !process.argv.includes("build")) {
  const home = resolve(".scaffold/home");
  const local = join(home, "AppData", "Local");
  const roaming = join(home, "AppData", "Roaming");
  for (const folder of [local, roaming]) mkdirSync(folder, { recursive: true });
  Object.assign(process.env, {
    USERPROFILE: home,
    LOCALAPPDATA: local,
    APPDATA: roaming,
  });
}

const exportTime = new Date();
const exportTimestamp = [
  exportTime.getMonth() + 1,
  exportTime.getDate(),
  exportTime.getHours(),
  exportTime.getMinutes(),
]
  .map((part) => String(part).padStart(2, "0"))
  .join("");

/**
 * GitHub release notes use the hand-written summary and current Validation
 * paragraph in CHANGELOG.md, not commit subjects. Earlier scope-specific
 * evidence stays in the same dated section after an optional excerpt marker.
 *
 * A missing section fails the release. The release checklist requires the
 * notes before the tag, and failing here happens before anything is published,
 * so the tag can be moved. Publishing empty notes could not be undone.
 */
function changelogSection(version: string): string {
  const lines = readFileSync("CHANGELOG.md", "utf8")
    .split("\n")
    .map((entry) => entry.replace(/\r$/, ""));
  // The heading carries a date, and one version is a prefix of the next ones,
  // so the match is on a whole heading line rather than a substring.
  const start = lines.findIndex(
    (line) => line === `## ${version}` || line.startsWith(`## ${version} `),
  );
  if (start === -1) {
    throw new Error(
      `CHANGELOG.md has no "## ${version}" section. Write the release notes before tagging.`,
    );
  }
  const body = lines.slice(start + 1);
  const next = body.findIndex((line) => line.startsWith("## "));
  const section = next === -1 ? body : body.slice(0, next);
  const marker = section.findIndex(
    (line) => line.trim() === "<!-- github-release-notes-end -->",
  );
  const notes = (marker === -1 ? section : section.slice(0, marker))
    .join("\n")
    .trim();
  // GitHub rejects oversized release bodies. Fail locally before a tag is
  // pushed; do not silently truncate a maintainer's validation statement.
  if (notes.length > 100_000)
    throw new Error("GitHub release notes exceed 100,000 characters.");
  return notes;
}

/**
 * A test run gets a folder with one file per test that imports it; each stays a
 * bundle of its own. The default suite is the *.test.ts files directly in test/: the
 * scaffold would search its subfolders too, whose suites have commands of their own.
 * A file that fails to load has no tests, so nothing in
 * it can fail: each file enters its name once it has loaded, and one more test
 * asks for all of them. Only the test command writes the folder.
 */
function testEntries(source: string, only?: string[]): string[] {
  if (!process.argv.includes("test")) return [source];
  const folder = ".scaffold/test-entries";
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const names =
    only ??
    readdirSync(source).flatMap(
      (file) => file.match(/^(.+)\.test\.ts$/)?.[1] ?? [],
    );
  if (!names.length) throw new Error(`No test files in ${source}.`);
  for (const name of names)
    writeFileSync(
      `${folder}/${name}.test.ts`,
      `import "../../${source}/${name}.test";
(globalThis.loadedTestFiles ??= []).push("${name}");
`,
    );
  writeFileSync(
    `${folder}/all-files-loaded.test.ts`,
    `it("has loaded every test file", () => {
  const loaded = globalThis.loadedTestFiles ?? [];
  const missing = ${JSON.stringify(names)}.filter((name) => !loaded.includes(name));
  if (missing.length) throw new Error("Not loaded: " + missing.join(", "));
});
`,
  );
  // npm run test:parallel divides the cases and records their results.
  if (process.env.TEST_RECORD)
    writeFileSync(
      `${folder}/recorder.test.ts`,
      `import "../../scripts/test-parallel/recorder";\n`,
    );
  return [folder];
}

/**
 * test:sync lets several computers work in one Zotero. One load of the plugin's
 * code holds one runtime, so each computer gets a load of its own, as a bundle
 * that offers its functions to the cases (test/trackerSync/fixtures.ts).
 */
const COMPUTERS = 4;
function syncTestEntries(): string[] {
  const [folder] = testEntries("test/trackerSync", selected);
  if (!process.argv.includes("test")) return [folder];
  const store = "src/modules/trackerStore";
  for (let n = 1; n <= COMPUTERS; n++)
    writeFileSync(
      `${folder}/computer-${n}.test.ts`,
      `import { startTrackerRuntime, stopTrackerRuntime } from "../../${store}/runtime";
import * as checks from "../../test/trackerSync/checksLoad";
import { createStoreSync } from "../../${store}/sync";
(globalThis.syncTestLoads ??= []).push({
  startTrackerRuntime, stopTrackerRuntime, createStoreSync, checks,
});
`,
    );
  return [folder];
}

/**
 * Zotero can start a plugin twice that is installed while it starts, as the scaffold does with
 * the one that runs the tests: once by its listener, once by its look through the installed
 * ones (xpcom/plugins.js, `init`). The second start opened the page of the tests again, in the
 * same window, in the middle of a case.
 */
function startTestsOnce() {
  const file = ".scaffold/test/resource/bootstrap.js";
  const code = readFileSync(file, "utf8");
  const start = "  launchTests().catch(";
  if (code.split(start).length !== 2)
    throw new Error(`Not the expected start of the tests: ${file}`);
  writeFileSync(
    file,
    "var testsStarted = false;\n" +
      code.replace(
        start,
        `  if (testsStarted) return;\n  testsStarted = true;\n${start}`,
      ),
  );
}

export default defineConfig({
  source: ["src", "addon"],
  dist: ".scaffold/build",
  name: pkg.config.addonName,
  id: pkg.config.addonID,
  namespace: pkg.config.addonRef,
  xpiName:
    process.env.npm_lifecycle_event === "export:local"
      ? `zotero-craft_${exportTimestamp}`
      : "zotero-craft",
  // One manifest, because there is one line of versions. The split feeds kept
  // the beta line apart from the stable one, and the beta line ended at
  // 0.17.0-beta.14. Zotero's updater reads it on every computer with the plugin.
  updateURL:
    "https://github.com/{{owner}}/{{repo}}/releases/download/release/update.json",
  xpiDownloadLink:
    "https://github.com/{{owner}}/{{repo}}/releases/download/v{{version}}/{{xpiName}}.xpi",

  build: {
    assets: ["addon/**/*.*"],
    define: {
      ...pkg.config,
      author: pkg.author,
      description: pkg.description,
      homepage: pkg.homepage,
      buildVersion: pkg.version,
      buildTime: "{{buildTime}}",
    },
    prefs: {
      prefix: pkg.config.prefsPrefix,
    },
    hooks: {
      // The settings of the tracker store give the user the setup of the server.
      "build:copyAssets": () => {
        copyFileSync(
          "supabase/sync/zotero_craft_sync.sql",
          ".scaffold/build/addon/content/zotero_craft_sync.sql",
        );
      },
    },
    esbuildOptions: [
      {
        entryPoints: ["src/index.ts"],
        define: defines,
        bundle: true,
        minifySyntax: true,
        target: "firefox115",
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}.js`,
      },
    ],
  },

  // Its toolbox opens a visible window in every test run, also with MOZ_HEADLESS.
  server: { devtools: !process.env.npm_lifecycle_event?.startsWith("test") },

  test: {
    entries: relationshipTests
      ? ["artifacts/relationship-native"]
      : process.env.npm_lifecycle_event === "test:status-centering"
        ? ["artifacts/status-centering"]
        : process.env.npm_lifecycle_event === "test:selected"
          ? testEntries("test", selected)
          : process.env.npm_lifecycle_event === "test:tracker-store"
            ? testEntries("test/trackerStore", selected)
            : process.env.npm_lifecycle_event === "test:sync"
              ? syncTestEntries()
              : testEntries("test"),
    // Windows gives no animation frames to a window that another one covers. A
    // test must not depend on what else is open on the screen.
    prefs: { "widget.windows.window_occlusion_tracking.enabled": false },
    waitForPlugin: `() => Zotero.${pkg.config.addonInstance}.data.initialized`,
    hooks: { "test:bundleTests": startTestsOnce },
  },

  release: {
    changelog: (ctx) => changelogSection(ctx.version),
  },

  // If you need to see a more detailed log, uncomment the following line:
  // logLevel: "trace",
});
