# Local state capacity follow-up

Recorded: 2026-09-07. Status: documented for future design; no capacity increase
or new storage migration is authorized by this note. The
[storage and sync redesign](STORAGE_SYNC_REDESIGN_PLAN.md) supersedes its direction and
holds the later measurements.

## Current boundary

The file-backed migration removes oversized business-preference writes. It
does not remove growth from retained citation history or make full-state
transactions scale indefinitely. The current limits are:

- 32 MiB for the combined UTF-8 content of the seven local state components
  in one transaction (`LOCAL_STATE_MAX_PREPARED_BYTES`);
- 25 MiB for one hosted device snapshot envelope, excluding separately stored
  citation chunks;
- 2 MiB for each citation chunk, with multiple chunks allowed;
- normal local generation publication requires space for the candidate files
  plus a 64 MiB disk reserve.

The local ceiling is a conservative allocation safeguard derived from the
tested workload, not a disk/filesystem limit or a guarantee of acceptable
performance for every smaller payload. Exceeding it rejects the proposed
commit and preserves the previously committed state; it does not prune history.
Previous generations, migration backups, and result caches occupy additional
disk space outside the 32 MiB calculation. Cloud orphan-chunk accumulation and
maintenance are separate from the current local-generation budget.

## Measured 500-paper scenarios

These are synthetic byte measurements, not predictions of a user's future
citation rate. The session reused `artifacts/local-state-stage-a/fixture.ts`
in memory with 500 directly monitored papers, configurable works per paper,
10-digit numeric OpenAlex citing-work IDs, and the fixture's two-thirds-unread
distribution. It used production `chunkSyncCitationsV2` and
`serializeSyncBundleV2`, then summed UTF-8 bytes across all seven components.
The fixture has empty coverage records and synthetic short item metadata.

The production canonical serializer's indented representation is included;
the original IO probe's compact fixture string is not an interchangeable
capacity estimate. Actual sizes vary with identifier lengths, unread fractions,
coverage, metadata, and mutation sequences. No real profile was changed.

| Average known citations per paper | Retained citing relationships | Current local state |
| --------------------------------: | ----------------------------: | ------------------: |
|                                20 |                        10,000 |            3.52 MiB |
|                                32 |                        16,000 |            5.28 MiB |
|                               100 |                        50,000 |           15.23 MiB |
|                               112 |                        56,000 |           16.99 MiB |
|                               160 |                        80,000 |           24.02 MiB |
|                               200 |                       100,000 |           29.87 MiB |
|                               250 |                       125,000 |           37.22 MiB |
|                               500 |                       250,000 |           73.93 MiB |

Rows exceeding 32 MiB are serialization measurements only: they cannot be
committed by the current local store. The 500-paper snapshot envelope was about
0.30 MiB in these scenarios; its small size does not describe total cloud data.
The same citing work associated with two monitored papers counts twice because
each paper retains its own citing relationship and state.

## Growth interpretation

Initial monitoring establishes the existing citation baseline. Subsequent
growth mostly follows additional citing relationships, not elapsed days or
the number of unchanged checks. The local store retains bounded generations,
not one full historical snapshot per day. Marking works read does not delete
their canonical history.

At this sample scale, another 10,000 relationships adds approximately 3 MiB.
Starting with 100 citations per paper, illustrative six-month outcomes are:

- 2 new citations per paper per month: 112 total per paper, about 17 MiB;
- 10 new citations per paper per month: 160 total per paper, about 24 MiB;
- 25 new citations per paper per month: 250 total per paper, about 37 MiB,
  exceeding the current ceiling.

These are assumed rates, not measured scientific citation-growth forecasts.
For one year, 100 cumulative citations per paper means about 15 MiB, while
100 additional citations per paper on top of an existing 100 means about
30 MiB. An initial average around 120 plus 100 new citations could exceed the
ceiling. Rough interpolation reaches the current ceiling around 210-220 known
citations per paper for 500 papers; this is not a supported record-count limit.

## Future work and acceptance

The follow-up should evaluate lossless representation compaction, elimination
of unnecessary local/canonical duplication, and incremental storage by paper
or chunk. Preserve atomicity, known citation IDs, first-seen timestamps, read
values, complete logical stamps, and deterministic canonical v2 merge.
Any compacted format needs an explicit migration and mixed-version plan.

Reassess the ceiling only after representative 500-paper baselines and
multi-year growth fixtures pass startup, write-latency, peak-memory, disk-full,
interrupted-commit, recovery, and concurrent-sync checks. Runtime process peak
memory includes Zotero and test overhead and must not be attributed entirely
to state storage. Existing worker evidence is in
`artifacts/local-state-worker/REPORT.md`; it does not certify unlimited growth.

The user deferred this implementation and the real Supabase two-device matrix.
Keep both visible as future work; do not claim that the completed preference
migration also solved long-term capacity or production sync readiness.
