# Completed development plan archive

> **Record, not instruction.** Nothing here describes current behaviour.
> Where it disagrees with the source, the source is right. For what is true
> now, read [../CODEX_HANDOFF.md](../../CODEX_HANDOFF.md).

## Document status

This file preserves the reviewed implementation sequence for citation discovery
and Sync Data. Rounds 1 through 7A are complete. It is not the current status
source and must not carry changing test totals, release claims, or the latest
manual-validation result.

For current engineering state, migration endpoint, validation evidence, and
next actions, read [../CODEX_HANDOFF.md](../../CODEX_HANDOFF.md). Product direction
and release gates live in [../ROADMAP.md](../../ROADMAP.md).

## Preserved invariants

The completed work established these boundaries:

- temporal citation state and machine-local Zotero-library membership remain
  independent;
- exact normalized DOI matching covers loaded user and group libraries while
  excluding feeds and non-bibliographic records;
- local item, collection, library, path, credential, and recovery data never
  enter strict v2 synchronized state;
- supported Zotero APIs handle import, selection, focus, notifier invalidation,
  and plugin lifecycle;
- manual, interval, and Realtime synchronization share the guarded Supabase v2
  transaction;
- no runtime reader or writer supports the retired folder transport or
  schema-v1 payloads;
- citation baselines are product state and are never pruned automatically.

The earlier existing-item **Add to Collection** action was removed by product
decision and remains out of scope.

## Completed rounds

### Rounds 1–5: Citation discovery and local-library integration

1. Replaced repeated result-window DOI scans with one lazy process-owned index,
   including notifier invalidation, concurrent-build deduplication, group
   libraries, duplicates, deletion, and shutdown handling.
2. Completed the match model for target-library, other-library, duplicate, and
   absent states without exposing local object IDs or treating fuzzy metadata
   as authoritative.
3. Shared filtering, local search, and 50-entry incremental rendering across
   paper, collection, and inbox result views.
4. Re-resolved membership after imports and distinguished metadata, PDF, and
   recoverable collection-filing outcomes.
5. Added lifecycle, action, filter, high-citation, import-transition, and safe
   **Show in Library** regression coverage.

### Round 6: Sync Storage and Sync Data

- **6A — local metrics:** measured strict-v2 envelope, canonical document,
  chunk, record, pressure, and contributor dimensions without changing
  synchronized state.
- **6B — hosted summary:** added an authenticated read-only
  `SECURITY INVOKER` summary under existing per-user RLS.
- **6C — conservative maintenance:** moved cleanup into the storage section and
  preserved the sync-first, causally safe snapshot and unreferenced-chunk
  deletion boundary.
- **6D — growth policy:** measured fixtures through production serialization
  and chose no age/count pruning. Exact future compaction invariants are in
  [SYNC_STORAGE_GROWTH_POLICY.md](../design/SYNC_STORAGE_GROWTH_POLICY.md).
- **6E — lifecycle matrix:** separated automated, disposable-SQL, and real
  device evidence in
  [SYNC_STORAGE_LIFECYCLE_TEST_MATRIX.md](../validation/SYNC_STORAGE_LIFECYCLE_TEST_MATRIX.md).
- **Post-round product review:** simplified the engineering dashboard into
  compact Sync Data, made storage capabilities optional to core readiness,
  cached local overview metrics, and made retired-device cleanup actionable.

### Round 7A: Existing-v2 upgrade readiness

Added [../supabase/tests/v2_upgrade_readiness.sql](../../supabase/tests/v2_upgrade_readiness.sql)
as a non-mutating SQL Editor report for canonical tables, schema v2, RLS,
guarded writes, RPC signatures/grants, Realtime, optional capability
decoupling, and the manual PostgREST cache boundary. Numbered migrations remain
upgrade history and must not be deleted.

## Validation rule retained from every round

Every meaningful implementation round must run:

```powershell
npm.cmd run build
npm.cmd run lint:check
```

Run the relevant Zotero tests as well. Never publish `.env`, local Zotero
profiles, hosted secrets, or machine-specific paths. The production development
XPI is generated at `.scaffold/build/citation-tracker.xpi`.
