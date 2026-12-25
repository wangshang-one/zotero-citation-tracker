# Citation Tracker portable sync schema v2

This document describes the synchronization of versions up to 0.21.0. Every build now has the
tracker store and its synchronization instead
([plan](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#design)); the state described here is
what the first start of the new version takes over.

This document defines the portable v2 document, chunk and database contract.
The [v2 project rebuild record](../archive/HANDOFF_ARCHIVE.md#supabase-v2-project-rebuild-2026-08-30)
preserves the original cutover observations; those historical results do not
establish validation of the current implementation, which has not been validated on
two real devices ([roadmap](../../ROADMAP.md#limits-for-every-item)). See the
[cross-device checklist](../validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md) for acceptance
scenarios. Hosted synchronization is optional and does not gate a release.

## Scope

Portable schema v2 is the only runtime synchronization format. It is unrelated
to the retired shared-folder layout that also used the label `v2`. The active
transport is authenticated Supabase per-device snapshots.

The runtime deliberately provides no schema-v1 reader, writer, converter,
capability negotiation, or `citation-tracker.sync.json` compatibility. Unknown
or non-v2 canonical and hosted payloads fail closed.

## Portable document

```ts
interface MutationStampV2 {
  sequence: number;
  deviceId: string;
}

interface CitationTrackerSyncDocumentV2 {
  format: "citation-tracker-sync";
  schemaVersion: 2;
  documentId: string;
  updatedAt: string;
  updatedBy: string;
  maxSequence: number;
  targets: Record<string, SyncTargetRecordV2>;
  coverageRecords: Record<string, SyncCoverageRecordV2>;
  citationManifests: Record<string, CitationManifestV2>;
}
```

`documentId`, device IDs, document writers, and stamp writers are canonical RFC
UUIDs. Target and citation read-state conflicts compare `(sequence, deviceId)`.
Wall-clock timestamps are diagnostic and never decide those conflicts.

Each installation persists a machine-local observed Lamport sequence. A local
mutation uses:

```text
next = max(localObservedSequence, document.maxSequence) + 1
```

Applying a remote document advances the local observed sequence but never
copies another device's clock preference or machine identity. Safe-integer
exhaustion is action-required and cannot wrap or fall back to wall time.

## Citation-source coverage

`coverageRecords` stores the latest portable OpenAlex coverage assessment for
a paper path. Each record is bound to the normalized DOI that was assessed and
uses its own mutation stamp, so a DOI correction invalidates the old result and
concurrent devices converge by the same `(sequence, deviceId)` rule. Stable
states distinguish supported coverage, temporary unavailability (missing or
invalid DOI, or an OpenAlex DOI miss), and an item type excluded by the source.
OpenAlex DOI misses include a bounded next-recheck time.

Only stable coverage facts are portable. HTTP errors, authentication and rate
limits, retry counters, request text, and source-health diagnostics remain
machine-local. The current canonical validator requires the field. A dedicated
input-boundary adapter accepts exactly one deployed historical v2 encoding:
all original v2 fields are valid and `coverageRecords` alone is absent. Its
original text, JSON value, SHA-256 hash, envelope, and hosted row metadata are
still verified before it is normalized to an empty coverage map. Each device
rewrites only its own historical snapshot in current canonical form; it never
rewrites another device's row. Any other missing or unknown field fails closed.

## Citation history

Citation history is represented by manifests that reference immutable,
content-addressed chunks. Chunks retain exact OpenAlex work IDs, first-seen
timestamps, and read-state stamps. Exact IDs are required because a
probabilistic structure could hide a genuinely new citation.

The client canonicalizes chunk text, hashes that exact UTF-8 text with SHA-256,
and verifies row JSON, payload text, hash, document lineage, paper path, and
work count before accepting a chunk. A snapshot is not written until every
referenced chunk has been uploaded and verified.

## Hosted database contract

`supabase/baselines/citation_tracker_sync_v2.sql` creates only:

- `citation_tracker_accounts` for authoritative account lineage;
- `citation_tracker_devices` for display name, version, last-seen time, and
  retirement state;
- `citation_tracker_citation_chunks` for immutable exact citation history;
- `citation_tracker_snapshots` for one guarded snapshot per device.

Every table uses per-user RLS. Authenticated clients cannot directly mutate
chunks or snapshots. Guarded `SECURITY DEFINER` RPCs validate ownership,
lineage, canonical schema-2 payload text, hashes, size limits, generation, and
revision compare-and-swap. Snapshot changes are published to Supabase Realtime.

The baseline is for an empty project and contains no destructive migration.
`supabase/tests/v2_baseline_contract.sql` checks the required tables, RLS,
write revocations, RPC grants, the stable `SECURITY INVOKER` storage summary,
fixed schema version, and Realtime publication.

## Transaction and rollback

Manual, interval, and Realtime modes call the same guarded hosted transaction:

1. restore or refresh the authenticated session;
2. register the current machine-local device;
3. read and validate account lineage, active device rows, snapshots, and all
   referenced chunks;
4. deterministically merge the complete safe state in memory;
5. atomically apply Citation Tracker local preferences and observe the Lamport
   clock, rolling both back if any verified write fails;
6. upload missing immutable chunks;
7. write only this installation's snapshot through revision CAS;
8. verify the returned canonical row.

A process mutex prevents overlapping transactions inside one Zotero process.
Unchanged durable state is not rewritten. Local mutation upload notifications
are emitted only after the complete local state transaction succeeds.

## Size and maintenance policy

The serialized hosted snapshot has a 25 MiB hard limit. Developer diagnostics
measure bundle bytes, target/paper/work counts, and the largest citation
contributors. Pressure is reported at 70% and becomes critical at 90%; an
oversized write fails locally and at the RPC boundary.

Chunks are immutable and may be shared by multiple snapshots. Confirmed
maintenance deletes only chunks whose hash is absent from every retained
snapshot payload. A retired snapshot is eligible only when the current active
device has a newer snapshot in the same lineage, proving that the retired row
was available to its guarded merge. Anything uncertain is retained. Device
retirement is explicit, auditable, and idempotent; a device cannot silently
retire itself. Retired registry rows remain audit history. Physical device
deletion and automatic maintenance scheduling remain product work and must not
weaken exact citation or convergence guarantees.

Representative strict-v2 growth measurements and the explicit no-pruning
decision are recorded in
[`SYNC_STORAGE_GROWTH_POLICY.md`](SYNC_STORAGE_GROWTH_POLICY.md). Pressure
thresholds are diagnostics, not retention thresholds.

## Required invariants

- Merge results are independent of input order.
- Concurrent opposite mutations converge by Lamport sequence and UUID
  tie-breaker, not system clock.
- Restart never reduces or reuses the observed logical sequence.
- Each installation writes only its own device row.
- Account lineage cannot silently change after initialization.
- A failed or missing chunk cannot publish a referencing snapshot.
- Unknown, malformed, hash-mismatched, or schema-1 payloads fail closed.
- Sync application never changes the machine-local device ID.
- Plugin state never enters Zotero metadata, tags, notes, collections, or
  `zotero.sqlite`.
- Manual, interval, and Realtime modes use the same guarded transaction.

## Validation status and remaining work

Completed on two Windows devices on 2026-08-30:

- distinct device IDs and schema-2 database rows;
- bidirectional target propagation, including historical collection targets;
- different-target concurrent edits;
- Realtime propagation and restart catch-up.

The current product creates direct-paper targets only. Collection targets stay
in the canonical v2 contract solely for backward-compatible parsing, merge, and
tombstone handling; they are not a current monitoring feature.

Still required before production-readiness claims:

- same-target opposite-operation conflict and extended idle/no-op tests;
- offline/reconnect, token refresh/rejection, RLS denial, service outage,
  revision conflict, payload corruption, and write-verification failures;
- large-history pressure and maintenance behavior;
- device rename/retirement/cleanup product flow;
- deferred real macOS/Windows validation.
