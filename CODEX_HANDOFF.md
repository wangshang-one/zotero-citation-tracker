# Zotero Craft handoff

Updated 2027-01-01. Only the current item and its next step. What comes later, the
decisions of the user and the open acceptances are in [the roadmap](ROADMAP.md). Commit ids
from before 2026-12-24 belong to the history before the repository was started anew; it is
kept on the user's computer (`publication\` and `history-rewrite\` of the records).

## Current item

[`paper-data`](ROADMAP.md#paper-data) with [`ai-access`](ROADMAP.md#ai-access): the data of papers, their charts, and the
MCP service through which an AI reads papers and writes values. The baseline is [the design](doc/design/PAPER_DATA_DESIGN.md)
with `src/modules/paperData/contract.ts`; it names the five packages under "Order".

**Packages 1 (store, model, checks), 2 (the service) and 3 (the view "Data" with its settings and the guide) are done** (2026-12-31). The part starts and ends
with the plugin (`src/modules/paperData/paperPlugin.ts`), but `paperData.enabled` is off and nothing in the plugin switches it on, so the window shows the
data as "later" as before. The design of the view is `doc/design/PAPER_DATA_VIEW_DESIGN.md` with `viewContract.ts`; findings and their closure:
`paper-data\findings.md`; pictures of the window as it is, in both languages and tones: `package-3\pictures-real-2\`.

**Package 4, the chart and the computed values, is done** (2026-12-31): a standard figure of the data for papers and slides, exported as SVG, PNG or to the clipboard; whether
a value is checked stands in the table and in the card of a point alone (the user, 2026-12-31). The baseline is [the design of the chart](doc/design/PAPER_DATA_CHART_DESIGN.md)
with the last section of `viewContract.ts`; pictures of the real window: `package-4\pictures-real-b\`. An export never replaces a file: a taken name becomes "name (2)", and the footer says so.
**Seen only in an installed run, so still open:** the save dialog and the clipboard of Windows, and a folder without the right to write. They belong to package 5.

**Now package 5,** the trial in an isolated Zotero with the twenty papers that the user has named (2026-12-30; `paper-data\findings.md`), as the design says
under "Order". Ready since 2027-01-01: the isolated Zotero 11 (`%LOCALAPPDATA%\zotero-craft-trial\`, made by `package-5\setup.ps1` of the records; the part and its
service are on, synchronization, updates and the way to the network are off; `package-5\smoke.ps1` starts it once without a window). The steps:

1. Done (2026-12-31 to 2027-01-01): the user exported the twenty papers; `package-5\import.ps1` took them into the isolated Zotero, each with its PDF.
2. **The user puts them into a dataset there** (`start-trial.cmd`, dataset `Yb:YAG waveguides`): done on 2027-01-01.
3. Done on 2027-01-01, all twenty by both. Three papers first (a laser, one without a laser result, one between), by Claude Code and by Codex, each in a copy of the profile; the lead looks at what cannot be expressed. Then the rest.
   The user agreed on 2027-01-01 that both readers use the four tools of the service for this (`get_guide`, `list_papers`, `read_paper`, `submit_readings`), in the copies of the trial Zotero alone (`read.ps1 -UserAgreed`).
4. **Waits for the user:** they check all values once, in Claude's copy (`check-values.cmd` in the folder of the trial). The lead counts: errors by field and by source (text, table, figure), what the program and the second reading find, false alarms, points twice or left out.
   The thesis is not checked: the user wants theses and patents left out (next point).
5. What only an installed run shows: the save dialog, the clipboard of Windows, a folder without the right to write, numbers at the axis that nearly touch (R4b-26), the cost of the second MD5 (Q-S1).
6. Found by the trial: on a fresh computer with the data of papers switched on, their folder made the tracker store ask for a recovery at the start. Corrected on 2027-01-01 (Codex Sol; checked by Codex Astra).
7. **The window for choosing papers and the filter for kinds of papers** ([`paper-data`](ROADMAP.md), the user, 2027-01-01): in design; records `package-5\kinds\`. It is built with what the two readings showed
   (`package-5\readings\notes.md`: false doubts, launched and incident, the guide), before any more papers are read.

- Records: `paper-data\findings.md` (what is shown and what is not), `paper-data\mcp-trial\` (the trial and its scripts).
- Zotero 11 (0.28.0) runs on both computers since 2026-12-30, the item is closed. Its records: `%LOCALAPPDATA%\agent-records\zotero-craft\zotero-11\`
  (`findings.md`, `final-2\`, `published\`); the scripts for runs on Zotero 11, the crash comparisons and the trial of a delivery: `scripts\` there.
- Zotero 11.0 for tests, from zotero.org: `%LOCALAPPDATA%\agent-tools\zotero-11.0\Zotero_win-x64\zotero.exe` (`ZOTERO_PLUGIN_ZOTERO_BIN_PATH`), and in
  Ubuntu `~/tools/zotero-11.0`. The installed Zotero is 11.0 since 2026-12-30. `D:\zc-z11` is a clone for faults and trials.
- An unknown group name stops the whole `test:parallel` ("No such test file or group").

Families, 2027-01-01 11:55: Claude usable (session 4 %, week 29 %, Fable 22 %, reset 2027-01-05 17:00; paid usage off; read again before each call); Codex usable (7d 1 %, reset 2027-01-08 10:55).

- `runtimeSteadyMarks` "the old tree is back" failed once beside many other runs (2026-12-29) and passed alone (17 of 17).
- **Window size 100% and the new layout of the results** (the user, 2026-12-30) are published in 0.29.0 (2026-12-30, on the user's word) and tried with the published files (`release-0290\`). Records:
  `window-size\`, `result-card\` (pictures there). Tests of the window that look only at the
  moment of opening miss what Gecko does right after `load`; look again a while later.
- Before a push run on Linux here what CI runs, `npm test -- --exit-on-finish` (`linux-local\README.md`; it begins with `test:node`; since 2026-12-28
  without Chinese fonts, as the runner of GitHub has none), and `test:parallel` on Windows.
- **While package 5 waits for the user** the work goes on with the next items (the user, 2027-01-01: "现在同步推进zotero后面的工作"). `doi-corrected` and
  `sign-in-safety` are done (2027-01-01; records `doi-corrected\`, `sign-in-safety\`). **Now [`maintenance`](ROADMAP.md#maintenance):** the five update pull requests, one at a time with their
  checks; first the group of small updates (#1), which fails in `lint`.
- **The old server tables are gone** (2026-12-26, by the user). Their backup `public.dump` stays in
  `%LOCALAPPDATA%\zotero-citation-tracker\old-tables-backup-20261226-113847\`; no model reads it. The old
  decisions are in the table `zotero_craft_old_decisions`, which stays.
- What was checked while Codex had no quota is not checked again (the user, 2026-12-25:
  "不要复核之前的，往后推进").

**Settled on 2026-12-25:** "Tracker store opening failed" and "lock wait expired" under load.
The limit of 1.5 s also counted the time of a busy disk; it holds only for the check at the
start now, every other wait gets 15 s (`busy-computer\` of the records).

CI runs the tests of the store since 2026-12-25 too, in a job of its own, and `runtimeMonitoredSet`
counts the requests of the plugin only.

**Tests side by side** (`test-runner-room\` of the records). The runs start a Zotero only
while the computer has room, so that the tests of several repositories can go on at once.
Measured on 2026-12-25: 32 at a time 393 s, 16 at a time 423 s with other tests beside it;
the forced writes of the databases are the narrowest place (without them 324 s), the virus
scanner is not. Alone it runs at its limit; beside another suite take `--jobs 16`.

## State of the tree and of the delivery

- The repository starts with one commit of 2026-12-24.
- The repository is public; 0.21.0 (2026-12-24), 0.22.0 and 0.23.0 (both 2026-12-26), 0.24.0 and 0.25.0 (both 2026-12-27), 0.26.0 and 0.27.0 (both 2026-12-29) and 0.28.0 and 0.29.0 (both 2026-12-30) are published
  ([changelog](CHANGELOG.md)). Zotero's own update brings a published version to every computer.
- `D:\GitHub\zotero-citation-tracker-linuxfix` is an old clone and not needed any more. Its
  address was taken out, so that nothing can be pushed from it.

## Checks and tools

- How the store's tests are run, the server's tests and what must not be done to a running
  Zotero: [the development guide](doc/guides/DEVELOPMENT.md#tests-of-the-tracker-store-and-of-the-server).
- All Zotero tests side by side: `npm run test:parallel`
  ([guide](doc/guides/DEVELOPMENT.md#all-zotero-tests-side-by-side)). It replaces the
  scripts `final-parallel.sh` and `zotero-blocks.py` in the records; the other final
  checks are run beside it. The group `default-windows` (`mainWindowFocusRetention` alone)
  opens real windows and needs the foreground: with another program in front, the case on
  the notification says that it was not measured ("1 pending"). Before a delivery run the
  group once with no other program in front. `measure-scale.ps1` is still in
  `stage1-local-store\package3\rule6\`.
- PostgreSQL 17 on this computer, for `ZOTERO_CRAFT_PG_BIN`:
  `%LOCALAPPDATA%\agent-tools\postgresql-17.12\pgsql\bin` (the version of the project; 17.10 is
  beside it in `postgresql-17\`). PostgREST 16.8 for 2b:
  `%LOCALAPPDATA%\agent-tools\postgrest-16.8\bin\postgrest.exe`. It starts only with the
  `bin` folder of PostgreSQL on PATH, and not from Git Bash (`tools.md`).

## Records

`%LOCALAPPDATA%\agent-records\zotero-craft\`:

- `stage2-sync\`: `server.md` (section 1 holds the packages, section 9 what the client must
  know), `client.md`, and the confirmations, reviews, faults and reports beside them.
- `map-flow\`: designs, checks and pictures of the Map (closed item `map-controls`).
- `stage1-local-store\` (`package1` to `package3`): design, findings and measurements of the
  store. `linux-path\record.md`: opening on Linux.

## Waits for the user

Nothing holds up the present work. Each open point is described in its item of the
roadmap: the rest of the look of the Map (`map-acceptance`),
the look at the rest in Zotero (`desktop-acceptance`), and the papers for the trial (`paper-data`).
