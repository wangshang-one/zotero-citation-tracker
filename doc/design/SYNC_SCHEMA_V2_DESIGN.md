# Citation Tracker portable sync schema v2

The import reads the document and citation chunks below. See the [store protocol](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#sync-protocol) for the current service.

## Scope

Versions through 0.21.0 used this schema for snapshot synchronization. The current plugin reads local bundles during import.

The importer validates v2 bundles. It does not read the earlier shared file.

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
all the original fields are valid and `coverageRecords` alone is absent. The importer treats it
as an empty set. Any other missing or unknown field fails validation.

## Citation history

Citation history is represented by manifests that reference immutable,
content-addressed chunks. Chunks retain exact OpenAlex work IDs, first-seen
timestamps, and read-state stamps. Exact IDs are required because a
probabilistic structure could hide a genuinely new citation.

The bundle validator checks the content and hash of each referenced chunk.

For the hosted database contract through 0.21.0, see the [historical design](CROSS_DEVICE_SYNC_DESIGN.md).
