# Local state design

Extracted from [PRODUCT_BEHAVIOR_DESIGN.md](PRODUCT_BEHAVIOR_DESIGN.md) on 2026-11-10.
This document owns the following current behavior or acceptance sections;
extraction changes no implementation or recorded validation outcome.

The tracker store holds the state on each computer. See the [store plan](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#local-storage) and the [startup rules](ONE_STATE_DESIGN.md).

## Machine-local result cache

Citation checks can keep local result metadata separately from the store. Synchronization sends the citation facts recorded in the store. Opening a monitored paper reads its stored citations.

### Source-owned MCP read interface

The plugin publishes `addon.api.trackerRead` only after the existing
Tracker runtime has initialized. The contract is `tracker.read.api.v1`, with
record, detail and saved-relationship reads. Publishing the frozen handle does
not read state or cache files, start a service, grant access, migrate storage or
change citation/monitoring/sync data. Tracker remains independent of the MCP
companion. Shutdown removes and disposes the exact handle before its first
await; cleanup ownership is installed before ready notifications can reenter.

[trackerReadRuntime.ts](../../src/modules/trackerReadRuntime.ts) uses only the
open store’s projection and runtime epoch. The monitoring index publishes membership to
[trackerReadMonitoring.ts](../../src/modules/trackerReadMonitoring.ts). Remote reads
only peek at that copy: they never scan collections, hydrate items or rebuild the
business index. Configuration/library invalidation makes coverage unavailable
until business work produces a current snapshot. Hydration rechecks monitoring
revision after native I/O, so an old membership cannot acquire a fresh stamp.
Historical records then report unknown monitoring; the MCP envelope separately
reports unavailable monitoring coverage, including when no rows can be supplied.

[`trackerReadStore.ts`](../../src/modules/trackerReadStore.ts) reads summaries and pages persisted citation links. Detail metadata from the native cache is unavailable. A write or monitoring change invalidates an in-flight read. Each page holds at most 50 records.
Saved citation edges point from citing OpenAlex work to the tracked seed, retain
the separate Zotero item identity and per-item unread state, and do not invent a
discovery timestamp. Coverage is collected history, not the complete network.
References and transient map expansions are not persisted in this store and
return unavailable. Reads never invoke RelationshipService or network completion.
The companion owns native inventory association, caller authentication,
contract/capability consent, opaque cursors, deadlines and shared concurrency.
Source publication alone is not an authentication boundary against privileged
local plugins. The new companion contract 4, bridge 3 and schema4 approval are
separate from old generated approvals; the default synthetic CLI does not enable
them. Tracker preferences add only read-interface status and a compatible local
MCP settings jump. They do not copy service, pairing or authorization controls,
read business state, or start the service. Missing/disabled/incompatible companions
leave the jump disabled; repeated pane loads dispose the previous controller.

## Item citation identity and migration

The library path and item key identify a monitored paper. Its seed identifies the work whose citations were checked. Read marks apply to the citing work across lists. Startup upgrades earlier store schemas.

Coverage records the DOI and work found by the latest accepted lookup. If
coverage already confirms the current DOI for the list's seed, a lookup that
finds a different record fails and keeps that coverage. Otherwise the lookup
can record a different work from the seed. It changes coverage alone, keeping
the seed, start, last check, citations and read marks. A Zotero item duplicated
with the same DOI has a new key and can have its own list.

The lookup tests the current DOI and the stored binding when the store admits
its write. At check admission, coverage that now points to a different work
from the list also prevents a fetched citation result from being recorded.

## Local state storage runtime

Startup looks for the receipt and the store before it can create an empty database. See [the start](ONE_STATE_DESIGN.md) for missing files, access errors and signs of an earlier installation.
