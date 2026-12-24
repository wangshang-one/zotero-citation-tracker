// Measures the synchronization on a real Supabase project, a new one that holds nothing
// else (doc/guides/DEVELOPMENT.md):
//   npm run -s measure:hosted -- sql   prints the SQL that the project needs first
//   npm run measure:hosted             opens a Zotero of its own, whose window asks for
//                                      the project, and measures for about two hours
//   npm run measure:hosted -- rehearsal   the same without a project, against the
//                                      test's own server (variables as test-sync.mjs)
// The report is one file outside the repository. Everything else goes with the run.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import console from "node:console";
import process from "node:process";
import { setupSql } from "./sync-server/probe-setup.mjs";
import { Services } from "./sync-server/services.mjs";
import { chosenGroups } from "./test-parallel/plan.mjs";
import { fail, runTests } from "./test-parallel/run.mjs";

const HOUR = 3_600_000;
const [mode = "hosted", ...more] = process.argv.slice(2);
if (more.length || !["hosted", "rehearsal", "sql"].includes(mode))
  fail("Use it without an argument, or with sql or rehearsal.");

/** Whether the report has all cases. */
function finished(report) {
  try {
    return JSON.parse(readFileSync(report, "utf8")).finished;
  } catch {
    return false;
  }
}

async function measure() {
  if (process.platform === "win32")
    process.env.ZOTERO_PLUGIN_ZOTERO_BIN_PATH ??=
      "C:\\Program Files\\Zotero\\zotero.exe";
  const folder = join(
    process.env.LOCALAPPDATA ?? join(homedir(), ".local", "share"),
    "zotero-citation-tracker",
  );
  mkdirSync(folder, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
  const report = join(folder, `${mode}-${stamp}.json`);
  const services =
    mode === "rehearsal" ? new Services({ probe: true }) : undefined;

  // At the start too, for a run that is killed. The end comes also after Ctrl+C.
  console.log(`The report will be: ${report}`);
  process.on("exit", () => {
    if (!existsSync(report))
      console.log("Nothing was measured, so there is no report.");
    else if (finished(report)) console.log(`Finished. The report: ${report}`);
    else console.log(`Not finished. The report so far: ${report}`);
  });
  console.log("A window of Zotero opens in about a minute.");
  await runTests({
    command: "measure:hosted",
    jobs: 1,
    secret: true,
    // The user may let the window wait, too.
    caseLimit: 12 * HOUR,
    services: {
      start: async (place) => ({
        ...(await services?.start(place)),
        PROBE_MODE: mode,
        PROBE_REPORT: report,
      }),
      stop: () => services?.stop(),
    },
    choose: (testFiles) =>
      chosenGroups(
        {
          default: [],
          store: [],
          sync: testFiles(join("test", "trackerSync")),
        },
        ["probe"],
      ).map((group) => ({ ...group, window: true })),
  });
}

if (mode === "sql") process.stdout.write(setupSql());
else await measure();
