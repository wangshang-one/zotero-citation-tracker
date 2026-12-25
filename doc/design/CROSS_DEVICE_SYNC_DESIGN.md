# Citation Tracker cross-device sync architecture

This document describes the synchronization of versions up to 0.21.0. Every build now has the
tracker store and its synchronization instead
([plan](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#design)); the code described here is not
started there, and goes with stage 3 of that plan.

Authenticated Supabase canonical-v2 per-device snapshots are the only
active synchronization transport. It is a preview, opt-in, and unconfigured by
default, and its present form has not been validated on two real devices. That is a
description of the evidence, not a condition on releasing.

## Product boundary

Citation Tracker synchronizes only its own monitoring targets and citation
state. It never writes state into Zotero metadata, tags, notes, collection
names, attachments, or `zotero.sqlite`. OpenAlex credentials, Supabase refresh
tokens, scheduler/recovery state, and the machine identity remain local.

The runtime never reads or writes the retired folder formats, including
`citation-tracker.sync.json`. Developer Tools uses a separate diagnostic file,
`citation-tracker.snapshot.json`; preview is in-memory and application requires
explicit confirmation.

## Hosted model

One authenticated account owns:

- one authoritative document-lineage row;
- one registered row and one snapshot row per installation;
- immutable citation chunks referenced by snapshot manifests.

Each installation has a persisted random RFC UUID. It is an application
installation identity, not a hardware fingerprint. It is deliberately portable
across supported operating systems and avoids collecting stable hardware
identifiers. Sync application and rollback plans cannot modify it.

All device IDs, document lineage IDs, document writers, and mutation-stamp
writers use the single strict RFC UUID implementation in `syncUuid.ts`.
`syncIdentity.ts` alone owns the persisted machine-local device ID, and sync
application and rollback plans never contain that preference.

Supabase RLS isolates accounts. Authenticated clients read their own account
rows and use guarded RPCs for writes; they cannot directly mutate snapshot or
chunk tables. Each installation writes only its own snapshot row. Generation
and revision compare-and-swap prevent stale same-device overwrites.

## One transaction for every mode

Manual **Sync Now**, fixed automatic intervals, and Realtime-triggered catch-up
call the same hosted transaction. A process mutex prevents overlap:

1. restore or refresh the session and register this device;
2. download and strictly validate account lineage, device snapshots, exact
   payload hashes, and referenced immutable chunks;
3. deterministically merge all safe device state;
4. atomically commit the local file-backed state through its serialized transaction;
5. upload missing chunks and write only this device's snapshot through CAS;
6. verify the returned row and record success.

No-op transactions do not rewrite durable state. Invalid incoming snapshots or
chunks stop the attempt before local application and snapshot upload; they are
not silently repaired. A remote upload failure after local commit retains that
verified local state. An unverifiable snapshot-write response triggers a read
of the authoritative own row: success requires an exact match to the expected
payload, hash, revision and write metadata. If confirmation fails, report an
unverified write rather than success or a guaranteed rollback. See the
[transaction implementation](../../src/modules/supabaseSyncTransactionV2.ts).

## Scheduling and Realtime

Sync mode is exactly one of manual or automatic. Automatic mode offers
Realtime or fixed 1/5/10/15-minute intervals. Only Realtime mode:

- opens an authenticated Supabase Realtime subscription;
- requests an immediate upload after a committed local mutation;
- triggers guarded catch-up after a remote snapshot invalidation.

Realtime is an invalidation channel, not a second synchronization algorithm.
Startup catch-up and a 15-minute polling fallback remain active so a missed or
disconnected WebSocket does not permanently strand state. Recovery metadata is
machine-local and uses bounded retry; authentication, authorization,
unsupported schema, and corruption failures require action rather than an
infinite retry loop.

Fixed-interval mode schedules the next pass after the preceding pass finishes;
local edits do not request immediate uploads in this mode. End-to-end delivery
includes the sender's next upload, the receiver's next read and request time.
The configured interval is therefore not a one-interval convergence deadline.

## Conflict and identity rules

Monitoring and citation read-state mutations use Lamport stamps ordered by
`(sequence, deviceId)`. Timestamps are diagnostic only. Devices observe the
largest accepted sequence before creating another mutation, which avoids the
old wall-clock-skew problem and gives deterministic merge order.

Different-target concurrent edits are retained. Opposite edits to the same
target converge to the mutation with the larger Lamport stamp. Account document
lineage is authoritative and cannot be regenerated merely because a local
preference is missing or damaged.

For the detailed document, chunk, size, and database invariants, see
`SYNC_SCHEMA_V2_DESIGN.md`. For provisioning, see `SUPABASE_SYNC_SETUP.md`.

Local item identity and migration are defined in
[the product design](LOCAL_STATE_DESIGN.md#item-citation-identity-and-migration).
Hosted citation records use portable Zotero item paths, not machine-local
library IDs or a seed-only key. Projection and batch updates keep different
item paths independent even when their OpenAlex seed matches. Unresolved paths
remain in canonical history; a partial local view must not replace the complete
hosted history. Local unbound legacy history is preserved through projection
and is not uploaded as guessed item records.

Only completion of the guarded recovery transaction clears the applicable
recovery state; opening the UI, changing modes or failing partway through does
not. [Shared-work acceptance](../validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md#shared-work-item-isolation)
checks this across devices. Historical beta observations do not validate the
current hosted implementation.

## UI application

Local and hosted monitoring mutations commit the business-state components and
canonical document in one verified file-backed transaction. Failure to publish
a local generation retains the previous committed state; a later hosted upload
failure retains the new verified local commit. After a successful change,
indicator invalidation is scoped
to directly affected papers and their current collection ancestors. Full
visible-row refresh is reserved for malformed state or destructive collection
events whose old membership cannot be recovered. Current commands create both
direct-paper and collection targets. Effective paper coverage combines those
rules as described in the
[monitoring design](PRODUCT_BEHAVIOR_DESIGN.md#monitoring-rules-and-collection-reminders).

Citation UI invalidation routes status-only, result-ready, view-state,
monitoring, and hosted changes independently. Targeted Zotero item refreshes
repaint affected Citation Status rows; only changes that affect monitoring or
unread aggregation update native collection-tree reminders.

The process owns one toolkit, menus, Tracking column, observers, schedulers,
and dialogs. Main-window hooks do not replace or unregister process resources.

## Settings surface and device registry

- Settings expose hosted credentials, account status, current device ID,
  mode/frequency, last success, and recovery status.
- The settings device list shows active installations. It loads the registry,
  renames active devices, and retires other installations through guarded v2
  RPCs. It reloads shared device metadata when settings regains focus and at
  most once per minute while the pane remains open, without adding the device
  table to Realtime. The current device cannot retire itself. Supabase retains
  retired registry rows as audit history and uses them to block future writes
  from retired identities. The device list hides those rows. The last snapshot
  is retained as deterministic merge history until safe cleanup.

Storage maintenance runs the normal guarded sync transaction first, and only
then asks a guarded RPC to remove retired snapshots. A busy sync reports that
the current run must finish before retrying. Other sync failures use the
existing recovery reasons. The migration guidance applies only when PostgREST
reports the maintenance RPC missing from its schema cache (`PGRST202`). Other
maintenance request failures report their stage and reason. Zotero logs the
original error. What maintenance may remove is in `SYNC_STORAGE_GROWTH_POLICY.md`.

## Configuration check

- **Check Configuration** calls only the authenticated v2 contract-check RPC.
  It is read-only and must not be implemented by probing with direct table
  writes or by accepting schema-v1 capabilities.

## Local state capture and conflict retries

`runAttemptV2` in [supabaseSyncTransactionV2.ts](../../src/modules/supabaseSyncTransactionV2.ts)
exports local state after reading account/snapshot rows, but before fetching
their referenced chunks. It captures a content token of all seven state
components and compares it after worker merge and before building the apply
plan. A local change invalidates the attempt.

[syncApplyV2.ts](../../src/modules/syncApplyV2.ts) carries `baseStateToken` in the
plan. It checks the token after leaving the business-mutation queue, then
compares component strings again inside the file transaction. The component
names and some type names retain "preference" terminology; production reads
and commits use the local state runtime, not preference writes.

[localStateStore.ts](../../src/modules/localStateStore.ts) exposes immutable
revision/generation/payload snapshots and an optional `expectedRevision`
condition. Hosted apply does not pass that condition: its production guard is
still the content-token/component comparison. An interface supporting revision
checks is not evidence that hosted apply has migrated to revision-based plans.

Network-phase and apply-phase local changes share a budget of three attempts.
Each retry calls `runAttemptV2` again, reconnecting, registering and rereading
remote state and referenced chunks. There is no same-attempt remote-baseline
reuse or elapsed-time budget for local recomputation. Exhaustion is a retryable
conflict; automatic recovery applies backoff. Server CAS conflicts have a
separate retry counter, so three is not a universal total-attempt limit.
Genuine local verification failures are not reclassified as local conflicts;
they stop with action required rather than silently retrying an invalid apply.

## Merge optimization and worker lifetime

[syncMergeV2.ts](../../src/modules/syncMergeV2.ts) strictly validates both bundles.
When their entire `citationManifests` objects match, it skips citation
materialization and rechunking. If any manifest differs, it materializes both
citation sets, merges by paper/work and rechunks the result. This is an
all-manifests fast path, not selective reuse of each unchanged paper.

[syncHostedMergeV2.ts](../../src/modules/syncHostedMergeV2.ts) computes hosted merge
in the dedicated worker; local export, outbound preparation and the apply plan
still run on the main side. `buildSyncApplyPlanV2` still serializes the merged
bundle and materializes citations, so avoiding work in the merge does not imply
an incremental apply path or a private cross-attempt validation cache.

[syncMergeWorkerClient.ts](../../src/modules/syncMergeWorkerClient.ts) creates one
single-use client per attempt. It accepts one request with ID 1, rejects reuse,
and terminates on completion, error, timeout or cancellation. The default
timeout is 60 seconds. Late replies are ignored after closure; a later attempt
creates a fresh client. There is no idle worker pool or reusable-worker epoch
protocol. Computing separately from the storage worker prevents merge work from
occupying the storage queue; it does not establish a performance benefit from
worker reuse.

## Scheduler requests and follow-up work

[syncAutomatic.ts](../../src/modules/syncAutomatic.ts) routes local invalidations
and Realtime callbacks through one `automaticSyncRequested` boolean. A request
arriving during an automatic run survives its completion and schedules a
follow-up, subject to recovery policy. Scheduler lifecycle versions and hosted
session guards prevent obsolete runs from publishing results.

There are no separate local-upload and remote-read request epochs, or receipts
identifying which events a completed transaction covered. The boolean therefore
preserves a follow-up request without proving that redundant empty rounds are
eliminated. Restart uses durable canonical state, startup synchronization and
persisted recovery state rather than a persisted covered-event counter.

## Stored modes

Exactly one sync mode is stored in `syncMode` (`manual` or `automatic`), and
exactly one citation-check mode is stored in `checkMode`. Startup clears the
superseded boolean mode preferences and invalid or v1 sync-recovery payloads.
The rejected 0.11.0 custom Zotero SyncedSettings key is handled by a versioned,
retry-safe startup migration. Normal hosted synchronization application only
reloads the local monitoring cache and never reruns that library scan.

## Diagnostic export and import

Diagnostic export/import is separate from synchronization and hidden from the
ordinary settings pane. Its default diagnostic filename is
`citation-tracker.snapshot.json`; preview validates and merges only in memory,
and applying requires separate confirmation. Keep the implementation and tests
available as an internal recovery capability.

## Schema boundaries and prohibitions

The current portable and hosted format is schema 2. It is unrelated to the
retired shared-folder layout that also carried the label `v2`, and the two must
not be conflated when reading older material.

The v1 writer, version dispatcher, conversion code, capability bridge,
additive bridge migrations, and bridge-only tests have been deleted. Do not
restore a schema-1 reader/writer or add compatibility with
`citation-tracker.sync.json`. Existing non-v2 canonical or hosted payloads fail
closed.

`syncMetrics.ts` provides schema-neutral byte/count pressure classification,
while `syncMetricsV2.ts` measures complete v2 bundles against the hosted 25 MiB
limit and reports the largest citation contributors. `syncLogicalClock.ts`
owns the machine-local Lamport sequence and is observed atomically with
canonical application.

`syncDocumentId` is intentionally retained as a machine-local lineage seed,
not as a second active schema or a device identifier. It keeps the first v2
lineage stable across Developer Tools previews and a failed first hosted
attempt before `syncCanonicalState` exists. Once canonical state exists it is
only normalized to that document's ID. Do not remove it without replacing that
pre-canonical bootstrap guarantee and its first-device race tests.

## Verification scope

Existing checks cover the mechanisms below. Test source establishes what is
asserted, not that the suite ran on the current checkout. Completed run results
belong to `CHANGELOG.md`; performance reports retain their own fixture and
version boundaries.

| Mechanism            | Evidence                                                                                                                                  | What it does not establish                                                               |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Local-change retry   | [transaction tests](../../test/supabaseSyncTransactionV2.test.ts), [apply tests](../../test/syncApplyV2.test.ts)                          | Same-attempt remote reuse, a total-time budget, or bounded UI wait under sustained edits |
| Equal-manifest merge | [merge tests](../../test/syncMergeV2.test.ts), [monitor-only benchmark](../../artifacts/sync-monitor-performance/README.md)               | Per-paper incremental merge/apply or current end-to-end latency                          |
| Scheduler follow-up  | [scheduler regression](../../artifacts/sync-reliability-review/scheduler-regression.mjs)                                                  | Separate local/remote coverage epochs or elimination of redundant rounds                 |
| Disposable worker    | [worker-client tests](../../test/syncMergeWorkerClient.test.ts), [isolation benchmark](../../artifacts/sync-worker-performance/README.md) | Reusable-worker safety, idle memory bounds or a measured reuse benefit                   |

The transaction tests cover latest-state recomputation and the shared local
retry budget, including repeated remote-read callbacks. Merge tests check the
unchanged-manifest path, input isolation and rejection of corrupt chunks even
when manifests match. Worker tests exercise timeout, late replies, cancellation,
repeated close, worker failure and rejection of concurrent reuse. Scheduler
regressions use deterministic external-boundary doubles; they cover local
requests during upload and lifecycle/session changes without real Supabase or
profile access.

The historical benchmarks exclude network, full hosted application and peak
process memory. Their improvement in isolated computation or queueing must not
be presented as current two-device latency or a reason to keep workers alive.

Historical device logs are preserved as version-specific records, not current
acceptance. Hosted sync remains unvalidated on two real devices and is not
production-ready. The [cross-device checklist](../validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md)
and [lifecycle matrix](../validation/SYNC_STORAGE_LIFECYCLE_TEST_MATRIX.md) define the remaining
real-service, conflict, failure, restart and platform evidence. They do not gate
release of this opt-in, unconfigured preview.
