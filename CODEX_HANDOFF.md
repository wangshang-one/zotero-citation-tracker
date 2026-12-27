# Citation Tracker handoff

Updated 2026-12-27. Only the current item and its next step. What comes later, the
decisions of the user and the open acceptances are in [the roadmap](ROADMAP.md). Commit ids
from before 2026-12-24 belong to the history before the repository was started anew; it is
kept on the user's computer (`publication\` and `history-rewrite\` of the records).

## Current item

[`storage-sync`](ROADMAP.md#storage-sync), stage 3: the code keeps one way to hold the state. [Design](doc/design/ONE_STATE_DESIGN.md),
2026-12-27, from a blind answer of Codex Sol (high) and the lead's (Claude Opus), confirmed by Codex Sol; an earlier one, which kept
the import of old data, was discussed with Codex Astra and reviewed by Claude Fable, and fell with the fact below (records
`old-way-out\`: `design-v2-with-import.md`, `design-v3.md`, `sol-v3-*.md`).

- **The fact it rests on** (the user, 2026-12-27): they alone use the plugin, on two computers, both on the newest version.
- **The order** (the user, 2026-12-27): the three steps in a row, then [`window-details`](ROADMAP.md#window-details), then a version.
- **Step 1 is done** (normal): the hosted v2 synchronization is gone. Codex Sol wrote it, Claude Opus checked it: ready, with small findings, all settled.
  Every removed test case has its reason or the case that covers it (`old-way-out\step1\cases.md`).
- **Step 2 is done** (normal): the default suite runs on the store, and no test beside those of the import makes its store through it. Claude Opus wrote
  it, Codex Sol checked it. `old-way-out\step2\register.md`: each case that went or changed, what still reaches the old modules and what stands in for it.
- **Step 3, next** (critical): the switch, the JSON state and the import go; the start by `old-way-out\step3\interface.md`. Its critical tests are written
  (Claude Opus) and reviewed (Codex Astra; `review-record.md`, all findings closed); they lie uncommitted in a clone, see State of the tree. In order:
  what users have and only import tests show moves to the store (register: "two lists …", the first check of a paper without a list, `oldStates`);
  Codex Sol writes the code (`brief-code.md`); fault check; one review of the work (Codex Astra, fresh); final runs; one commit with the tests.
- **CI** of e536656: the group `runtimeGenerationMatrix-3of4` hung once, because its test page was loaded twice; the second run passed. Look for who loads
  the page again if it comes back.
- Before a push run on Linux here what CI runs, `npm test -- --exit-on-finish` (`linux-local\README.md`; it begins with `test:node`), and
  `test:parallel` on Windows.
- **After these:** `doi-corrected`, `zotero-11`.
- **The old server tables are gone** (2026-12-26, by the user). Their backup `public.dump` stays in
  `%LOCALAPPDATA%\zotero-citation-tracker\old-tables-backup-20261226-113847\`; no model reads it. The old
  decisions are in the table `citation_tracker_old_decisions`, which stays.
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
- The repository is public; 0.21.0 (2026-12-24), 0.22.0 and 0.23.0 (both 2026-12-26), 0.24.0 and 0.25.0 (both 2026-12-27) are published
  ([changelog](CHANGELOG.md)). Zotero's own update brings a published version to every computer.
- The tests of step 3: `firstStart*` in `test\trackerStore\` and `scripts\test-startup-shutdown.mjs`, uncommitted in the clone `zct-step3` of the
  scratch folder of the session of 2026-12-27; a copy in `old-way-out\step3\tests\`.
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
- PostgreSQL 17 on this computer, for `CITATION_TRACKER_PG_BIN`:
  `%LOCALAPPDATA%\agent-tools\postgresql-17.12\pgsql\bin` (the version of the project; 17.10 is
  beside it in `postgresql-17\`). PostgREST 16.8 for 2b:
  `%LOCALAPPDATA%\agent-tools\postgrest-16.8\bin\postgrest.exe`. It starts only with the
  `bin` folder of PostgreSQL on PATH, and not from Git Bash (`tools.md`).

## Records

`%LOCALAPPDATA%\agent-records\zotero-citation-tracker\`:

- `stage2-sync\`: `server.md` (section 1 holds the packages, section 9 what the client must
  know), `client.md`, and the confirmations, reviews, faults and reports beside them.
- `map-flow\`: designs, checks and pictures of the Map (closed item `map-controls`).
- `stage1-local-store\` (`package1` to `package3`): design, findings and measurements of the
  store. `linux-path\record.md`: opening on Linux.

Families (2026-12-27 21:30): Claude usable (week 76 %, Fable 78 %, reset 2027-01-01 14:00; paid usage off);
Codex usable (Pro account; 7d 29 %, reset 2027-01-03 07:32; no credits).

## Waits for the user

Nothing holds up the present work. Each open point is described in its item of the
roadmap: the rest of the look of the Map (`map-acceptance`),
the look at the rest in Zotero (`desktop-acceptance`), and the upgrade to Zotero 11
(`zotero-11`; stable since 2026-12-22, but the plugin refuses it until that item is done).
