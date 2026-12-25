# Sync Storage growth policy

This document describes the synchronization of versions up to 0.21.0. Every build now has the
tracker store and its synchronization instead
([plan](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#design)); that nothing known is removed
by age or number holds there too.

This policy defines retention and safe cleanup for canonical Supabase v2 state.

## Decision

Citation Tracker does not automatically prune citation baselines, known work
IDs, read state, immutable citation chunks, or active device snapshots. There
is no age-based or count-based retention threshold in schema v2.

`seenWorkIds` becomes the materialized v2 citation-work map. Removing an entry
can make a previously known citing work appear new again, discard its read
state and mutation stamp, or change a deterministic cross-device merge. It is
therefore product state, not cache data.

The existing confirmed maintenance operation remains the only storage-removal
path. It removes only causally safe retired-device snapshots and chunks whose
hash is referenced by no retained snapshot. It never removes citation content
from a retained canonical document.

## Measured strict-v2 fixtures

Measurements use generated Zotero object paths and OpenAlex work IDs but the
production `chunkSyncCitationsV2`, validation, canonical serialization,
snapshot envelope, SHA-256 and UTF-8 byte-counting code. They are measured
payloads, not per-record extrapolations. Each paper is directly monitored and
has one immutable chunk because its work count is below the 1,000-work chunk
limit.

The personal, active and high-growth scenarios, their exact byte expectations,
and measurement-time budgets are maintained in
[the storage growth regression](../../test/syncStorageGrowth.test.ts).
Do not copy those changing values into this policy. Test expectations define
the fixture contract; actual run results belong in the relevant changelog
Validation record and do not establish real-device capacity.

These fixtures illustrate that retained citation history dominates the manifest
envelope as monitoring grows. The high-growth fixture's aggregate chunk payload
exceeds the diagnostic reference while its envelope remains below its own limit.

The high-growth total crossing the diagnostic reference does not authorize
deletion. Individual canonical documents, device envelopes and chunk rows
remain subject to their existing strict validators; unsafe payloads fail
closed. Ordinary Sync Data settings expose pressure only when it is actionable;
full contributor measurements remain developer diagnostics and regression
evidence rather than user-facing cleanup controls.

A deliberate serialization or chunk-layout change requires rerunning the
regression and reviewing its byte expectations. Update this policy only when
the interpretation or retention rules change. Fixture construction is excluded
from timing budgets so they isolate diagnostic cost.

## Operational policy

- Normal pressure requires no storage action.
- Warning or critical pressure prompts a diagnostic review and, when present,
  safe retired-device cleanup; it does not trigger automatic deletion.
- Confirmed maintenance may reclaim only unreferenced chunks and causally safe
  retired snapshots under the existing guarded RPC.
- A payload rejected by a strict v2 size validator blocks the operation rather
  than silently dropping citation history.
- Device registry rows remain audit history.

## Requirements for any future compaction or archive design

A future schema may compact representation only after a separate design and
migration review proves all of these invariants:

1. Materializing the compacted state produces the exact same known-work IDs,
   `firstSeenAt` values, read values and complete mutation stamps.
2. A citing work known before compaction cannot become new or unread because of
   compaction.
3. Deterministic merge remains commutative across concurrent devices and
   preserves document lineage and Lamport ordering.
4. Retained snapshots never reference a missing immutable chunk, and payload
   hashes continue to verify exact canonical text.
5. Migration is transactional, rollback-safe and tested across no-op,
   concurrent-device, restart, Realtime reconnect and partial-failure cases.
6. Mixed-version behavior has an explicit rollout plan; the current runtime
   continues to recognize only canonical schema-v2 snapshots and fails closed
   on unknown formats.

An archive that intentionally changes product history would require a separate
user-facing product decision, not a storage-maintenance shortcut.
