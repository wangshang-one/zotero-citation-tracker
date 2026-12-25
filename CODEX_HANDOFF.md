# Citation Tracker handoff

Updated 2026-12-25. Only the current item and its next step. What comes later, the
decisions of the user and the open acceptances are in [the roadmap](ROADMAP.md). Commit ids
from before 2026-12-24 belong to the history before the repository was started anew; it is
kept on the user's computer (`publication\` and `history-rewrite\` of the records).

## Current item

`storage-sync` ([roadmap](ROADMAP.md#storage-sync)): package 4 is done, the switch comes next. Risk: critical
(the user's marks on all computers, and private data between accounts). Stage 1 and packages
1 to 3 of stage 2 are built. **Nothing of it reaches the user:** the store is on only in
`npm run test:tracker-store`, `test:sync` and `npm run build:store`. The hosted measurement of
package 4 ran on 2026-12-25 and is judged
([numbers](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#capacity-at-5000-papers)); its one change,
the comparison of the two sides (`package4\design-change-1.md`), is built. No second hosted
run; the scratch project is deleted. Delivery 4a (`97559b8`) may be published now.

The look at the switch before it is made is **done** (`switch\` of the records, 2026-12-25; in
clones of this repository, on generated data and in an isolated Zotero):

1. Time and memory of the last v2 synchronization (`report-merge.md`): at the user's size it
   ends, also with 44 MiB in the account; a pass takes 20 to 90 s, two rounds are enough and a
   third uploads nothing. v2 stays as it is. Its merge has a fixed limit of 60 s (22 s needed at
   most) and its saved state one of 32 MiB (the user has about 7); beyond either the round
   fails with an unknown error and changes nothing.
2. An installed update from the old version to the new one, and pictures of the settings
   page, the questions and the messages: **done** (`report-update.md`). Ten cases, nothing
   lost; the old version has always ended before the new one reads. The texts and small faults of the page
   are repaired and checked (`report-texts.md`, `findings-texts.md`). For the user's
   steps: 0.21.0 loses a click made in the last moment (150 ms or less) before Zotero is quit, so wait a few
   seconds between the last click and quitting. Not seen again: one stall of a check in about 40 runs of 0.21.0.

**Next step: the user goes through
[the steps](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#the-steps-before-publishing)** with the
package in `switch\package-0.22.0\` (store build of `d479e02`, version raised in a clone only,
SHA-256 `99f4e078`…; the setup SQL and the steps in Chinese beside it) and says what each step
shows. A correction is built with the same number, which is not published. When all computers are
linked and one check pass has run: the build switch on for the release build, then 0.22.0 by the
[release checklist](doc/RELEASE_CHECKLIST.md). `default-windows` ran on 2026-12-25: 36 passed, the
case that needs the foreground not measured.
Delivery 3b (tools to run before a version is published) is not built, because the last v2
synchronizations and the first start of the new version show the same.
What was checked while Codex had no quota is not checked again (the user, 2026-12-25: "不要复核之前的，往后推进").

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
- The repository is public, and 0.21.0 is published (2026-12-24); Zotero's own update brought it
  to a computer of the user ([changelog](CHANGELOG.md)). `public-release` is done.
- Defects of 0.21.0 are fixed since and not published ([changelog](CHANGELOG.md),
  Unreleased). Until a next version **Check Now** gets the checks going again.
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
  `%LOCALAPPDATA%\agent-tools\postgresql-17\pgsql\bin`. PostgREST 16.8 for 2b:
  `%LOCALAPPDATA%\agent-tools\postgrest-16.8\bin\postgrest.exe`. It starts only with the
  `bin` folder of PostgreSQL on PATH, and not from Git Bash (`tools.md`).

## Records

`%LOCALAPPDATA%\agent-records\zotero-citation-tracker\`:

- `stage2-sync\`: `server.md` (section 1 holds the packages, section 9 what the client must
  know), `client.md`, and the confirmations, reviews, faults and reports beside them.
- `map-flow\`: designs, checks and pictures of the Map (closed item `map-controls`).
- `stage1-local-store\` (`package1` to `package3`): design, findings and measurements of the
  store. `linux-path\record.md`: opening on Linux.

Families (2026-12-25 20:46): Claude usable (week 14 %, Fable 16 %, reset 2027-01-01 14:00);
Codex usable (Plus account since that evening; 7d 36 %, reset 2026-12-27 08:01; no credits).

## Waits for the user

Each point is described in its item of the roadmap: the rest of the look of the Map (`map-acceptance`),
the look at the rest in Zotero (`desktop-acceptance`), and the upgrade to Zotero 11
(`zotero-11`; stable since 2026-12-22, but the plugin refuses it until that item is done).
