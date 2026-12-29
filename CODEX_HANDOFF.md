# Zotero Craft handoff

Updated 2026-12-29. Only the current item and its next step. What comes later, the
decisions of the user and the open acceptances are in [the roadmap](ROADMAP.md). Commit ids
from before 2026-12-24 belong to the history before the repository was started anew; it is
kept on the user's computer (`publication\` and `history-rewrite\` of the records).

## Current item

[`zotero-11`](ROADMAP.md#zotero-11): 0.28.0, only for Zotero 11 (the user, 2026-12-29). Nothing is changed in the code yet. Records in
`%LOCALAPPDATA%\agent-records\zotero-craft\`:

- `zotero-11\first-look.md` (what the official notes change), `zotero-11\first-run-parallel.txt` (the tests of 0.27.0 on Zotero 11.0, in the clone `D:\zc-z11`
  with only the highest version in the manifest raised).
- Zotero 11.0 for tests, from zotero.org: `%LOCALAPPDATA%\agent-tools\zotero-11.0\Zotero_win-x64\zotero.exe` (`ZOTERO_PLUGIN_ZOTERO_BIN_PATH`). The
  installed Zotero stays 10.0.11 until the user upgrades; both computers stay on Zotero 10 until they get the steps.
- **Goes into the same version:** R1 of `release-0270\findings.md`. After an update in a running Zotero the window had the new program with the old
  stylesheets, and only the second restart changed that (the user's computer, 2026-12-29). `release-0270\acceptance-0270.md`: reproduced, and what heals it.

**0.27.0 is published** (2026-12-29) and in use on the user's computer: signs shown, synchronized. The item of the reminders and signs has left the roadmap with it.

**Under way** (2026-12-29 23:50): the blind first round with Codex Astra and Codex Sol (`zotero-11\brief-first.md`, `lead-first-answer.md`); then the
integrated design, its confirmation, the critical tests before the code. Its core: the saved sign-in and key (`openAlexCredentialStore.ts`,
`supabaseCredentialStore.ts`), because a key that cannot be read or is overwritten is lost to the user. The first run on Zotero 11.0: 2513 passed, 293 failed;
nearly all are stand-ins of the tests that Zotero 11 no longer bears (causes in the brief).

Families, 2026-12-29 23:16: Claude usable (session 6 %, week 89 %, reset 2027-01-02 09:00; Fable not, 96 %, same reset); Codex usable (7d 22 %, reset 2027-01-05 08:32).

- **CI** of e536656 and 38b8561: a group failed because its test page was opened twice in one Zotero. Cause: Zotero can start a plugin twice that is
  installed while it starts, and the scaffold installs the plugin of the tests that way. `startTestsOnce` in `zotero-plugin.config.ts` lets it start
  the tests once.
- `scheduleProduction` of `test:sync` failed once beside many other runs (2026-12-29, one of two due requests seen) and passed alone. `settle` in
  `test/testClock.ts` takes 20 ms without visible work for the end of the work. If it comes back, let the case wait for the work itself.
- `runtimeSteadyMarks` "the old tree is back" failed once beside many other runs (2026-12-29) and passed alone (17 of 17).
- Before a push run on Linux here what CI runs, `npm test -- --exit-on-finish` (`linux-local\README.md`; it begins with `test:node`; since 2026-12-28
  without Chinese fonts, as the runner of GitHub has none), and `test:parallel` on Windows.
- **After these** (the user, 2026-12-29): `zotero-11` (from then on Zotero 11 only), `paper-data` with `ai-access`, `doi-corrected`.
- **The old server tables are gone** (2026-12-26, by the user). Their backup `public.dump` stays in
  `%LOCALAPPDATA%\zotero-citation-tracker\old-tables-backup-20261226-113847\`; no model reads it. The old
  decisions are in the table `zotero_craft_old_decisions`, which stays.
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
- The repository is public; 0.21.0 (2026-12-24), 0.22.0 and 0.23.0 (both 2026-12-26), 0.24.0 and 0.25.0 (both 2026-12-27), 0.26.0 and 0.27.0 (both 2026-12-29) are published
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
- PostgreSQL 17 on this computer, for `ZOTERO_CRAFT_PG_BIN`:
  `%LOCALAPPDATA%\agent-tools\postgresql-17.12\pgsql\bin` (the version of the project; 17.10 is
  beside it in `postgresql-17\`). PostgREST 16.8 for 2b:
  `%LOCALAPPDATA%\agent-tools\postgrest-16.8\bin\postgrest.exe`. It starts only with the
  `bin` folder of PostgreSQL on PATH, and not from Git Bash (`tools.md`).

## Records

`%LOCALAPPDATA%\agent-records\zotero-craft\`:

- `stage2-sync\`: `server.md` (section 1 holds the packages, section 9 what the client must
  know), `client.md`, and the confirmations, reviews, faults and reports beside them.
- `map-flow\`: designs, checks and pictures of the Map (closed item `map-controls`).
- `stage1-local-store\` (`package1` to `package3`): design, findings and measurements of the
  store. `linux-path\record.md`: opening on Linux.

Families (2026-12-28, 22:35): Claude usable (week 71 %, Fable 93 %, reset 2027-01-02 09:00; paid usage off);
Codex usable (7d 17 %, reset 2027-01-04 09:29; no credits).

## Waits for the user

Nothing holds up the present work. Each open point is described in its item of the
roadmap: the rest of the look of the Map (`map-acceptance`),
the look at the rest in Zotero (`desktop-acceptance`), and the upgrade to Zotero 11
(`zotero-11`): both computers on the same day, once the plugin for it is ready.
