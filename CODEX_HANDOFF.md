# Citation Tracker handoff

Updated 2026-12-25. Only the current item and its next step. What comes later, the
decisions of the user and the open acceptances are in [the roadmap](ROADMAP.md). Commit ids
from before 2026-12-24 belong to the history before the repository was started anew; it is
kept on the user's computer (`publication\` and `history-rewrite\` of the records).

## Current item

`map-controls` ([roadmap](ROADMAP.md#map-controls)): three controls of the Map as the user
decided on 2026-12-25. Risk: normal (display and preferences). The designs
`design7-one-menu.md`, `design8-lines-menu.md` and `design9-layout-menu.md` in `map-flow\` of
the records are confirmed by a participant in a fresh context (Claude Opus; Codex and Fable
missing). Nothing is built.

**Beside it:** the cause of "Tracker store opening failed" (point 4 below). It came twice in
the full run of 2026-12-25 under load, and both groups passed alone. The guess to test: the
wait for the lock, 1.5 s, also counts the time that a busy disk needs, so a slow start of
Zotero could stop the store of a user too. The output of the tests names the cause now
(`scripts/test-parallel/recorder.js`); six full runs since have not shown it again.

**Tests side by side** (`test-runner-room\` of the records). The runs start a Zotero only
while the computer has room, so that the tests of several repositories can go on at once.
Measured on 2026-12-25: 32 at a time 393 s, 16 at a time 423 s with other tests beside it;
the forced writes of the databases are the narrowest place (without them 324 s), the virus
scanner is not. Alone it runs at its limit; beside another suite take `--jobs 16`.

**Next step:** one writer builds `map-controls` with its tests after `map-flow\brief-map-controls.md`;
another context checks both; the lead looks at the pictures of the real window; then the
user looks (`map-acceptance`).

## After it: `storage-sync`

[Roadmap](ROADMAP.md#storage-sync). Risk: critical (the user's marks on all computers, and
private data between accounts). Stage 1 and packages 1 to 3 of stage 2 are built. **Nothing
of it reaches the user:** the store is on only in `npm run test:tracker-store`, `test:sync`
and `npm run build:store`. The hosted measurement of package 4 ran on 2026-12-25 and is
judged ([numbers](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#capacity-at-5000-papers)); its one
change, the comparison of the two sides (`package4\design-change-1.md`), is built. No second
hosted run; the scratch project is deleted. Delivery 4a (`97559b8`) may be published now.

1. Delivery 3b, two tools to run before a version is published, is not built: the last v2
   synchronizations and the first start of the new version show the same
   (`package3\design.md`, Part D;
   [the steps](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#the-steps-before-publishing)). Nobody
   has seen the settings page or the questions of package 3 on a screen.
2. CI runs `test:tracker-store`.
3. `node test/trackerStore/runtimeArchitecture.mjs` fails since before 3a, because its list of
   exports is old, and no script calls it: bring it up to date or drop it.
4. "Tracker store opening failed": see above. Seen twice under load
   (`trackerStoreRecovery`), and once
   "Tracker database lock wait expired" (`trackerStoreGate`, the wait is 1.5 s); alone both
   files pass. `runtimeMonitoredSet` (S2) counts every request of Zotero and failed once on
   Zotero's own download of the retraction list; it should count the plugin's only.
5. Codex Sol (no quota before 2026-12-29 12:48): the confirmation of the work of section 18,
   of sections 17.7 to 17.14 of `client.md` with their work, and of `package3\design.md` with
   the work of 3a. A review of 2b, 3a and the alert rule by another model than the author's,
   as needed: tests and work were reviewed by fresh contexts of Claude Opus, as the user
   allowed for the conversation of 2026-12-24.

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
  foreground: on 2026-12-24 its cases on focus failed, also without a change, while another
  program kept it. Run it with no other program in front. `measure-scale.ps1` is still in
  `stage1-local-store\package3\rule6\`.
- PostgreSQL 17 on this computer, for `CITATION_TRACKER_PG_BIN`:
  `%LOCALAPPDATA%\agent-tools\postgresql-17\pgsql\bin`. PostgREST 16.8 for 2b:
  `%LOCALAPPDATA%\agent-tools\postgrest-16.8\bin\postgrest.exe`. It starts only with the
  `bin` folder of PostgreSQL on PATH, and not from Git Bash (`tools.md`).

## Records

`%LOCALAPPDATA%\agent-records\zotero-citation-tracker\`:

- `stage2-sync\`: `server.md` (section 1 holds the packages, section 9 what the client must
  know), `client.md`, and the confirmations, reviews, faults and reports beside them.
- `stage1-local-store\` (`package1` to `package3`): design, findings and measurements of the
  store. `linux-path\record.md`: opening on Linux.

Families (2026-12-25 17:08): Claude usable (week 5 %, Fable 6 %, reset 2027-01-01 14:00);
Codex not usable (7d 100 %, reset 2026-12-29 12:48; no credits).

## Waits for the user

Each point is described in its item of the roadmap: the look of the Map (`map-acceptance`),
the look at the rest in Zotero (`desktop-acceptance`), and the upgrade to Zotero 11
(`zotero-11`; stable since 2026-12-22, but the plugin refuses it until that item is done).
