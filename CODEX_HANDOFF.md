# Citation Tracker handoff

Updated 2026-12-27. Only the current item and its next step. What comes later, the
decisions of the user and the open acceptances are in [the roadmap](ROADMAP.md). Commit ids
from before 2026-12-24 belong to the history before the repository was started anew; it is
kept on the user's computer (`publication\` and `history-rewrite\` of the records).

## Current item

[`shell`](ROADMAP.md#shell), the new main window. Risk normal. 0.24.0 is published and accepted (2026-12-27, [changelog](CHANGELOG.md)).

- **Design:** version 20 (`shell\design.md` of the records, confirmed by Codex Sol; the user's words in `user-decisions.md`, the
  accepted pictures `v21-*.png`). It is built in packages, A to E and the details F (`shell\packages.md`), each a working window with a commit
  of its own: a Claude Opus (high) writes tests and code, Codex Sol (high, fresh) checks both, and Codex Sol confirms the
  whole after E. **Nothing is published before the user has seen pictures of the real window and agreed.**
- **In,** all 2026-12-27: packages A to E (`4733c0e`, `4687c66`, `7778f73`, `cf52c4d`, `d52cf81`), each checked by Codex Sol;
  whole parallel suite on E 2913 passed, 3 pending. CI failed on Linux on C and D; E ends the work of a window at once and is
  meant to repair it: look at the run on `d52cf81`. `test:sync`, `test:server` and `test:old-tables` run on E
  (`shell\x\full-e-sync.log` of the records).
- **Now package F, the details** (the user, 2026-12-27): a fresh Claude examined 57 real pictures (`shell\details\report.md`);
  what is done with each point stands in `shell\details\triage.md`. The user wants Add to Library on the card of a work that is
  not in the library; Continue stands out after a failed read (left to the models). A Claude Opus (high) writes it in the
  working tree by `shell\brief-f.md`; report and pictures go to `shell\f\`. Then the check by Codex Sol, all suites, commit,
  push, and the pictures for the user.
- **Then** the repository gets its skill for the interface (`citation-tracker-ui`, an entry for each product that points to
  `doc/design/MAIN_WINDOW_DESIGN.md` and the named values), by section 4 of `skills/ui-design.md` in agent-config.
- **After it:** the snapshot path of v2 goes from the code (critical; first add to
  `check-production-bundle.mjs` that `local-state-worker.js` is in the XPI), `doi-corrected`, `zotero-11`.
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
- The repository is public; 0.21.0 (2026-12-24), 0.22.0 and 0.23.0 (both 2026-12-26) and 0.24.0 (2026-12-27) are published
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

Families (2026-12-27 07:20): Claude usable (week 68 %, Fable 75 %, reset 2027-01-01 14:00);
Codex usable (Pro account; 7d 70 %, reset 2027-01-02 07:50; no credits).

## Waits for the user

Nothing holds up the present work. Each open point is described in its item of the
roadmap: the rest of the look of the Map (`map-acceptance`),
the look at the rest in Zotero (`desktop-acceptance`), and the upgrade to Zotero 11
(`zotero-11`; stable since 2026-12-22, but the plugin refuses it until that item is done).
