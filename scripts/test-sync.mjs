// Runs the tests of the synchronization client (test/trackerSync/) in Zotero
// against the product's server functions on a throwaway PostgreSQL 17 behind
// PostgREST:
//   npm run test:sync [-- [--jobs <n>] [--seed <number>] <test file or group> ...]
// CITATION_TRACKER_PG_BIN names the bin folder of PostgreSQL 17,
// CITATION_TRACKER_POSTGREST the executable of PostgREST and
// ZOTERO_PLUGIN_ZOTERO_BIN_PATH that of Zotero. `size` and `probe` run only by their
// names; SYNC_TEST_RELATIONSHIPS gives both another amount of rows.
// `--seed` repeats one run of the random changes in `converge`.
// Without names it first runs the tests of `npm run test:old-tables`, without Zotero.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { Services } from "./sync-server/services.mjs";
import { chosenGroups } from "./test-parallel/plan.mjs";
import { fail, jobsFrom, runTests } from "./test-parallel/run.mjs";

/** The measurements. A single one may take an hour. `probe` has the time limits of a
 * Supabase project, and `npm run measure:hosted` runs it on a real one. */
const BY_NAME = ["size", "probe"];

/** More need more memory than they save time. */
const MOST = 12;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { jobs: { type: "string" }, seed: { type: "string" } },
});
if (!existsSync(process.env.CITATION_TRACKER_PG_BIN ?? ""))
  fail("Set CITATION_TRACKER_PG_BIN to the bin folder of PostgreSQL 17.");
if (!existsSync(process.env.CITATION_TRACKER_POSTGREST ?? ""))
  fail("Set CITATION_TRACKER_POSTGREST to PostgREST's executable.");
if (values.seed) process.env.SYNC_TEST_SEED = values.seed;

const tables = positionals.length
  ? 0
  : spawnSync(
      process.execPath,
      [join(import.meta.dirname, "test-old-tables.mjs")],
      { stdio: "inherit", windowsHide: true },
    ).status;

await runTests({
  command: "test:sync",
  jobs: jobsFrom(values.jobs, MOST),
  services: new Services({ probe: positionals.includes("probe") }),
  ...(BY_NAME.some((name) => positionals.includes(name)) && {
    caseLimit: 61 * 60_000,
  }),
  choose: (testFiles) => {
    const all = testFiles(join("test", "trackerSync"));
    const sync = positionals.length
      ? all
      : all.filter((name) => !BY_NAME.includes(name));
    return chosenGroups({ default: [], store: [], sync }, positionals);
  },
});
// It sets the exit code to that of its own tests.
if (tables !== 0) process.exitCode = 1;
