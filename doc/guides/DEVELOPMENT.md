# Development workflow

Start with [AGENTS](../../AGENTS.md), [the roadmap](../../ROADMAP.md) and
[the handoff](../../CODEX_HANDOFF.md); the [layout guide](REPOSITORY_LAYOUT.md) says
where files go. Use a Node/npm version compatible with
the package lock and installed scaffold; npm ci installs the locked dependencies.
A local Zotero executable is needed for native tests, not for documentation checks.

## First checkout

1. Run npm ci and npm run setup:hooks. Preserve existing custom hooks as the setup
   command requires; do not replace them blindly.
2. Copy .env.example to .env and configure the executable and a dedicated development
   profile/data directory. Review the example's path escaping instructions. Never
   point test/development work at the daily library; an empty data setting may use
   default data. Keep .env and profiles out of commits and command output.
3. Read the current design and applicable checklist through [the index](../README.md).
   Inspect git status before work; preserve unrelated pending changes.

## Commands and evidence boundaries

| Command                                              | Purpose                                                               |
| ---------------------------------------------------- | --------------------------------------------------------------------- |
| npm run check:docs                                   | Document/record-checker fixtures, recursive classification and links  |
| npm run lint:check                                   | Formatting, ESLint and documentation checks                           |
| npm run build                                        | Production bundle plus src AND test typechecks and bundle check       |
| npm test -- --exit-on-finish                         | Default native Zotero suite, on the old state; also used by CI        |
| npm run test:selected -- legacyConversion startup    | Single files of the default suite, by name, while working             |
| npm run test:parallel                                | npm test and test:tracker-store in many Zoteros at a time             |
| npm run test:tracker-store -- --exit-on-finish       | Lists, checks and Map on the tracker store, as users have them        |
| npm run test:relationships -- --exit-on-finish       | Opt-in relationship native suite                                      |
| npm run test:local-state-storage -- --exit-on-finish | Opt-in storage probe                                                  |
| npm run test:local-state-worker -- --exit-on-finish  | Opt-in worker build/native probe                                      |
| npm run test:status-centering -- --exit-on-finish    | Retained routing; historical numeric-ring suite intentionally skipped |
| npm run test:server                                  | Synchronization server on a throwaway PostgreSQL 17, without Zotero   |
| npm run test:old-tables                              | SQL that removes the old tables, on the same kind of cluster          |
| npm run test:sync                                    | Synchronization client in Zotero against the server on PostgreSQL 17  |
| npm run measure:hosted                               | Synchronization on a real Supabase scratch project, by the user       |
| node scripts/test-startup-shutdown.mjs               | Isolated production-hook lifecycle regression                         |
| node scripts/test-tracker-read-facade.mjs            | Read-facade probe; consult root README for companion option           |
| npm run export:local                                 | Final local installation export after validation                      |

