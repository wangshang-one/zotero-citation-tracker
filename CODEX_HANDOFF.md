# Citation Tracker handoff

Updated 2026-12-28. Only the current item and its next step. What comes later, the
decisions of the user and the open acceptances are in [the roadmap](ROADMAP.md). Commit ids
from before 2026-12-24 belong to the history before the repository was started anew; it is
kept on the user's computer (`publication\` and `history-rewrite\` of the records).

## Current item

[`window-details`](ROADMAP.md#window-details), normal risk, as the version 0.26.0. Packages A to C (marks and small faults; rows, actions,
Paper Info; one window and its size) are in `main` since 2026-12-28 (`design.md`, `design-2.md`, `interface-C.md`, `check-B*.md`, `check-C*.md`,
`check-linux*.md` of the records `window-details\`). Package D (which part of the list opens, lines of a result, menus, the signs of the column
Status) was written by Codex Sol and checked by Codex Astra (`check-D*.md`). The icons in the tree of the collections were discussed blind by Codex Sol
and Codex Astra and confirmed by both (`icon-system\integrated.md`, `design-1.md`, `answer-*.md`; the design is
[Icons in the collection tree](doc/design/PRODUCT_BEHAVIOR_DESIGN.md#icons-in-the-collection-tree)). The pictures are in `window-details\pictures\`
(`folders-real-3.png`, `main-real-3.png`); the user has them since 2026-12-28 and has not answered yet. **No version without the user's yes to them.**
The whole suite passed on Windows and Linux on 2026-12-28.
Next: that yes, then 0.26.0 by the [release checklist](doc/RELEASE_CHECKLIST.md).

- **Before it** the clean-up of [`storage-sync`](ROADMAP.md#storage-sync) ended (2026-12-28): the switch, the JSON state and its import are gone, by the
  [design](doc/design/ONE_STATE_DESIGN.md). Reviews and findings: `old-way-out\step3\review-record.md`, all closed.
- **CI** of e536656: the group `runtimeGenerationMatrix-3of4` hung once, because its test page was loaded twice; the second run passed. Look for who loads
  the page again if it comes back.
- Before a push run on Linux here what CI runs, `npm test -- --exit-on-finish` (`linux-local\README.md`; it begins with `test:node`; since 2026-12-28
  without Chinese fonts, as the runner of GitHub has none), and `test:parallel` on Windows.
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

Families (2026-12-28, after the change to another Claude account): Claude usable (week 58 %, Fable 85 %, reset 2027-01-02 09:00; paid usage off);
Codex usable (7d 1 %, reset 2027-01-04 09:29; no credits).

## Waits for the user

Nothing holds up the present work. Each open point is described in its item of the
roadmap: the rest of the look of the Map (`map-acceptance`),
the look at the rest in Zotero (`desktop-acceptance`), and the upgrade to Zotero 11
(`zotero-11`; stable since 2026-12-22, but the plugin refuses it until that item is done).
