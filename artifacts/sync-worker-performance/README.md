# Sync worker isolation measurement

> Historical record of the snapshot synchronization through 0.21.0. The scripts and samples named here are in Git at e536656.

The benchmark runs only in the scaffold Zotero test profile. It compares the
saved beta.6 production worker (shared merge/storage queue) with beta.7's
separate merge and storage workers. It uses synthetic 3,000/10,000 relationship
fixtures, two snapshots, and three sequential samples per configuration.
Storage is warmed with a ping; the dedicated merge worker starts per attempt.

`prepareMs` is time from dispatch to completion of local payload validation,
encoding and checksums, including queueing. It is not a disk commit or a full
mark-read action. `mergeMs` includes message copying and worker startup. The UI
metric is the largest observed 10 ms timer interval during each sample, not
input latency. Network and full hosted apply are excluded. Peak process memory
was not measured; cross-thread copying remains a limitation.

Median results (milliseconds):

| Relationships | Queue    | Merge | Local prepare | Largest timer interval |
| ------------- | -------- | ----- | ------------- | ---------------------- |
| 3,000         | Shared   | 559   | 592           | 28                     |
| 3,000         | Separate | 599   | 50            | 19                     |
| 10,000        | Shared   | 1,997 | 2,088         | 33                     |
| 10,000        | Separate | 2,027 | 132           | 52                     |

Isolation removes merge queueing from local preparation. It does not reduce
merge CPU cost or guarantee smaller UI pauses: copying/GC still needs profiling.
Raw samples are in `results-2026-09-14.json`.

To reproduce, extract `content/scripts/local-state-worker.js` from the saved
beta.6 XPI to `.scaffold/baselines/beta6-worker.js`, then run a scaffold `Test`
with `ctx.test.entries = ["artifacts/sync-worker-performance"]` and
`ctx.test.watch = false` after `Config.loadConfig()`. Results are written to
`.scaffold/baselines/worker-benchmark.json`. Do not use a daily Zotero profile.
