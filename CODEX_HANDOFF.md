# Citation Tracker handoff

Updated 2026-12-25. Only the current item and its next step. What comes later, the
decisions of the user and the open acceptances are in [the roadmap](ROADMAP.md). Commit ids
from before 2026-12-24 belong to the history before the repository was started anew; it is
kept on the user's computer (`publication\` and `history-rewrite\` of the records).

## Current item

`storage-sync` ([roadmap](ROADMAP.md#storage-sync)), **stage 2, package 4, the hosted
measurements**. Risk: critical (the user's marks on all computers, and private data between
accounts). Goal: the new local store and the new server tables hold the same rows on every
computer, a click arrives within seconds, and nothing is lost whatever is
cut off and when.

- **Done:** stage 1, the server (package 1, `e089769`), and package 2, the client: delivery 2a
  (`1ae5cc3`), 2b-1, the cycle of the client, and 2b-2, when it runs (`efd7926`).
- **Nothing of it reaches the user.** The store is on only in `npm run test:tracker-store`,
  `test:sync` and `npm run build:store`, and nothing has run on a hosted project.
- **Package 3** is built (`6bc4f67`): the settings that link a computer, the question
  about an import that cannot be made, and the notice after the update. Its design is in
  [the plan](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md) ("The settings", "Migration without
  loss") and in `package3\design.md`, Part C; its findings in `package3\findings-3a.md`, all
  closed. One part reaches users with the next version: a refused sign-in now says to sign in
  again ([changelog](CHANGELOG.md)). Nobody has seen the page or the questions on a screen.
- **Delivery 3b,** two tools to run before a version is published, is not built: the last v2
  synchronizations and the first start of the new version show the same
  (`package3\design.md`, Part D;
  [the steps](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#the-steps-before-publishing)).

**Next step: package 4.**

1. The design is `package4\design.md` (risk normal; confirmed by a participant in a fresh
   context, Codex and Fable missing). Delivery 4a, two faults of the notices, is built
   (`97559b8`); no version with it is published before the hosted run has seen it. Delivery
   4b, the measurement, is built and was rehearsed here with 640,000 relationships
   (`package4\probe-640000-final-report.json`): `npm run measure:hosted`,
   [the steps](doc/guides/DEVELOPMENT.md#the-synchronization-on-a-real-supabase-project).
   **It waits for the user,** who makes the scratch project and types the four values; no
   model reads them. About two hours. The user sends the path of the report.
   Then judge it by the table of the design. One lost notice alone can also be a fetch that
   got no answer: look at that before the product is changed. Record the numbers in the plan
   (capacity, egress), and the answers of the sign-in service in its tests.
2. Codex Sol (no quota before 2026-12-29 12:48): the confirmation of the work of section 18,
   of sections 17.7 to 17.14 of `client.md` with their work, and of `package3\design.md` with
   the work of 3a. A
   review of 2b, 3a and the alert rule by another model than the author's, as needed: tests and
   work were reviewed by fresh contexts of Claude Opus, as the user allowed for the
   conversation of 2026-12-24.
3. `node test/trackerStore/runtimeArchitecture.mjs` fails since before 3a, because its list of
   exports is old, and no script calls it: bring it up to date or drop it.
4. The failure of an opening shows in the tests only as "Tracker store opening failed"; the
   test should print its cause. Seen twice under load (`trackerStoreRecovery`), and once
   "Tracker database lock wait expired" (`trackerStoreGate`, the wait is 1.5 s); alone both
   files pass. `runtimeMonitoredSet` (S2) counts every request of Zotero and failed once on
   Zotero's own download of the retraction list; it should count the plugin's only.
5. Realtime cannot run here. Its messages come through a seam that is marked so, and are seen
   for the first time in package 4. The rate of double OpenAlex requests is reported
   (`checksMany`: 7 of 500 papers on two computers that start at once).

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

Families (2026-12-25): Claude usable (week 82 %, reset 2026-12-25 14:00), but Fable at
100 % until then; Codex not usable (7d 100 %, reset 2026-12-29 12:48; no credits).

## Waits for the user

Each point is described in its item of the roadmap: the look of the Map (`map-acceptance`),
the look at the rest in Zotero (`desktop-acceptance`), the place in Supabase (`storage-sync`), and the upgrade to Zotero 11
(`zotero-11`).