Every build has the tracker store: `build`, `export:local`, `release`, `start` and any
later script. Only the tests of the old state run without it, and zotero-plugin.config.ts
names them (`test`, `test:selected` and four opt-in suites); that code goes with stage 3 of
[the plan](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#stage-3-cleanup). Because Zotero installs
a published version by itself, scripts/check-production-bundle.mjs refuses a packed XPI that
lacks the store or the setup SQL, has another SQL than
supabase/sync/citation_tracker_sync.sql, has a copied sign that the notices do not name, or holds test-only code. It runs in `build` and
`export:local`, and the release publishes what its own `npm run build` has packed; with a
file name it checks that XPI. After a change of it run
node test/trackerStore/productionBundle.mjs .scaffold/build/citation-tracker.xpi. For an old
build to compare with, check out the tag v0.21.0.

`npm start` keeps its state in the data directory of the development profile, in the folder
`citation-tracker`, and takes the old state over at its first start there.

Use npm.cmd on Windows if PowerShell execution policy blocks npm.ps1. Do not
rename test scripts without changing the scaffold's npm_lifecycle_event routing.
test:parallel and test:sync work on copies, so they can run beside a build and while files are
edited. Run all other native suites and builds one after the other: builds clear
.scaffold/build and can invalidate another probe's inputs.
Consult [artifacts](../../artifacts/README.md) for manual benchmark/production probes;
these are not default CI or platform visual acceptance.

### A test run and the user's own Zotero

The scaffold's default kill command, `taskkill /f /im zotero.exe`, would end the
user's own Zotero. zotero-plugin.config.ts replaces it with one that does nothing
for every script whose name begins with test; keep that. On Windows the scaffold
leaves its test Zotero running, which locks .scaffold/test/profile for the next run.
test:selected stops it; after npm test stop only the Zotero processes that were
started with that profile.

After an update of the same version in the user's Zotero, restart Zotero completely
before looking at it: an open window or cached styles can show the old state.

### All Zotero tests side by side

npm run test:parallel runs every case of npm test and test:tracker-store once, several
Zoteros at a time. Before each start it looks at the memory and the processors that the
whole computer has left, so other programs and other test runs count. On Windows the
memory is what can still be committed, often less than what the Task Manager calls free.
It never starts more than half as many as the logical processors; --jobs <n> sets another
limit. It needs ZOTERO_PLUGIN_ZOTERO_BIN_PATH like the plain commands. On 64 logical
processors it takes about 7 minutes. Each group has a copy of the working tree in the
system temp folder with its own profile and data. A new test file is included by itself.
The groups are in scripts/test-parallel/plan.mjs.

- **One suite:** npm run test:parallel -- store runs test/trackerStore/ only, default
  the files of npm test.
- **One file again:** npm run test:parallel -- typography runtimeUi. A part of a file
  has the name that the output gives it, such as runtimeUi-2of3. Run a file that
  failed again alone before looking for a cause, and record the first failure.
- **Windows:** only the group default-windows opens any, at the end, because its one
  file, mainWindowFocusRetention, looks at the focus. For pictures of a window, open it as
  an ordinary one, put it behind all others (SetWindowPos with HWND_BOTTOM), give the
  focus back and take it with PrintWindow. Windows moved off the screen put their menus
  onto it, and on a desktop of their own (CreateDesktop) their content stays blank.
- **Results:** .scaffold/logs/test-parallel-<time>/ has the log of each group, each
  result with its reason and stack (.jsonl) and all results in results.txt.

### Tests of the tracker store and of the server

The tests keep to the core (nothing lost, right results, no stall) and enumerate no
combinations. Run them with test:parallel, not the whole folder of test:tracker-store
in one Zotero. The scaffold's reporter loses most failure events, so take the reasons
from the output of test:parallel, not from a log. A test file that does not load fails
the run (testEntries in zotero-plugin.config.ts). trackerStoreGate.test.ts enumerates cases
for about 8 minutes and is needed only when the store changes. The test that loads the
import twice needs legacyConversion in the same run:
npm run test:selected -- legacyConversion legacyImport. CI runs the default suite with
npm test in the job test, and test/trackerStore/ with npm run test:parallel -- store in
the job store, which keeps the logs of a failed run as the artifact store-test-logs. The
release runs both before it builds and publishes.
CI does not run npm run test:server, test:old-tables and test:sync.

legacyUpgrade.test.ts takes over the files in test/fixtures/state-0.21.0/, which the
published 0.21.0 wrote; its README says how. They stand for every user who has not updated
yet, so they are never written anew or changed, whatever code of the old state goes. Git
and Prettier leave their bytes alone (.gitattributes, .prettierignore).

npm run test:server applies supabase/sync/citation_tracker_sync.sql to a new local
cluster in the system temp folder and removes it afterwards. Set
CITATION_TRACKER_PG_BIN to the bin folder of PostgreSQL 17 first; without it the
command fails. Part of a case's name after -- runs only the matching cases.
npm run measure:server reports times and sizes with 640,000 relationships on the
same kind of cluster and sets no limits. Neither reaches a hosted project.

npm run test:old-tables tries supabase/sync/old-tables-remove.sql on the same kind of
cluster, in databases with the tables of the old synchronization beside the new one, in
about 2 minutes. The old functions make the old rows, the import and the push of the
client the new ones. It needs only CITATION_TRACKER_PG_BIN and takes part of a case's
name after -- too; harness runs only the cases that hold without the file.

npm run test:sync runs test/trackerSync/ like test:parallel, in at most 12 Zoteros
without a window, against that SQL file behind PostgREST on 127.0.0.1, in about 3
minutes. It needs CITATION_TRACKER_PG_BIN, CITATION_TRACKER_POSTGREST (the PostgREST
program) and ZOTERO_PLUGIN_ZOTERO_BIN_PATH. No other run takes these files. After --:
names of files for some of them; --seed <number> converge for one sequence of random
changes, as a failure prints it; size for the measurement with 640,000 relationships,
which runs only by its name, takes about 40 minutes and writes size.txt beside its
log. Without a name of a file it runs test:old-tables first, and a failure there fails the
run. probe, too, runs only by its name: it is the measurement of the next section on a
server with the time limits of Supabase, with a made-up sign-in service and Realtime.
SYNC_TEST_RELATIONSHIPS=640000 gives it the size of the real run; its report is
probe-report.json beside its log.

### The synchronization on a real Supabase project

Only a real project can show its time limit, its notices, its rights and its sign-in.
npm run measure:hosted measures them with the product's own code in a Zotero of its own;
it never opens the user's profile. It runs by hand, against a new, empty project that is
deleted afterwards, because it fills the database (about 0.25 GB) and signs its user out
everywhere. Never use the project with which somebody synchronizes.

1. Make a new project at supabase.com. The free plan has two active ones; only where no
   place is left, pause another one first. Under Authentication > Users add a user with an
   invented address and a password of its own, and with Auto Confirm User on.
2. node scripts/measure-hosted.mjs sql | Set-Clipboard copies the SQL (without the pipe
   it prints it). Paste it into the SQL Editor and run it. It is the product's file, a
   check of the rights and two functions that only the measurement calls. It ends with
   "Everything is set up", or says what is missing. It changes nothing in a project that
   has the tables of format v2.
3. npm run measure:hosted opens Zotero's main window and one that asks. Fill in the
   project's address and publishable key, both in its API settings, and the user. A
   project without citation_tracker_probe is refused before anything is written. Leave both windows
   open and not minimised, and the computer awake, for about two hours; the terminal and
   the window show how far it is.
4. At the end the terminal names the report (npm may print a notice after it). Delete the
   project. Ctrl+C stops the run early; the report then has what was measured so far.

The report has names of cases, numbers and codes of errors, and never the address, the
key, the e-mail or the password (test/trackerSync/probeReport.ts). `ok` is as expected,
`change` a result that changes the product, `not measured` a question that got no answer,
for one because the server was away. `rejections` also counts breaks of the connection,
as after the cut; only `refusal` shows that the server refused. Zotero's profile, its
records and its output go at the end of the run, or at the start of the next one if this
one was killed. A second run on the same project goes on with the rows that are there; its
report says `used`, and on a full project it has no times of the filling.
npm run measure:hosted -- rehearsal goes the same way without a project; it needs the
variables of test:sync.

Build/export includes npm run typecheck for both src and test. A bare tsc does
not replace it. TypeScript build metadata lives under .scaffold/cache/typescript/.
Store new diagnostic logs under .scaffold/logs and temporary probes under
.scaffold/scratch. Preserve referenced evidence before removing any local output.

npm test automatically runs npm run test:node first through pretest. This covers
isolated production startup/shutdown wiring and citation status decision branches;
the same pretest runs in the existing CI/release npm test steps. Optional native
suite commands retain their existing routing. The manual storage-growth benchmark
is documented in the artifact index and imposes no default CI timing threshold.

## Delivery and records

Local exports use zotero-citation-tracker_MMDDHHmm.xpi in .scaffold/build; normal build
assets remain citation-tracker.xpi. Export after the last build/native test. Save
rollback evidence under .scaffold/baselines, never another export directory.
Put the checks with their counts into the commit message, one short entry for what
users notice into CHANGELOG, and what stays untested into the roadmap item that will
test it. Update the handoff when the next action changes. Update one dependency at a
time, with its checks. Follow [recording rules](../CHANGE_RECORDING_WORKFLOW.md)
and [release rules](../RELEASE_CHECKLIST.md), including strict task-range checks.
Local export does not authorize version bumps, publishing or Git pushes.
