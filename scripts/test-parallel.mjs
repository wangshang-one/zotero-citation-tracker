// Runs the tests of npm test and npm run test:tracker-store in many Zoteros at a
// time, without windows where the tests allow it:
//   npm run test:parallel [-- [--jobs <n>] <test file, group or suite> ...]
// The suites are default (npm test) and store (test:tracker-store).
// ZOTERO_PLUGIN_ZOTERO_BIN_PATH names Zotero, as for the plain commands. The
// groups are in test-parallel/plan.mjs, and test-parallel/run.mjs runs them.
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chosenGroups } from "./test-parallel/plan.mjs";
import { jobsFrom, runTests } from "./test-parallel/run.mjs";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { jobs: { type: "string" } },
});

await runTests({
  command: "test:parallel",
  jobs: jobsFrom(values.jobs),
  choose: (testFiles) =>
    chosenGroups(
      {
        default: testFiles("test"),
        store: testFiles(join("test", "trackerStore")),
      },
      positionals,
    ),
});
