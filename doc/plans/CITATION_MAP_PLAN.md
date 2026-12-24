# Citations Map interaction and graph scope

## Purpose and decisions

The user accepted local collections plus real citation relationships as the
foundation and at first requested a Citations Map window separate from
Citations Center; on 2026-09-23 the Map became a view of the Citations &
References Center ([merge record](../archive/MAP_MERGE_PLAN.md)), and the collection
scope was withdrawn with it. This document still owns the graph's semantics,
data boundaries and acceptance; its window, routing, handoff and collection
passages describe the pre-merge design and are historical.
It does not describe shipped behavior or authorize implementation.
The 2026-09-28 multi-hop direction supersedes the explicit-only depth and
display-only depth-filter proposals under "Controlled expansion and levels"
and "Scope, filters and display" below: choosing Level N should read the
whole same-direction frontier, while promoted secondary/tertiary cores grow
local branches. Only First Core centres the publication-year rings. Those
earlier proposals remain here as history; the current design is
[below](#multi-hop-year-map-redesign), and what is open of it is `map-details` in the
[roadmap](../../ROADMAP.md#map-details).
The [References Center plan](REFERENCE_CENTER_PLAN.md) owns the companion direct-
reference list, built before the graph UI using the shared relationship service below.
The [UI plan](CITATION_MAP_UI_PLAN.md) owns window layout, controls, visual encoding,
node details and navigation presentation. The [roadmap](../../ROADMAP.md) says
what remains. Similarity/recommendation graphs are outside the first
scope; PDF retrieval changes have been withdrawn from the development plan.

## Multi-hop year-map redesign

This section is the current plan for the user-decided redesign. The older
explicit-only expansion and display-only depth proposals below explain the
initial Map and do not govern this change. This redesign is partially
implemented. The first code round covers controls, sequential reads,
core promotion, ring reflow and bounded drawing; native visual/performance
acceptance and the remaining interaction details are open. The [UI plan](CITATION_MAP_UI_PLAN.md#multi-hop-controls-and-layout)
owns its controls and layout; the [product design](../design/CITATION_MAP_DESIGN.md#map-views-and-reads)
describes the current runtime.

### Scope and core ownership

- One paper and one direction own each Map session. Its First Core is the sole
  graph root and the sole centre of the publication-year rings. Set as First
  Core on B opens/reuses B's session in the same References or Citations Map
  direction; A is no longer pinned and appears only if it belongs to B's
  actual network. The new session starts at Level 1 with Year All and no
  promoted cores. The prior session retains its own accepted graph and view
  state while capacity permits; changing First Core never edits Zotero items.
- Level N means a target of N same-direction exploration hops from First
  Core. Level 1 is the base neighborhood. Raising the target to N schedules
  every known source at depth below N for its same-direction one-hop read,
  not merely a display projection. New works enter by accepted expansion
  provenance; a citation cross-link alone never admits a work or shortens its
  depth. Lowering Level cancels unstarted automatic work, pauses the active
  automatic read safely, and hides nodes required only above the new target;
  accepted facts remain reusable. A later raise resumes incomplete work.
- Set as Second Core promotes a direct first-hop B of First Core A, keeps A
  fixed and explicitly requests B's one-hop neighborhood in the current Map
  direction even when Level remains 1. Set as Third Core requires a work C
  admitted through B's neighborhood; an arbitrary sibling of B is not a
  third core. Promotion order is the A -> B -> C exploration chain, not an
  assertion about citation-arrow direction. Repeated canonical IDs and a
  cycle back to an earlier core are ineligible. The initial UI supports up
  to Third Core; the model should not require a hard-coded third-hop limit.
  Promoted branches beyond the global Level remain visible as explicit local
  exceptions, named beside the Level control.
- A promotion reuses a completed or pending source/direction operation. When
  Level already requires B, promotion changes its visual role and priority,
  not its ownership or read count. Removing Second Core removes it and later
  promoted cores; removing Third Core removes Third alone. A branch remains
  in scope while the Level target or another enabled provenance path requires
  it. Removing a core never deletes retained facts or a shared work still
  supported by another path.

### Automatic frontier and completeness

- Reconcile one breadth-first frontier at a time. Within a frontier, enqueue
  each canonical source/direction once, including works shared by several
  branches. Accepted partial pages may appear immediately, but a deeper
  automatic frontier starts only after the preceding frontier is classified.
  Explicitly promoted branches may take priority without duplicating jobs;
  the shared relationship queue still serves other Map/References windows,
  and bulk exploration must not starve separate citation monitoring traffic.
- Keep separate target Level, highest fully classified Level, active source,
  queued source count, completed source count, and per-source phase. A level
  is fully loaded only when every required source has a complete supported
  neighborhood. Failed, paused, rate-limited or unavailable sources make it
  partial/unknown, never empty or complete. OpenAlex's known references and
  citing pages are not a claim to reconstruct every real-world citation.
  Show the accepted graph throughout and offer Continue/Retry for the affected
  work. A completion count refers to unique works, not branch appearances.
- A direct promotion while automatic reading is active raises that job's
  priority after the current safe request boundary; it must not restart a
  successful read or silently cancel the rest of the frontier. Changing
  direction, First Core or disposing the view invalidates late replies.
  Refresh reconciles the base then still-required automatic and promoted
  branches with staged replacement, preserving the last accepted view on
  failure. If a refreshed path no longer supports a promoted core, demote it
  and downstream cores with an explanation, not an implicit recenter.
- Apply the shared retained-data/request budgets before admitting a batch.
  Level N is a requested target, not a promise of unlimited downloading or
  rendering. Capacity pause retains accepted work and names the affected
  limit; it must never report a partial graph as all N levels complete.
  Rendering may use an explicitly labelled overview/focus projection, but
  cannot silently drop citation facts from the underlying graph. Measure
  native-window latency and memory before changing provisional guards.

### Filtering and identity

- Year and Level are separate controls. Year All is the default; Recent 3,
  5 and 10 calendar years include the current year (for example, Recent 3
  in 2026 covers 2024-2026). Year filters the display, not the data fetch
  target or retained graph. Ordinary out-of-range and undated works are
  hidden under a recent-year choice. First/promoted cores needed to understand
  the active path remain as muted, labelled context even when out of range;
  otherwise a visible node whose source is hidden names that source in its
  card. No fabricated shortcut citation edge crosses a hidden work. Expose
  loaded, visible and year-hidden counts separately.
- A canonical work appears once in the graph even when several neighborhoods
  admit it. Store all accepted provenance paths independently from the one
  stable layout anchor chosen for that work. Selected relation edges remain
  directed citing -> referenced, whether this is a Citations or References
  Map. Promoted-core membership and ordinary selection do not rewrite
  citation evidence, monitoring state, Zotero metadata or hosted sync.

### Implementation and acceptance order

1. Correct and test the existing year-ring reflow independently: when a new
   year or denser ring changes radii, old and manually dragged nodes remain
   on their own rings without a camera reset.
2. Add model tests for automatic and promoted ownership, shared descendants,
   cycles, demotion, lower/raise Level and refresh. Keep the existing pure
   graph and per-source read contracts intact while adding target/core state.
3. Add a bounded frontier scheduler above the current one-active-operation
   session. Test prioritization, deduplication, pause/continue, failure,
   unavailable lists, stale replies, cross-window queue fairness and retained
   capacity. Do not implement Level N as parallel calls to `expand()`.
4. Implement the [UI plan](CITATION_MAP_UI_PLAN.md#multi-hop-controls-and-layout):
   toolbar and card actions, one-root lobe placement, local branch emphasis,
   large-graph fallback, keyboard/focus behavior and localization.
5. Run focused model/session/layout/SVG regressions, the full relevant
   suite, typecheck, lint and build, then review a local XPI in Zotero in
   light/dark themes and a narrow window. Check the shared A/B -> D fixture,
   a cycle, incomplete citing pages, unavailable references, 200+ nodes,
   drag/zoom during arrival, First Core switching and third-core removal.
   Record measured capacity and native visual results; do not infer either
   from synthetic tests alone.

## Scope before layout

An arrow always means **citing work -> referenced work**, in every view.
Graph distance, publication year, local membership and visual position are
different properties; none should silently stand in for another.

For a selected paper A, define two base views:

| View            | Base node set                                                 | Edges shown                                                  |
| --------------- | ------------------------------------------------------------- | ------------------------------------------------------------ |
| References of A | A plus all known direct references of A                       | Every retrieved citation whose two endpoints are in that set |
| Citing A        | A plus all known works directly citing A                      | Every retrieved citation whose two endpoints are in that set |
| Collection      | Unique works corresponding to the selected collection's items | Every retrieved citation whose two endpoints are in that set |

The paper base view is the user's level-one map: A is level zero, and the
direct neighborhood is level one. If A cites B, C and D, also show B -> C or
D -> B when known, but do not insert E merely because B cites E. Filling in
within-scope edges does not expand the node set. In the citing view, B -> A and
C -> A remain directed toward A; switching views never reverses arrow meaning.

Collection scope needs an explicit Include subcollections control, default off,
and a displayed item count. External neighbors are not inserted until expansion.
An unresolved local item stays visible as an unresolved node; no guessed edges.
A collection is a scope, never a fabricated citing paper or a citation edge.
Seed enumeration includes non-deleted regular bibliographic items, excluding
standalone notes and attachments; child attachments do not become extra papers.
Report source item count separately from unique work count after identity merging.
Collection seeds have exploration depth zero; their explicit neighbors start at
one. A collection map has no artificial central paper.

## Controlled expansion and levels

Selecting a node never fetches an unbounded neighborhood. Its detail card offers
Expand references and Expand citing works; the action matching the current paper
view is primary, while the opposite direction is available explicitly. Each
action adds one hop from that selected node, then fills known edges within the
new visible scope. It does not expand every node at the new level automatically.

Keep an expansion record containing source node, direction and returned IDs.
The base set remains pinned. A new node's displayed level is its minimum number
of accepted expansion steps from the seeds, including the base neighborhood
step. This is exploration depth, not shortest directed citation distance: mixed
directions and cross-links would make that label misleading. A node reached
through multiple expansions appears once and can have multiple provenance paths.
Levels are derived from expansion provenance, never from screen position or
ordinary cross-links. Loading more base neighbors can promote an already
expanded node to level one without duplicating it.

Show Base map / Expanded map with removable expansion chips such as
"B: references" and a Reset to base action. Collapse removes that expansion and
dependent expansions with no surviving route from the base. Preserve base nodes
and nodes still supported by another expansion; recompute levels from surviving
provenance. Collapse changes only the view, never Zotero items or cached facts.
Compute retention by traversing enabled expansion records outward from the base,
not by counting remaining incoming links: a disconnected cycle must not keep
itself alive. An ordinary citation cross-link is not an expansion record.
Repeating the same node/direction expansion continues an incomplete operation or
reuses its completed result. It does not add a second ownership record or reset
the graph. Collapsed/cancelled operations cannot reinsert nodes through late replies.

Changing the center to B is a separate Use as center action, not expansion.
Keep a Back action restoring the prior root, mode, expansions, selection and
viewport. References and Citing views retain separate in-window view state.
Switching modes invalidates late UI responses from the previous request.
Use as center retains the current paper direction; from collection scope it
opens the new paper view in References mode. Returning restores the former
collection or paper view. Explicit mode controls change this same window, even
if another window already shows that root/direction. Do not merge windows or
transfer focus as a side effect of an in-window mode change. Independent session
IDs permit matching roots; external entry matches the current root only (the
2026-09-22 single-window decision removed direction from the reuse key), chooses
the most recently focused match and switches its mode in place when the entry
names the other direction.

Cancel loading stops an operation while preserving its accepted members and
expansion record. Collapse removes exploration ownership as described above;
it is not another name for cancellation. A completed expansion returning no new
nodes can still add edges or another provenance route to existing nodes. Report
zero newly added works without treating that successful query as an error.

## Scope, filters and display

Keep three separate concepts:

| Layer             | Meaning                                           | Example operation                                         |
| ----------------- | ------------------------------------------------- | --------------------------------------------------------- |
| Exploration scope | Base nodes plus explicitly expanded neighborhoods | Expand B's references                                     |
| View filter       | Which loaded nodes/edges are eligible for display | Only locally matched works; year range; exploration depth |
| Presentation      | Layout, labels, zoom and highlighted connections  | Fit view; highlight selected node's connections           |

Filtering must not erase scope, cached facts or expansion ownership. Clearing a
filter restores the previous nodes and positions without refetching known facts.
Depth is a display cap over loaded expansions, not a command to recursively
fetch every paper to that depth. Reset to base removes expansion scope but keeps
filters and visibly reports them; Clear filters is a separate action.

Keep the paper root visible as a context anchor when it fails a filter, labelled
as such. Do not retain every collection seed as an exception, or filtering a
collection would be ineffective. Show isolated in-scope papers; zero displayed
edges can result from filtering or missing data and does not imply irrelevance.
Never draw shortcut edges across hidden nodes. Ordinary display filters do not
change expansion levels; the list and canvas use the same eligibility rules.

Search initially highlights matches among loaded works and locates a selected
result; it does not query the entire literature or silently change scope.
Show separate scope-loaded, filter-visible and canvas-displayed counts when they
differ. Dense-edge presentation can offer Selected node connections, but label
that mode and the hidden-edge count; All known connections remains available
within measured rendering limits. Do not silently drop edges to make a tidy graph.

## UI contract boundary

The [UI plan](CITATION_MAP_UI_PLAN.md) maps these graph rules onto the independent
window. Node selection only reveals details; explicit actions expand, change
center or navigate Zotero. UI changes must preserve the scope/filter separation
and window-owned state above. Detailed control behavior has one owner in that
plan; there is no separate copy of its screen specification here.

## Refresh and local changes

Use explicit Refresh graph for external citation data. Show the last successful
retrieval time and preserve the current layout/selection where identities survive.
Track success independently for each neighborhood/reference list. A successfully
refetched complete list can replace its previous facts, including removals; a
failed or partial refresh must not erase the last complete result or label a
mixture of old and new data as current and complete. Removed selections close
with an explanation; refresh failure keeps the existing graph usable.

When a displayed relationship snapshot already exists, stage its replacement
ID list separately and publish membership only after that list completes. Do not
preview new members inside the old list while retaining its removed members.
Metadata hydration is independent: a complete replacement ID list can commit
with missing-metadata placeholders. Initial loads and new expansions still
publish partial batches immediately because they have no older view to replace.
Continue resumes the current operation; Refresh begins a replacement revision.
Cancelled/failed staging can be continued or retried without changing displayed
membership. Report progress and keep the older snapshot's source time until commit.

Refresh first reconciles the base neighborhood, then refreshes still-reachable
enabled expansions and their in-scope reference data. Apply each complete
replacement as one model update, recomputing ownership before removing nodes.
Do not reset to base or recreate an expansion the user collapsed during refresh.
Within a view, the same source/direction has one current operation revision; a repeated action
focuses its progress rather than launching a competing replacement. Root/mode
changes supersede the refresh; filters, selection and navigation remain usable.

Freeze collection seed membership for a graph view until an explicit scope
refresh. Local item/collection notifications update location badges and navigation
targets, and indicate when the collection's seed set has changed. They do not
unexpectedly add/remove graph nodes during reading. A removed seed can thus remain
in the viewed snapshot while its card accurately reports its current membership.
Include subcollections changes rebuild scope explicitly; keep the old view usable
if rebuilding fails. Do not keep deleted local objects as valid navigation targets.

Initial view/history is window-local. Rebuildable citation caching is separate
from view persistence and is bounded; first-stage behavior does not require a
new hosted synchronization format or a persistent saved-map feature.

## Data loading and completeness

OpenAlex provides [references and incoming citations](https://help.openalex.org/how-to/api-recipes/),
but [reference coverage can be incomplete](https://help.openalex.org/data/works/citations/).
All means all retrievable works in the requested scope, not a claim to have
reconstructed the paper's complete printed bibliography.

Resolve the base neighborhood first. Fetch each in-scope work's reference IDs
in batches and intersect them with the in-scope ID set to form within-scope
edges. Do not fetch all of every neighbor's citing works to discover these
edges. Known IDs with unavailable metadata can remain placeholder nodes.

Track neighborhood completeness separately from within-scope-edge hydration.
Distinguish loading, cancelled/partial, failed, unknown and complete-for-source.
Show counts such as "120 of 640 works loaded" and "relationships still loading";
the seed's cited-by count is not a guaranteed exact pagination result total.

Load progressively with an explicit Continue/load remaining action for large
neighborhoods. Do not silently substitute a top-cited sample for All. A rendering
budget may require filtering or list-only inspection at large sizes, with the
omission clearly displayed. Determine budgets by measurement before implementation
claims; a small example does not establish whole-library scalability.
Continue expands the current incomplete result batch; Cancel stops loading while
keeping already obtained data. Retry addresses failed batches rather than
restarting successful work. A rate limit pauses network loading with a clear
resume state; zoom, selection, local navigation and filtering remain usable.

Map-specific data queries/cache must not enlarge every monitoring response.
Share rate-limit/account budgets and avoid starving citation monitoring; closing
a Map cancels its work without cancelling another window's independent request.
Cache citation facts separately from per-window scope/positions and local DOI
membership. These derived data do not enter monitored baselines, unread state,
original metadata or hosted sync. Opening nodes never marks citations read.

## Data and module boundaries

These are proposed responsibilities within the feature, not separate document
requirements or final source filenames:

- Shared data adapter: OpenAlex lookup, reference/citing pages, request budgets and
  cancellation. Return source/completeness/freshness with data, not only arrays.
- Graph model: unique works and directed edges; base sets, expansion provenance,
  collapse and display eligibility. Keep identity and scope decisions out of the
  layout/rendering code.
- Local resolver: attach zero or more Zotero item instances and their current
  locations to a graph work. Use confirmed OpenAlex IDs/normalized DOI mappings;
  unresolved local seeds retain distinct local identities. Similar titles do not
  justify merging conflicting records or different publication versions.
- Window session: root/mode, expansions, filters, selected work, viewport and
  in-memory back history. Own asynchronous result application so stale work
  cannot change another target/window.
- Presentation: graph/list/detail views from the model and session, using the
  [UI plan](CITATION_MAP_UI_PLAN.md). A work is one node, not one node per local
  collection. Node clicks dispatch explicit actions rather than write library
  data directly.

Keep these contracts here until implementation demonstrates a need for a separate
technical design. Cache schemas and API fields can be specified in this section;
do not create an independent API, database or algorithm document for each module.

### Shared relationship service

This plan currently owns the shared data contracts for References Center and Map:
work/reference snapshots, source completeness, identity, fact-cache lifecycle and
request ownership. References Center links here rather than maintaining a second
version. Graph scope, expansion provenance and positions stay Map-specific;
References Center — since 2026-09-23 the References View of the Citations &
References Center — keeps its targets, list filters and reading state in that
window's controller.

Expose consumer-oriented reads: resolve a work, obtain its reference-ID snapshot,
hydrate work metadata in batches, and load a page of citing works. Metadata and
reference-list field profiles are separate, so listing A's references does not
fetch B/C/D's reference lists merely because Map may later need them. Both
consumers can reuse completed facts and local matching without sharing view state.
The service is plugin-owned, not owned by the first window that opens it.
Required field profiles are satisfied by field availability, not just by a matching
work ID. A cached metadata-only work does not prove an empty reference list or
satisfy graph hydration. Richer snapshots can supply a compatible metadata subset
without another request; retain each reference snapshot's own source revision.
Cross-window navigation uses the [Reference/Map handoff contract](REFERENCE_CENTER_PLAN.md#map-handoff-contract):
sharing a source snapshot does not share a view, change an existing destination's
scope, or transfer an in-flight operation. Mode is part of paper-window matching.

Existing Citations Center can keep its complete-fetch adapter and monitoring cache.
Do not migrate its transactions to graph/list read semantics as a prerequisite.
Shared quota/error admission is the narrow transport integration point; changing
it requires regression checks for existing monitoring and cancellation behavior.

### Local identity changes

For the new consumers, a local item handle and a confirmed remote work identity
are distinct. A title/venue edit may update local display metadata without changing
reference facts. A DOI or confirmed identity change invalidates pending resolution
and the old local-to-remote association; compare the captured identifier revision
before accepting late results, not just the unchanged `(libraryID, itemKey)`.

References Center keeps any retained results labelled with their previous source
identity and offers Reload Source for the changed local target. Map retains its
remote scientific graph, recomputes local membership and marks changed origin
context as stale; it does not silently re-center or relabel the old graph as the
new work. Keep valid navigation to the local item distinguishable from a claim
that it is still a copy of the old remote work. Deleted/inaccessible origin items
lose usable navigation; remote facts can remain inspectable. Source snapshots
are never written back into local bibliographic metadata.

### Reuse boundaries

Source review establishes the following starting points, not a completed integration:

| Existing capability           | Proposed reuse and required boundary                                                                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `openalex.ts` transport       | Reuse authentication, error classification, retries and cancellation through a narrow read API. Add Map-specific selected fields; do not enlarge monitoring DTOs.                     |
| `getCitingWorks`              | Currently accumulates every page and reports progress counts. Add a page-returning path for Map; preserve the existing monitoring caller's complete-result contract.                  |
| `citationResultCache.ts`      | Contains monitoring target, check time and citing results. Never write partial Map loads into it. Initial Map loading does not depend on interpreting this cache as a graph snapshot. |
| `citationLibrary.ts`          | Reuse DOI matching and invalidation for location overlays. Enumerate selected local seeds separately so DOI-less items remain represented.                                            |
| Local navigation              | Reuse stable item/location resolution and revalidation at action time, including duplicate items and multiple libraries.                                                              |
| `citationCheckCoordinator.ts` | Serializes monitoring transactions by target; it is not an HTTP scheduler and must not guard graph browsing.                                                                          |

### Minimal data contracts

Keep source facts, exploration ownership and display state separate:

| Record                 | Minimum information                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Work                   | Canonical OpenAlex work ID when resolved; otherwise a namespaced local `(libraryID, itemKey)` identity. Optional title/DOI/year and explicit metadata availability. |
| Local location overlay | Zero or more currently resolved Zotero items and collections; matching status distinguishes confirmed absence from unresolved identity.                             |
| Reference snapshot     | Source work ID, referenced IDs, retrieval time, revision and availability/completeness. Missing field or failed lookup is not an empty reference list.              |
| Neighborhood operation | Source, direction, accepted IDs, next cursor or pending ID batches, source-reported total if available, progress/error state and request revision.                  |
| Citation edge          | Ordered `(citingID, referencedID)` key and supporting source evidence; multiple observations produce one displayed edge.                                            |
| Expansion              | Source, direction and accepted member IDs, independently of ordinary citation edges. Retention follows the provenance rules above.                                  |
| Window view            | Base scope, active expansions, filters, selection, positions, viewport, history and operation ownership tokens.                                                     |

Identity reconciliation must migrate selection, positions and expansion ownership
when a local placeholder resolves to an existing OpenAlex node. Conflicting
stable identifiers remain unresolved rather than silently merging distinct works.
Ordinary differences in title punctuation, capitalization or formatting do not
invalidate a confirmed identifier match. Title similarity alone never proves one.
Different local copies can attach to one confirmed work without losing their locations.

A local seed's item identity already proves its local membership and permits
navigation even when its OpenAlex identity is unresolved. Separate remote
resolution from local matching status. Start with normalized DOI lookup and
already confirmed OpenAlex identities; automatic title-search matching and
manual reconciliation tools are outside the initial scope. Keep local seed
metadata for display when remote fields are unavailable, with source attribution;
never write remote graph metadata back into Zotero items.

### Load pipeline

1. Snapshot the requested local seeds or resolve the selected paper. Render known
   metadata immediately; unknown fields remain unknown rather than fabricated.
2. References mode reads A's `referenced_works`; Citing mode requests one incoming
   citation page at a time. A successful citing page already supports its B -> A
   edges. Collection mode begins with its frozen local seed set.
3. Hydrate accepted in-scope IDs in bounded batches with Map-specific metadata
   and `referenced_works`. Intersect each reference list with the scope ID set.
   Maintain an adjacency index; no pairwise HTTP lookup for every node pair.
   When scope grows, intersect retained facts again to reveal newly eligible edges.
4. Publish validated batches to the owning session, then update graph/list/detail
   together. Metadata hydration failure does not discard known nodes or citation
   evidence. Record omitted IDs from batch responses as unresolved, not deleted.
5. Continue resumes pending work; retry targets failed batches. Explicit refresh
   follows the [snapshot replacement rule](#refresh-and-local-changes), keeping
   staged membership separate from the displayed result. Do not wait for all
   metadata fields before accepting a complete relationship-ID snapshot.

Completeness means completion of the requested source operation, not complete
coverage of the scholarly literature. Incoming pages and outgoing reference
snapshots can disagree or come from different times. Keep their provenance;
replacing one snapshot removes only its support for an edge, and does not erase
independent evidence. A failed fetch provides no evidence that a citation vanished.
Here, independent evidence means snapshots accepted by this view, not the union
of everything ever cached. Superseded revisions of the same source operation
stop contributing. If an older independent snapshot still supports an edge,
retain its time/provenance and keep that relation visibly stale until reconciled;
do not label it newly confirmed by the successful refresh of a different source.
Deduplicate page members by canonical work ID and reject repeated cursors. A
retrieval revision groups our requests; it does not imply OpenAlex provides an
atomic database snapshot across pages. Preserve observed totals and timestamps
without requiring a changing source count to equal the final unique-node count.

### Cache, cancellation and lifecycle

Start with a bounded, plugin-owned **in-memory fact cache** shared by References Center and Map,
with no new database, disk format or hosted-sync fields. Cache work/reference
facts by canonical identity and field profile, and neighborhood pages by source,
direction, query profile, cursor and retrieval revision. Never mix pages from
different refresh revisions and label them one complete result. Freshness is
visible and explicit refresh can bypass cached data.

Use record/size limits with eviction of reusable cache entries; active windows
own their accepted snapshots, so eviction cannot remove displayed nodes. Bound
window history as well, disclosing when an older view is no longer retained.
Cache updates from another window do not silently replace the current view.
Persisted maps and cross-restart caching remain later decisions.
Retained history/mode views own immutable fact revisions as well as scope and
positions; Back must not rebuild them from whatever happens to be latest in the
shared cache. Reclaim unowned cache data and oldest inactive views before pausing
new loads. If a history frame is discarded, remove that Back destination and
disclose the history limit. If an inactive direction view expires, revisiting it
clearly loads a fresh base; do not silently replay former expansion requests.
Current view, retained history and refresh staging all count toward the memory
budget. Shared immutable facts need not be deep-copied for each view.

Initially share completed facts, not cancellable in-flight requests: the existing
transport intentionally avoids coalescing requests carrying an AbortSignal.
Each session/operation owns its controller and generation token. Check both
before applying network or asynchronous layout results. Collapse, mode/root
changes and closure invalidate the relevant tokens; late results cannot restore
removed scope. Closing one window must not abort another window's request.

Use one bounded relationship-read queue across References Center and Map windows,
initially allowing one browsing HTTP request at a time. Reuse the transport's retry/error handling rather
than stacking a second retry loop. Shared quota/cooldown admission belongs at
the transport boundary; existing health observers alone do not schedule requests.
Validate interleaving with monitoring before choosing higher concurrency, and
do not hold monitoring transaction locks while waiting for graph work.
Queue at page/batch granularity, letting ready browsing sessions take turns rather
than allowing one complete bibliography to occupy the queue. Remove cancelled
queued work before admission. Distinguish network, model-memory and rendering
budgets: a smaller canvas does not bound retained reference lists. Pause new
loads before exceeding a measured model budget and preserve the usable partial
view. Retained source facts, pending results and history all count toward it.

Window disposal cancels owned operations, detaches local-change listeners and
destroys renderer/layout resources. Plugin shutdown also disposes the shared queue
and cache. The renderer receives plain graph data and dispatches typed actions;
Zotero navigation and data access stay in adapters. Render external titles as
text, and never load a graph library or executable layout code from a CDN.

Graph rendering is a replaceable presentation of the model. If renderer startup
or layout fails, retain accepted graph facts and fall back to the same-scope
list/detail view. Filter, local navigation and data cancellation must not require
a working graph renderer. Retry Graph Rendering retries presentation only, with
no network refresh, scope reset or automatic retry loop. Guard delayed layout
callbacks by view/layout generation; a failed renderer cannot repaint another
view. Prototype validation must include this fallback and main-thread responsiveness,
not only a successful small graph.

## Citations Center integration

> **Historical since 2026-09-23.** The Map is a view of the Citations &
> References Center; there is no Map window, no Locate / Return handoff
> and no reveal request. The item menu's Map entries and a card's Map
> entries switch the view ([merge record](../archive/MAP_MERGE_PLAN.md)).

This section owned the proposed Citations Center/Map integration. The
[References Center handoff](REFERENCE_CENTER_PLAN.md#map-handoff-contract) owns
Reference/Map navigation; Map direction matching and immutable fact handoff are
shared conventions, but Citations Center retains its existing registry, local-item
eligibility and monitoring transactions. These are proposed entry adapters, not
changes already implemented in Citations Center.

Let A be the paper selected in Citations Center and B a work citing A, so the edge
is **B -> A**. Keep this direction explicit in labels and tests:

| Origin and action                                                     | Destination and intent                                                                                                             |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Citations Center header: Open Citations Map (Citing view)             | Open/focus A's Citing Map, using all accepted citing facts rather than just the visible/Unread cards.                              |
| Citing-work B's secondary menu: Show in Current Paper's Citations Map | Open/focus A's Citing Map and request selection of B, retaining A as root.                                                         |
| Citing-work B's secondary menu: Open This Work's Citations Map        | Open/focus B's Citing Map; this queries who cites B, not B's references. A's Center view stays unchanged.                          |
| Map root A: Open in Citations Center                                  | Open the exact eligible local A target without starting a citation check. Preserve an existing destination's reading/filter state. |
| A's Citing Map, direct citing node B: Locate in A's Citing List       | Open the exact eligible local A target and request B's existing citing-work card. B itself need not have a local copy.             |
| Any selected Map B: View This Work's Citations in Citations Center    | Available only for an eligible local B target; show B's incoming citations, not A's list or B's references.                        |

Header Map entry uses the source's confirmed OpenAlex identity. Card Map actions
require the appropriate confirmed identities; do not run a monitoring check to
enable them. Add the header entry alongside Refresh Citations, and place card
exploration in a keyboard-accessible secondary menu. Preserve existing read,
navigation and import controls. Hide Map entries until Map is implemented.

A References Map does not offer Locate in A's Citing List merely because it
contains B. Offer root-relative location only with accepted evidence B -> A in
A's direct citing neighborhood. Expanded-only or collection nodes do not acquire
that context automatically. Map's own list remains its graph-scope list.

### Local target and window routing

Citations Center targets are stable local `(libraryID, itemKey)` identities, not
just OpenAlex IDs. Carry the originating local target and a non-owning source
window ID into Map entry context without making either part of the scientific
work identity. Several local copies can map to the same graph root; separate
invocations must not replace a map's existing local context silently. If multiple
valid local contexts are possible, choose the actual item/library explicitly.

On return, revalidate that the item exists and meets current Center coverage
eligibility. An unmonitored but verified/checkable local paper may use the existing
focused-paper entry; opening it does not enroll it. Missing, deleted, unverified
or remote-only targets do not become synthetic Center papers. Offer valid local
navigation where possible and keep incoming-neighborhood exploration available
through Map's Citing mode. Do not auto-import, establish coverage, or fabricate a
monitoring baseline to make the Center action work.

Prefer the originating live Citations Center when it can admit the exact target
under its current mode and is not running an unrelated target operation that
navigation would interrupt. Otherwise use the existing standard paper entry key
and its independent-window option. Do not replace Center's stable opening-entry
registry with Map's current-root matching. A closed or ineligible origin
is only a lost routing hint, not a reason to restore an old window/controller.

Use a narrow read-only reveal intent carrying exact local A, optional B
and navigation revision. It must run even when A is already selected (ordinary
activation currently returns early), and must not set refresh/unread intent or
inject Map results through `initialData`. Revalidate after asynchronous metadata
restoration; newer navigation invalidates the old reveal and focus effects.

### Reveal, filters and unread boundaries

For an existing Center, keep both sidebar All/Unread and detail filters. If they
hide A or B, report the specific restriction and offer an explicit Show All and
Locate action for the affected filter; do not reset both filters automatically.
A new paper window opened specifically for a Map reveal can start with All for
both filters. This is a new entry policy, not a change to normal Center defaults.
Reveal already known but unrendered B locally, restoring metadata for known IDs
through existing mechanisms when necessary. Never manufacture a missing row.

If Map knows B -> A but the Center's committed snapshot does not, explain that
the views have different source times and offer the existing explicit Refresh
Citations action. Only that normal check transaction can commit new citations
and update baseline/unread state. A Map link or locate action does not execute it.
If no committed result exists, opening Center shows its normal available state,
not an automatically accepted copy of the graph data.

Opening Map, selecting/locating B or opening its page never marks it read. Do not
encode unread as a global attribute of B: it belongs to the existing A/local-item
citation state. Initial Map has no unread coloring, filter or Mark as Read action.
If B is marked read in Center and disappears under Unread, the graph's B -> A
edge and node remain. Monitoring changes do not redefine a viewed graph's scope.

### Cache direction and refresh isolation

A read-only adapter may seed a new Citing Map from the complete exact-result
cache for the selected local A. Validate target identity, root ID and compatibility
with the canonical snapshot before claiming a complete incoming neighborhood;
otherwise use only attributable known facts or load Map's own data. Never treat
the current filtered DOM, visible card batch or cached count alone as the full set.
Carry the retrieval time. The cache's citing metadata lacks neighbor reference
lists; Map still hydrates those to discover within-scope cross-links.

This is one-way reuse: Map reference/citing snapshots never write the monitoring
cache, last-checked time, baseline or unread state. Map Refresh updates its own
facts; Center Refresh follows its existing grouped commit. Neither silently
replaces the other's active snapshot or cancels the other's requests. Shared
transport quota/cooldown still applies. Mark-read and import notifications retain
their existing Center behavior; imports can update Map's local-location overlay.

Verify A <- B handoffs, both Center filters, already-selected A, an unmatched B,
multiple local A copies, closed origins, stale snapshots and simultaneous refresh.
Check that Map-origin reads leave canonical state byte-for-byte unchanged, while
an explicit Center refresh still follows normal commit/unread behavior. These
checks complement the existing Center regression suite; they do not authorize
rewriting its unrelated controller or window semantics.
Direct Citation/Reference navigation is owned by the
[References Center plan](REFERENCE_CENTER_PLAN.md#direct-center-handoff) and does
not depend on a graph window or Map implementation being present.

## Acceptance examples before release

1. A references B/C/D; B references C/E. Base view contains A/B/C/D and B -> C,
   but not E. Expanding B references adds E; collapse restores the base.
2. B/C cite A and B cites C. Citing view includes B -> A, C -> A and B -> C.
3. Two expansions share E. Collapsing one retains E through the other, and
   graph nodes/edges do not duplicate. Dangling dependent expansions disappear.
4. Failed metadata/reference fetches leave an explicit partial graph; retry
   does not reset positions. Cancelling preserves already loaded results.
5. No DOI, duplicate local items, multiple libraries/collections, moved/deleted
   locations and read-only libraries produce accurate membership/navigation.
6. Direction/root switches, late responses, window closure and multiple Map
   windows cannot change another view, Center's state, monitoring or unread state.
7. Large graphs, keyboard/list access, light/dark themes and display scaling
   retain usable labels, a readable card, responsive cancellation and visible
   completeness information. Performance limits remain unmeasured until tested.
8. Local-only/year/depth filters preserve scope and positions. Clearing them
   restores the graph; hidden intermediates never produce shortcut citation edges.
9. A disconnected expansion cycle disappears when its only base connection is
   collapsed. Repeated expansion is idempotent and late results cannot revive it.
10. Collection changes update local navigation immediately but only rebuild seeds
    on explicit refresh. Partial/failed external refresh retains older evidence
    with visible freshness/completeness rather than asserting citations vanished.
11. Page continuation, missing batch IDs, reference-field absence and conflicting
    snapshot revisions preserve accurate completeness and edge provenance.
    Cache eviction leaves active views intact; simultaneous Map/monitor requests
    honor cancellation ownership and shared cooldowns without locking each other.
12. DOI-less local seeds remain navigable; title-format differences do not break
    confirmed matches. Collection notes/attachments do not inflate paper counts,
    and duplicate local copies remain available through one resolved work node.
13. Cancel preserves accepted expansion members; collapse removes ownership.
    A refresh cannot resurrect collapsed branches or superseded edge evidence.
    A zero-new-node expansion can complete successfully. Model-budget pauses
    preserve current data rather than evicting displayed nodes.
14. In-window direction changes and Use as center retain their documented session
    behavior even when another matching window exists. A modified local DOI cannot
    attach old remote results to the new identity; metadata-only cache entries
    never count as completed reference hydration.
15. A refresh returning a changed ID set and then failing keeps the older
    membership; completion swaps that operation's membership once even if metadata
    is incomplete. History restoration uses retained revisions; expired history
    does not silently run previous expansions. Renderer failure preserves the
    same-scope list, and presentation retry sends no new data requests.

## Implementation sequence

The [implementation plan](RELATIONSHIP_IMPLEMENTATION_PLAN.md) owns priorities,
dependencies and stage gates. Shared reads and the standalone References Center
precede graph-model validation, the paper Map and advanced/collection scope.
All agreed Map stages remain in scope; validate each before adding the next.
Map imports, similarity ranking, time-axis layouts and saved cross-session maps
remain later decisions, not prerequisites for a useful initial map.
