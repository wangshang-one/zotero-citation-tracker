# Citation Tracker handoff

Updated 2026-12-26. Only the current item and its next step. What comes later, the
decisions of the user and the open acceptances are in [the roadmap](ROADMAP.md). Commit ids
from before 2026-12-24 belong to the history before the repository was started anew; it is
kept on the user's computer (`publication\` and `history-rewrite\` of the records).

## Current item

`after-0.22.0` ([roadmap](ROADMAP.md#after-0220)): what the user saw in the first hours with the
new version. Risk: normal (looks and texts). Records: `after-0220\` (design, briefs, pictures).

- **0.22.0 is published** (2026-12-26, tag `v0.22.0`) and accepted: a clean installation and
  Zotero's own update from 0.21.0 work (`stage2-sync\switch\report-acceptance.md`). The user's two
  computers have the same version from a package built by hand, are linked, and have the checks
  on automatic. The old tables in the project stay; the user has been told.
- **Built, checked and pushed** (2026-12-26): all points of the item. Codex Sol checked tests and
  code in two rounds; its findings are fixed, or closed in the commit body.
- **Next step:** the user looks at the pictures (`after-0220\pictures\` of the records); after
  their yes the version is prepared and published. A Map of 200 works drops more frames while it
  is moved, since the light goes on: the user is told and says whether that is right.
- **Beside it, stage 3** ([roadmap](ROADMAP.md#storage-sync)): the design is agreed with Codex Sol
  (`stage3\design.md` of the records, version 5). The tests of the two SQL files, the look at the
  old tables and their removal, are being written in a clone; the user runs both files. Nothing is
  removed before the look shows that everything is taken over.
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
- The repository is public; 0.21.0 (2026-12-24) and 0.22.0 (2026-12-26) are published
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

Families (2026-12-26 03:15): Claude usable (week 27 %, Fable 32 %, reset 2027-01-01 14:00);
Codex usable (Plus account; 5h 26 % at 02:30, reset 06:45; 7d 55 %, reset 2026-12-27 08:01; no credits).

## Waits for the user

Each point is described in its item of the roadmap: the rest of the look of the Map (`map-acceptance`),
the look at the rest in Zotero (`desktop-acceptance`), and the upgrade to Zotero 11
(`zotero-11`; stable since 2026-12-22, but the plugin refuses it until that item is done).
