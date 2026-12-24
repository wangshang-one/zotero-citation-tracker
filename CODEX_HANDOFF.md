# Citation Tracker handoff

Updated 2026-12-24. Only the current item and its next step. What comes later, the
decisions of the user and the open acceptances are in [the roadmap](ROADMAP.md). Commit ids
from before 2026-12-24 belong to the history before the repository was started anew; it is
kept on the user's computer (`publication\` and `history-rewrite\` of the records).

## Current item

`storage-sync` ([roadmap](ROADMAP.md#storage-sync)), **stage 2, package 2, the client**.
Risk: critical (the user's marks on all computers, and private data between accounts). Goal: the new local store and the new server tables hold the same
rows on every computer, a click arrives within seconds, and nothing is lost whatever is
cut off and when.

- **Done:** stage 1, the server (package 1, `e089769`), delivery 2a (`1ae5cc3`), and
  delivery 2b-1, the cycle of the client (the commit that last changed `sync.ts`).
- **Nothing of it reaches the user.** The store is on only in `npm run test:tracker-store`,
  `test:sync` and `npm run build:store`, and nothing has run on a hosted project.
- **Written, outside the tree: the tests of delivery 2b-2** (`tests-2b2\` and the two patches
  `tests-2b2-*.patch`, against the content of the commit of 2b-1). Reviewed twice in fresh
  Claude Opus contexts; the second review (`opus-review-tests-2b2-again.md`) has one blocking
  finding, G1: on "manual" a linked computer asks OpenAlex again for papers just checked.
  Section 17.12 of `client.md` answers it; its tests (`brief-tests-17-12.md`) were given to
  Claude Opus high on 2026-12-24.

**Next step:**

1. The third review of the tests (`opus-review-tests-17-12.md`) blocks on the same need, so
   the question "when is a paper asked for" was answered anew without the earlier design
   (`opus-problem-checks.md`). Compare it with 17.5 and 17.9 to 17.12 of `client.md`, write the
   corrected section, have the tests changed and reviewed, then the code of 2b-2.
2. In parallel `public-release` ([roadmap](ROADMAP.md#public-release)).
3. Codex Sol (no quota before 2026-12-29 12:48): the confirmation of the work of section 18
   and of sections 17.7 to 17.12 of `client.md`. A review of 2b-1 by another model than the
   author's, as needed: tests and work were last reviewed by fresh contexts of Claude Opus.
4. The failure of an opening shows in the tests only as "Tracker store opening failed"; the
   test should print its cause. Seen once under load (`trackerStoreRecovery`, "a write: a
   failure stops the store"); alone it passed three times.
   Realtime cannot run here. Its messages come through a seam that is marked so, and are seen
   for the first time in package 4. The rate of double OpenAlex requests is reported.

After 2b come packages 3 and 4, both in the roadmap. Package 4 needs the user, who has to
free a project place in Supabase; ask in time.

## State of the tree and of the delivery

- The repository starts with one commit of 2026-12-24.
- The last published version is 0.20.1 (2026-10-01). Everything after it is unreleased and
  stands under [Unreleased](CHANGELOG.md#unreleased). No release is prepared.
- `D:\GitHub\zotero-citation-tracker-linuxfix` is an old clone and not needed any more. Its
  address was taken out, so that nothing can be pushed from it.

## Checks and tools

- How the store's tests are run, the server's tests and what must not be done to a running
  Zotero: [the development guide](doc/guides/DEVELOPMENT.md#tests-of-the-tracker-store-and-of-the-server).
- All Zotero tests side by side: `npm run test:parallel`
  ([guide](doc/guides/DEVELOPMENT.md#all-zotero-tests-side-by-side)). It replaces the
  scripts `final-parallel.sh` and `zotero-blocks.py` in the records; the other final
  checks are run beside it. `measure-scale.ps1` is still in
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

Families (2026-12-24, 11:47): Claude usable (week 71 %, reset 2026-12-25 14:00), but Fable at
100 % until then; Codex not usable (7d 100 %, reset 2026-12-29 12:48; no credits).

## Waits for the user

Each point is described in its item of the roadmap: the look of the Map (`map-acceptance`),
the look at the rest in Zotero (`desktop-acceptance`), the update on a second computer
(`public-release`), the place in Supabase (`storage-sync`), and the upgrade to Zotero 11
(`zotero-11`).
