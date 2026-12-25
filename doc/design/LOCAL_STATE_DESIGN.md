# Local state design

Extracted from [PRODUCT_BEHAVIOR_DESIGN.md](PRODUCT_BEHAVIOR_DESIGN.md) on 2026-11-10.
This document owns the following current behavior or acceptance sections;
extraction changes no implementation or recorded validation outcome.

Every build now keeps the state in the tracker store
([plan](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#local-storage)). The two sections on item
citation identity and on the local state storage runtime describe the state of versions up to
0.21.0, which the first start of the new version takes over; the canonical v2 state named
elsewhere here is that state too.

## Machine-local result cache

Each successful citation check also writes a validated, atomic, machine-local
result cache after the canonical citation commit. It is excluded from Supabase
v2 and Zotero metadata and can never block monitoring. Notification actions
reuse it only when its timestamp and Zotero target exactly match current
canonical citation state. A directly monitored paper can reopen current
details from those actions without another OpenAlex request. Citations Center
selection never performs citation discovery or changes canonical citation
state. When synchronized state has no matching local detail cache, the center
reuses any stale local metadata and fetches only missing metadata for the exact
OpenAlex work IDs already recorded in canonical v2 state. That display-only
restoration preserves baseline, unread, totals, and last-checked timestamps;
the explicit Check Now action remains the only full citation refresh. Changing
selection or closing the window cancels stale restoration or refresh work;
progress, failure, cancellation, and retry stay in the right pane.

### Source-owned MCP read interface

The unreleased source publishes `addon.api.trackerRead` only after the existing
Tracker runtime has initialized. The contract is `tracker.read.api.v1`, with
record, detail and saved-relationship reads. Publishing the frozen handle does
not read state or cache files, start a service, grant access, migrate storage or
change citation/monitoring/sync data. Tracker remains independent of the MCP
companion. Shutdown removes and disposes the exact handle before its first
await; cleanup ownership is installed before ready notifications can reenter.

[trackerReadRuntime.ts](../../src/modules/trackerReadRuntime.ts) uses only the
already-open local state's immutable memory snapshot and runtime epoch. It never
starts storage or reads preference fallbacks. The effective-monitoring business
index publishes a bounded private copy of item identities and membership into
[trackerReadMonitoring.ts](../../src/modules/trackerReadMonitoring.ts). Remote reads
only peek at that copy: they never scan collections, hydrate items or rebuild the
business index. Configuration/library invalidation makes coverage unavailable
until business work produces a current snapshot. Hydration rechecks monitoring
revision after native I/O, so an old membership cannot acquire a fresh stamp.
Historical records then report unknown monitoring; the MCP envelope separately
reports unavailable monitoring coverage, including when no rows can be supplied.

[TrackerReadFacade](../../src/modules/trackerReadFacade.ts) strictly parses citation
state, retains a private summary index and copies only selected summaries. It
includes historical unmonitored records and known uninitialized monitored items.
Corruption and pending/unbound recovery fail explicitly. Runtime, state,
monitoring and cache revisions invalidate continuation and in-flight output.
Cache producers advance a passive counter around writes, including failures and
overlapping writes; reads do not manufacture business revisions.

Record lists do not open caches. Details use
[trackerReadNativeCache.ts](../../src/modules/trackerReadNativeCache.ts), which only
stats and reads exact generated item/seed filenames in the existing result-cache
directory. It creates nothing, checks size before bounded reads, and rechecks
size, native modification/creation times, source revisions, target and check time.
Missing, corrupt, unavailable, stale and mismatched caches remain distinct; stale
or mismatched text is not returned. This does not promise atomic snapshots
against arbitrary external file modification by the same account.

Saved citation edges point from citing OpenAlex work to the tracked seed, retain
the separate Zotero item identity and per-item unread state, and do not invent a
discovery timestamp. Coverage is collected history, not the complete network.
References and transient map expansions are not persisted in this store and
return unavailable. Reads never invoke RelationshipService or network completion.
The existing 25 MiB state ceiling, 1 MiB cache-read ceiling and at most 50 rows per
page are safeguards, further limited by the center's whole-response budget;
initial validation still processes the bounded component and is not a capacity
claim. The dormant `SyntheticTrackerReadFacade` wrapper retains its generated-only
guard for the older contract and fixtures.

The companion owns native inventory association, caller authentication,
contract/capability consent, opaque cursors, deadlines and shared concurrency.
Source publication alone is not an authentication boundary against privileged
local plugins. The new companion contract 4, bridge 3 and schema4 approval are
separate from old generated approvals; the default synthetic CLI does not enable
them. Tracker preferences add only read-interface status and a compatible local
MCP settings jump. They do not copy service, pairing or authorization controls,
read business state, or start the service. Missing/disabled/incompatible companions
leave the jump disabled; repeated pane loads dispose the previous controller.

The source modules and product startup/shutdown hooks are implemented and built.
Both API lifetime and per-read cancellation use createZoteroAbortController, since
the bootstrap sandbox may lack the browser constructor. Earlier native fixtures
use the exact API/cache/UI helpers with generated state. The integrated local
delivery also runs the actual production XPI in fresh generated profiles, covering
startup/storage initialization, an empty read snapshot, disable/reload and host
restarts with the companion. Populated production caches, historical migrations,
live monitoring/network producers and daily-library behavior remain outside that
acceptance. Current scoped validation belongs to
[Unreleased](../../CHANGELOG.md#unreleased).

## Item citation identity and migration

Local citation component v2 keys `items` by `(libraryID, itemKey)` through
`citationStateItemIdentity`; the OpenAlex seed is a binding, not the primary
key. Two Zotero items referring to the same work retain independent baselines,
check times and known/unread sets. An explicit Mark as Read removes that citing
work from every current item's unread set in one serialized local/canonical
transaction and invalidates all affected views. Future newly discovered
relationships remain eligible to alert; an old button action whose origin is
already read is a no-op. One item in several
collections still has one history. Changing or merging Zotero metadata is not
a plugin-state storage mechanism, and histories are not automatically merged
across item keys or rebound to a different seed.

Persistent check/read operations carry the item identity and expected seed.
They enter the mutation queue before reading state, reject conflicting bindings,
and retain read changes made while a network request was in flight. Temporary
results without an item identity cannot mutate persistent citation history.
The result cache is partitioned by item and seed and verified against the target
and check time; a cache miss or refresh failure cannot erase committed read state.
See [citation state](../../src/modules/citationState.ts) and
[cache matching](../../src/modules/citationResultCache.ts).

The citation-component upgrade is separate from preference-to-generation
migration and from the hosted schema version. Bound v1 history is mapped to
items; unbound history remains in local `unboundLegacySeeds` without guessed
ownership. Duplicate bindings and inconsistent local/canonical histories are
rejected. The upgrade verifies a separate raw-source backup and commits through
the local transaction with a revision guard. It does not manufacture user
mutations or recover history absent from all retained sources.

When existing canonical history requires recovery, local `recoveryPending`
survives restart and blocks citation writes/automatic checks until successful
manual hosted recovery. New local-only data does not require hosted recovery.
The field is local, not a cloud-protocol addition. Implementation and regression
scope are in [item state](../../src/modules/itemCitationState.ts),
[upgrade reconciliation](../../src/modules/itemCitationUpgrade.ts),
[migration transaction](../../src/modules/itemCitationMigration.ts) and
[migration fixtures](../../test/itemCitationMigration.test.ts). Hosted mapping and
unbound-state preservation belong to
[the sync design](CROSS_DEVICE_SYNC_DESIGN.md#conflict-and-identity-rules);
real-device acceptance belongs to
[the cross-device checklist](../validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md#shared-work-item-isolation).

## Local state storage runtime

Production startup migrates and owns
the file-backed local state runtime before business services start. Native Windows probes,
the access inventory, performance gates and unresolved host/capacity validation
are recorded in [artifacts/local-state-stage-a/REPORT.md](../../artifacts/local-state-stage-a/REPORT.md).
The follow-up [worker probe](../../artifacts/local-state-worker/REPORT.md) reuses the
strict v2 validators. Exact-byte readback avoids repeated outer JSON parsing;
the production canonical parser now releases its private original chunks as
validated replacements become ready, without consuming caller-owned objects.
The worker report owns the heap attribution and exploratory generation timings;
those historical measurements do not establish repeatable p95 or lifecycle
acceptance. The production worker bundle, strict generation
schema/IO, serialized no-op store, exact readback, and conflict-safe one-time
importer are connected to the runtime. The importer persists and verifies a separate
seven-component raw-source backup before publishing generation 1, rechecks the
legacy source before commit, and clears only exact matching user values after a
strict reload. An owned runtime composes migration, worker, store transactions,
and idempotent shutdown. All business mutations enter one queue before reading
state, canonical updates and logical-clock advances are prepared inside the
file transaction, and stale hosted apply plans are rejected. The current and
previous verified generations are retained; older generations are removed only
after the new pointer commits. A verified previous pointer is offered when the
current state is damaged or missing, but its revision and commit time are shown
and the pointer is replaced only after the user explicitly chooses Restore
Previous. Monitoring and synchronization remain stopped before that choice.
The seven old preference defaults and the canonical-to-preference startup
repair path are removed. Only the isolated one-time import reader/cleanup and
test fallback can access those legacy keys. Production builds remove the test
branch and fail a bundle audit if old preference verification or rollback code
remains.
Recovery now distinguishes verified structural/integrity damage from worker,
permission, and future-format failures: transient failures and unsupported
storage versions stop without rewriting the current pointer. A missing current
pointer with generation or migration traces is treated as recovery-required,
and unreferenced canonical candidate generations are removed only after the
current and retained previous state have been verified. The historical
`citationTrackerMonitoring` SyncedSettings import is isolated in its own
backup-first, idempotent startup importer and no longer runs from monitoring
business initialization. Startup failures present a localized Retry/Cancel
dialog and preserve the original files. The preferences pane separately reports
the total local state/backup files, available profile disk space, and the next
cloud snapshot budget.
