# Sync Storage lifecycle test matrix

> Historical record of synchronization through 0.21.0. The snapshot client has been removed. See the [store protocol](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#sync-protocol) and the [setup guide](../guides/SUPABASE_SYNC_SETUP.md).

The per-device snapshots named here are the synchronization of versions up to 0.21.0. Every
build now has [the synchronization of the tracker store](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#sync-protocol);
which scenarios carry over is part of `storage-sync` in
[the roadmap](../../ROADMAP.md#storage-sync).

Round 6E closes the automated lifecycle-coverage gaps around the canonical
Supabase v2 transport. These checks do not reactivate a folder writer, accept a
schema-v1 payload, or change citation-baseline retention.

## Automated local coverage

| Lifecycle risk                             | Automated evidence                                                                                                                                                                                                                                                                                             |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Large citation bundles and hosted pressure | `test/syncStorageGrowth.test.ts` sends 1,250, 25,000, and 125,000 known-work fixtures through production v2 chunking, validation, hashing, and serialization; 25,000/125,000 detailed measurement has explicit 2/8-second budgets.                                                                             |
| Restart and no-op reuse                    | `test/supabaseSyncTransactionV2.test.ts` proves that an unchanged own snapshot and already-hosted immutable chunks cause neither a chunk upload nor a snapshot rewrite, and that the normal background path skips optional storage diagnostics.                                                                |
| Concurrent devices                         | `test/syncMergeV2.test.ts` proves commutative merge behavior for concurrent device mutations and rejects contradictory equal stamps.                                                                                                                                                                           |
| Logical-clock restart safety               | `test/syncLogicalClock.test.ts` covers persisted state repair, monotonic observation, next-sequence allocation, and exhaustion.                                                                                                                                                                                |
| Realtime reconnect                         | `test/syncRealtime.test.ts` covers bounded reconnect backoff, catch-up routing, malformed events, retryable failures, and credential action boundaries.                                                                                                                                                        |
| Failure classification and recovery        | `test/syncRecovery.test.ts`, `test/supabaseSyncClientV2.test.ts`, and `test/supabaseSyncTransactionV2.test.ts` cover authorization, incomplete contracts including Zotero-nested PostgREST errors, service/network failure, bounded recovery, CAS conflicts, and one forced token refresh without retry loops. |
| Sync-before-maintenance ordering           | `test/syncStorageMaintenance.test.ts` proves maintenance runs only after a successful normal guarded v2 transaction.                                                                                                                                                                                           |

## Item citation migration and recovery

This is the maintained regression entry point for the archived beta.8 repair
plan. The table identifies test scope, not a new execution result. Record the
tested revision and results in the commit message when running these suites.

| Boundary to preserve                                                                                         | Regression entry                                                                                                              |
| ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Independent item identities, ambiguous legacy bindings and unbound history                                   | [item state fixtures](../../test/itemCitationState.test.ts)                                                                   |
| Local/canonical disagreement, backup integrity, disk space, idempotent upgrade and persistent recovery state | [migration fixtures](../../test/itemCitationMigration.test.ts)                                                                |
| Shared-seed batch export and independent/concurrent read actions                                             | [citation state fixtures](../../test/citationState.test.ts)                                                                   |
| Item/seed cache slots and stale cache handling                                                               | [cache fixtures](../../test/citationResultCache.test.ts)                                                                      |
| Recovery completion, cancellation and replaced-runtime rejection                                             | [recovery fixtures](../../test/citationRecovery.test.ts)                                                                      |
| Publication failure, interrupted pointers and restart recovery                                               | [generation store](../../test/localStateGenerationStore.test.ts) and [runtime fixtures](../../test/localStateRuntime.test.ts) |

When changing these paths, check that rejection leaves the previous verified
generation intact, unknown candidates are not promoted, retained unbound or
unresolved histories survive projection, and retries do not replay committed
read commands. Missing coverage requires a focused regression, not an assumed
pass based on a test filename. Real-device, offline and interruption acceptance
remains in [the cross-device checklist](CROSS_DEVICE_SYNC_TEST_CHECKLIST.md#shared-work-item-isolation),
and visual/cache acceptance in
[the Citations Center checklist](CITATION_CENTER_TEST_CHECKLIST.md#shared-work-item-isolation).

## Disposable Supabase SQL coverage

Run these scripts only against a disposable project created from the canonical
v2 baseline:

1. `supabase/tests/v2_baseline_contract.sql` verifies table and RPC privileges,
   including anonymous denial, authenticated access, and the stable
   `SECURITY INVOKER` storage-summary contract.
2. `supabase/tests/v2_upgrade_readiness.sql` is a non-mutating catalog report
   for both new and upgraded v2 projects. It safely reports missing 001-007
   outcomes, RLS, grants, core-readiness decoupling, Realtime, and the manual
   PostgREST cache boundary without aborting on a missing function.
3. `supabase/tests/v2_storage_lifecycle.sql` creates two temporary accounts,
   exercises RLS-scoped active/retired/eligible storage summaries, retains a chunk referenced by a
   surviving snapshot, removes an unreferenced chunk and an eligible retired
   snapshot, and proves that another account is untouched. The transaction is
   rolled back.

The repository environment has no configured `psql` or Supabase CLI, so SQL
execution must be recorded during disposable-project validation rather than
being represented as a local pass.

## Validation claims not established by fixtures

Hosted synchronization remains a preview until the real-service failure matrix
and real macOS/Windows two-device matrix pass. In particular, validate extended
idle/no-op behavior, offline restart and reconnection, token rotation and RLS
rejection, transient service failure, revision conflict, payload verification,
same-target concurrent edits, and English/Chinese settings behavior using
[the cross-device checklist](CROSS_DEVICE_SYNC_TEST_CHECKLIST.md).
These checks establish the scope of a validation claim; they do not block a
release of the opt-in, unconfigured feature. Report untested scope explicitly.
Publication requirements belong to [the release checklist](../RELEASE_CHECKLIST.md).
