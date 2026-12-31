# Zotero Craft handoff

Updated 2026-12-31. Only the current item and its next step. What comes later, the
decisions of the user and the open acceptances are in [the roadmap](ROADMAP.md). Commit ids
from before 2026-12-24 belong to the history before the repository was started anew; it is
kept on the user's computer (`publication\` and `history-rewrite\` of the records).

## Current item

[`paper-data`](ROADMAP.md#paper-data) with [`ai-access`](ROADMAP.md#ai-access): the data of papers, their charts, and the
MCP service through which an AI reads papers and writes values. The baseline is [the design](doc/design/PAPER_DATA_DESIGN.md)
with `src/modules/paperData/contract.ts`; it names the five packages under "Order".

**Packages 1 (store, model, checks) and 2 (the service, protections P2, P4 and P5) are done.** The part starts and ends with the plugin
(`src/modules/paperData/paperPlugin.ts`), but both settings (`paperData.enabled`, `paperData.service`) are off and nothing in the plugin
switches them on. Findings and confirmations: `paper-data\findings.md`, `package-1\` and `package-2\` of the records.

**Test 10 has passed** (2026-12-31): Codex and Claude Code read, submitted, corrected a fault and submitted again, each in an isolated Zotero with
invented papers. Records: `package-2\test10-codex\`, `package-2\test10-claude-2\` (`test10-claude\` ran in plan mode and submitted nothing, a mistake
of the start). What both found unclear in the guide or the answers is in `package-3\README.md`.
**Now: package 3,** the view "Data". The user has chosen the card over the table, in frosted glass like the card of a work in the Map. Its design is
`doc/design/PAPER_DATA_VIEW_DESIGN.md` with `viewContract.ts`. **Part a, the desk, is done** (`dataDesk.ts`, `deskCard.ts`, `deskProposal.ts`, `typedValue.ts`;
2026-12-31): 513 tests of the data of papers pass, 28 of 28 faults are found, Codex Sol and Astra have confirmed the work, and the re-review by Claude Fable
blocks nothing (`paper-data\findings.md`, "package 3").
**Next: part b** (normal risk): the window, the settings and the guide, with `zoteroDesk.ts` and its tests against the real Zotero. What it must bring, the files and the
commands: `package-3\corrections.md`, "For part b"; what the user has decided and what the package has to bring besides: the [roadmap](ROADMAP.md#paper-data).
First step: the skill `zotero-craft-ui` and [the main window](doc/design/MAIN_WINDOW_DESIGN.md), then a picture of the window for the user before it is built.
The user has named the papers for the trial of package 5 (2026-12-30, twenty titles on Yb:YAG waveguides; `paper-data\findings.md`).

- Records: `paper-data\findings.md` (what is shown and what is not), `paper-data\mcp-trial\` (the trial and its scripts).
- Zotero 11 (0.28.0) runs on both computers since 2026-12-30, the item is closed. Its records: `%LOCALAPPDATA%\agent-records\zotero-craft\zotero-11\`
  (`findings.md`, `final-2\`, `published\`); the scripts for runs on Zotero 11, the crash comparisons and the trial of a delivery: `scripts\` there.
- Zotero 11.0 for tests, from zotero.org: `%LOCALAPPDATA%\agent-tools\zotero-11.0\Zotero_win-x64\zotero.exe` (`ZOTERO_PLUGIN_ZOTERO_BIN_PATH`), and in
  Ubuntu `~/tools/zotero-11.0`. The installed Zotero is 11.0 since 2026-12-30. `D:\zc-z11` is a clone for faults and trials.
- An unknown group name stops the whole `test:parallel` ("No such test file or group").

Families, 2026-12-31 13:00: Claude usable (session 20 %, week 17 %, Fable 17 %, reset 2027-01-05 17:00; paid usage off; read again before each call); Codex usable (7d 11 %, reset 2027-01-06 11:45).

- `scheduleProduction` of `test:sync` failed once beside many other runs (2026-12-29, one of two due requests seen) and passed alone. `settle` in
  `test/testClock.ts` takes 20 ms without visible work for the end of the work. If it comes back, let the case wait for the work itself.
- `runtimeSteadyMarks` "the old tree is back" failed once beside many other runs (2026-12-29) and passed alone (17 of 17).
- **Window size 100% and the new layout of the results** (the user, 2026-12-30) are published in 0.29.0 (2026-12-30, on the user's word) and tried with the published files (`release-0290\`). Records:
  `window-size\`, `result-card\` (pictures there). Tests of the window that look only at the
  moment of opening miss what Gecko does right after `load`; look again a while later.
- Before a push run on Linux here what CI runs, `npm test -- --exit-on-finish` (`linux-local\README.md`; it begins with `test:node`; since 2026-12-28
  without Chinese fonts, as the runner of GitHub has none), and `test:parallel` on Windows.
- **After this** (the user, 2026-12-29): `doi-corrected`; then `sign-in-safety`.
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
