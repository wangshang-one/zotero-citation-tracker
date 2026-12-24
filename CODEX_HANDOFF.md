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
- **Outside the tree: the design and the tests of delivery 2b-2** (`client.md`, `tests-2b2\` and
  the patches `tests-2b2-present-files.patch` and `tests-2b2-client.patch`, which apply to the
  present tree). Section 17.14 of `client.md` is final (one wait for the whole service when
  OpenAlex cannot be reached), confirmed by a Claude Opus in three rounds
  (`opus-confirm-17-14*.md`). The tests pass with a stub, and all 32 planted faults fail them.
  Their review (`opus-review-tests-17-14.md`, with a decision on each finding) had one blocking
  finding, a request that never ends after `Retry-After`; the commit before this handoff fixes it.

**Next step:**

1. A fresh context of the kind that wrote the tests adds the four cases that the review asks
   for: N1 (a 404 ends the wait, not the pause for a refused key), N2 (a restart keeps the
   marks, a stop ends them), N7 (a `Retry-After` longer than the wait: the later one holds),
   N9 (at most 3 requests in one attempt). Another context checks them.
2. Put the tests and both patches into the tree. Then the code, by a fresh Claude Opus (high)
   that wrote no test: the brief is ready (`brief-code-2b2.md`). Then the faults in a copy of
   the real code, the confirmation of the work (a new context with the earlier answers
   verbatim) and one independent review in parallel, the final checks, commit and push.
3. Beside the code the design of package 3's server part can begin (roadmap). It writes nothing
   in this tree. Only if both are to be written at once does it need a branch, in a second
   full clone: the claim refuses a linked worktree.
4. Codex Sol (no quota before 2026-12-29 12:48): the confirmation of the work of section 18
   and of sections 17.7 to 17.14 of `client.md`. A review of 2b-1 by another model than the
   author's, as needed: tests and work were last reviewed by fresh contexts of Claude Opus.
5. The failure of an opening shows in the tests only as "Tracker store opening failed"; the
   test should print its cause. Seen once under load (`trackerStoreRecovery`, "a write: a
   failure stops the store"); alone it passed three times.
   Realtime cannot run here. Its messages come through a seam that is marked so, and are seen
   for the first time in package 4. The rate of double OpenAlex requests is reported.

After 2b come packages 3 and 4, both in the roadmap. Package 4 needs the user, who has to
free a project place in Supabase; ask in time.

## State of the tree and of the delivery

- The repository starts with one commit of 2026-12-24.
- The repository is public, and 0.21.0 is published (2026-12-24); Zotero's own update brought it
  to a computer of the user ([changelog](CHANGELOG.md)). `public-release` is done.
- Three defects of 0.21.0 are fixed since and not published ([changelog](CHANGELOG.md),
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

Families (2026-12-24, 16:20): Claude usable (week 75 %, reset 2026-12-25 14:00), but Fable at
100 % until then; Codex not usable (7d 100 %, reset 2026-12-29 12:48; no credits).

## Waits for the user

Each point is described in its item of the roadmap: the look of the Map (`map-acceptance`),
the look at the rest in Zotero (`desktop-acceptance`), the place in Supabase (`storage-sync`), and the upgrade to Zotero 11
(`zotero-11`).
