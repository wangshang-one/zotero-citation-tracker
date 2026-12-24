# Storage redesign, stage 0 measurements

Evidence for [stage 0 of the redesign plan](../../doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#stage-0-measurements).
Measured: the local store on Zotero 10, the citation distribution and the server size
on a local PostgreSQL. Not measured yet: everything that needs the hosted service
(speed, statement timeout, egress, Realtime) and the final v2 merge on the real
account.

## Conditions

2026-12-20, Windows 11, Zotero 10.0.11 (platform 140.17.0, SQLite 3.49.2), AMD
Threadripper 3970X, 64 GB. A new profile and data directory in the system temp
folder, synthetic rows only. One complete run of 14 Zotero starts, so the timings
are single samples; an earlier run of the two scale phases gave similar values.

Stall numbers are the largest interval between main-thread timer ticks. The timer
itself ticks about every 16 ms here, so about 16 ms means "no stall seen".

## Citations per paper in the user's library

Read-only counts from the local state (`results-distribution.json`).

| Papers | Relationships | Mean | Median | 90 % |  99 % | Largest | Share of the top tenth |
| -----: | ------------: | ---: | -----: | ---: | ----: | ------: | ---------------------: |
|    292 |        23,015 | 78.8 |      9 |  114 | 1,212 |   4,910 |                   81 % |

The plan's 83 per paper holds, but a few papers decide the total. Resampling puts
the mean between 42 and 127, so 5,000 papers from the same population mean about
210,000 to 640,000 relationships. The plan's heavy case of 1.5 million is beyond
that range.

## Local store

| Question                                     | Result                                                                                               |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Asynchronous SQLite module, its thread       | Available. A query of 1.4 s caused no stall, so statements run off the main thread.                  |
| WAL                                          | Works. Pages are 32 KiB, so the WAL file grows to about 33 MB before its automatic checkpoint.       |
| Second connection to an open file            | Allowed. Opening is not exclusive by default.                                                        |
| Subfolder of the data directory              | Created, written and still there through 13 restarts; Zotero ignores it.                             |
| Moving the folder                            | The function Zotero's data directory move uses carried the database over intact.                     |
| Machine-local marker in the local app folder | Written by one process, read by the next ones, removed at the end.                                   |
| Normal quit during constant writing          | A shutdown blocker finished the open transaction and closed the database; exit took about 0.3 s.     |
| Process killed during constant writing       | 10 kills: no acknowledged transaction lost, no partial transaction, integrity check `ok` every time. |

| Operation                                      | 415,000 rows    | 1,500,000 rows     |
| ---------------------------------------------- | --------------- | ------------------ |
| Import in paper order                          | 1.3 s, no stall | 4.7 s, no stall    |
| Full catch-up in random order, without network | 7.8 s, no stall | 52 s, 25 ms        |
| Pull of 100,000 rows already present           | 1.0 s, no stall | 1.3 s, no stall    |
| Mark one citation read, with its outbox entry  | 0.6 ms (median) | 0.5 ms (median)    |
| The same with `synchronous=FULL`               | 1.6 ms (median) | 3.3 ms (median)    |
| Record a check with five new citations         | 0.7 ms (median) | 0.5 ms (median)    |
| Read all 5,000 unread summaries                | 15 ms           | 35 ms, 54 ms stall |
| Full integrity check                           | 64 ms, no stall | 229 ms, no stall   |
| Database file                                  | 13.5 MB         | 46.5 MB            |

How rows are handed to SQLite decides the stalls, for 100,000 rows:

| Method                             | Batch  | Time  | Largest interval |
| ---------------------------------- | ------ | ----- | ---------------- |
| One bound parameter set per row    | 1,000  | 1.9 s | 38 ms            |
| One bound parameter set per row    | 5,000  | 1.8 s | 77 ms            |
| One JSON text, read by `json_each` | 1,000  | 0.4 s | 55 ms (one)      |
| One JSON text, read by `json_each` | 5,000  | 0.3 s | no stall         |
| One JSON text, read by `json_each` | 20,000 | 0.3 s | no stall         |

## Server size

2026-12-20, PostgreSQL 17.10 for Windows on this computer, the same synthetic rows as
above, 5,000 papers, pushed in batches of 5,000 through a merge function
(`server-size.sql`, `results-server-size.json`). Sizes in MB of 1,000,000 bytes,
with indexes; an empty database here is 8.4 MB and is included in the totals.

| Database                                               | 415,000 | 640,000 | 1,500,000 |
| ------------------------------------------------------ | ------: | ------: | --------: |
| Loaded, read state in each relationship                |      68 |     100 |       220 |
| After half a year of heavy use                         |      97 |     130 |       253 |
| After every row was rewritten at once                  |     180 |     259 |       563 |
| Full catch-up of the relationships as JSON arrays, raw |      17 |      27 |        62 |
| The same compressed with gzip                          |     6.6 |      10 |        24 |

- Half a year means 180 days, each with every paper checked, 500 read changes and 300
  new citations. Its 90,000 history rows take 6.8 MB.
- Pushing the same state again rewrites no row, because the merge skips rows it does
  not change.
- Rows pushed in random order take 237 MB instead of 220 MB at 1,500,000.
- With the user, paper, work and device identifiers spelled out in every row, the
  citation table takes about twice the space (418 MB against 210 MB at about
  1,500,000 rows). Short integer keys are therefore part of the server shape.

The read-state design of 2026-12-20 moves the read mark to one row per citing work,
with title, first author, date, source and DOI. In the user's library there are 74 %
as many citing works as relationships.

| Table                                          | 415,000 | 640,000 | 1,500,000 |
| ---------------------------------------------- | ------: | ------: | --------: |
| Relationships                                  |      58 |      89 |       210 |
| Works with the texts                           |      86 |     132 |       309 |
| Loaded database (sum with the rest, not a run) |     154 |     232 |       529 |

**Against the free plan's 500 MB.** Supabase's documentation, read on 2026-12-20,
gives an empty project 40 to 60 MB. With that and half a year of use, the largest
size expected for 5,000 papers (640,000) comes to about 290 to 320 MB and fits. The
limit is reached at roughly 1.2 million relationships, so the plan's heavy case of
1.5 million does not fit with the texts.

The documentation disagrees with itself on whether the 500 MB count per project or
for all projects of an organization together, averaged over the billing period. In the
second case another project of the user would share the limit; the user decided on
2026-12-20 that the account can hold Citation Tracker alone.

**One change of everything at once is the largest growth:** PostgreSQL keeps the old
row versions until vacuum frees them for reuse, and the file does not shrink. A
conversion or a bulk rewrite has to load each row once, in its final form.

Not shown by this run: the half year and the full rewrite use the old shape with read
state per relationship, and the catch-up leaves out the works and their texts. The
text columns hold synthetic text of the mean length measured in the user's cache, so
they give the size but no compression ratio.

## What follows for stage 1

- The location, the module and the shutdown path the plan names work on Zotero 10.
- Pass batches as one JSON text. Binding each row costs main-thread time.
- `synchronous=FULL` costs a few milliseconds per action. `NORMAL` can lose the
  last transactions on a power failure, so `FULL` is affordable for user actions.
- A full integrity check is cheap enough for every start, not only after a crash.
- The plugin must close the connection itself through a shutdown blocker.

## Limits

- Not tested: macOS (deferred by the user on 2026-12-19), a power failure, a slow
  disk, a network or cloud folder. This computer is much faster than a laptop.
- Network, JSON parsing of server responses, and the import of real v2 files are
  not included. The synthetic generator held all rows in memory during the run, so
  the recorded memory values say nothing about the store itself.
- Zotero's complete data directory move was read in its source, not run: it always
  targets the default directory, which on this computer is the user's real one.

## Run it again

`node artifacts/storage-redesign-stage0/run-local.mjs "<zotero.exe>"` creates and
removes its own profile, data directory and marker, and stops only processes it
started. After a failure it keeps its temp folder and prints the path; the marker
folder `ct-stage0-probe-*` in the local app folder then also needs removing.

`node artifacts/storage-redesign-stage0/run-server-size.mjs "<postgresql bin>"` needs
the PostgreSQL 17 programs for Windows, takes about 12 minutes, and creates and
removes its own database cluster, reachable from this computer only.

`distribution.mjs` reads one local state folder and prints aggregates only.

In an earlier run one kill phase stopped on a duplicate row number, with the
database intact. The probable cause is the probe itself: Zotero listens for
installations before it starts the add-ons it finds, so an add-on installed in
between starts twice. The probe now measures only in the first start. The double
start was not reproduced.
