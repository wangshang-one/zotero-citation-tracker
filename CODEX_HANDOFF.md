# Citation Tracker handoff

Updated 2026-12-26. Only the current item and its next step. What comes later, the
decisions of the user and the open acceptances are in [the roadmap](ROADMAP.md). Commit ids
from before 2026-12-24 belong to the history before the repository was started anew; it is
kept on the user's computer (`publication\` and `history-rewrite\` of the records).

## Current item

`storage-sync`, stage 3 ([roadmap](ROADMAP.md#storage-sync)): the clean-up after the switch. Risk:
critical (loss of the only copy of a decision). Records: `stage3\` and `import-leave-out\`.

- **0.23.0 is published** (2026-12-26, tag `v0.23.0`, the user accepted the pictures): what stood out
  in the first hours with 0.22.0. The files that GitHub offers equal the local build; the
  clean installation and the update from 0.22.0 passed (`after-0220\release\acceptance-0230.md`).
- **The script that removes the old server tables** is done and tested
  ([design](doc/design/OLD_TABLES_REMOVAL_DESIGN.md)): read and unread are kept in one small table and
  not compared. Design and work are confirmed by Codex Sol and reviewed by Codex Astra; every
  finding is closed (`stage3\findings-removal.md`).
- **The trial on a copy of the real tables is good** (2026-12-26 11:41, the user ran
  `stage3\rehearsal\rehearse.ps1`, `report-real-20261226-113847.txt`): the copy equals the project, the
  removal goes through on it, no decision is missing or changed, and the backup brings the old
  tables back. The backup is `public.dump` in
  `%LOCALAPPDATA%\zotero-citation-tracker\old-tables-backup-20261226-113847\`; no model reads it.
- **The old tables are gone** (2026-12-26, the user ran the script in the project's SQL editor; the
  numbers are those of the trial). The old decisions are in `citation_tracker_old_decisions`, which
  stays. The user still looks whether a mark reaches the other computer.
- **Next step:** the import that leaves out what it cannot take over, in a second clone
  (uncommitted). Its code is written and confirmed; the review (`astra-review-work-16.md`) found that a
  paper with two works stops every start after a sign-in. Point 9 of the design settles it
  (`design-21.md`, confirmed by Codex Sol). Its tests are brought to version 21 after
  `astra-review-tests-20.md`; then the code by another model, the fault check, Sol's confirmation, a new
  review, the merge. Then the snapshot path of v2 goes from the code.
- **Committed here, not pushed:** `notice-click`, `card-actions`, `steady-marks` and `quiet-mark`,
  each checked by Codex Sol. They go out with the import after the full tests; before the
  publication the user looks at the pictures of the buttons and of the notice.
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
- The repository is public; 0.21.0 (2026-12-24), 0.22.0 and 0.23.0 (both 2026-12-26) are published
  ([changelog](CHANGELOG.md)). Zotero's own update brings a published version to every computer.
- `D:\GitHub\zotero-citation-tracker-linuxfix` is an old clone and not needed any more. Its
  address was taken out, so that nothing can be pushed from it.

## Checks and tools

- How the store's tests are run, the server's tests and what must not be done to a running
  Zotero: [the development guide](doc/guides/DEVELOPMENT.md#tests-of-the-tracker-store-and-of-the-server).
- All Zotero tests side by side: `npm run test:parallel`
  ([guide](doc/guides/DEVELOPMENT.md#all-zotero-tests-side-by-side)). It replaces the
  scripts `final-parallel.sh` and `zotero-blocks.py` in the records; the other final
  checks are run beside it. The group `default-windows` opens real windows and needs the
  foreground: with another program in front, the case on the notification says that it was
  not measured ("1 pending"). Before a delivery run the group once with no other program in
  front. `measure-scale.ps1` is still in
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

Families (2026-12-26 15:20): Claude usable (week 59 %, Fable 72 %, reset 2027-01-01 14:00);
Codex usable (Pro account since 2026-12-26; 7d 10 % at 14:37, reset 2027-01-02 07:50; no credits).

## Waits for the user

Each point is described in its item of the roadmap: the rest of the look of the Map (`map-acceptance`),
the look at the rest in Zotero (`desktop-acceptance`), and the upgrade to Zotero 11
(`zotero-11`; stable since 2026-12-22, but the plugin refuses it until that item is done).
