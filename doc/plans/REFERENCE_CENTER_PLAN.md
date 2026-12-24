# References Center design plan

## Purpose and ownership

References Center was designed here as an independent window for browsing a
paper's references, locating local copies and explicitly importing missing
works. Since 2026-09-23 that window is the **References View** of the Citations
& References Center ([merge record](../archive/CENTER_MERGE_PLAN.md)): the list
semantics, shared-service reuse and import boundaries in this plan remain the
reference for that view, while the window, registry and navigator sections
describe the pre-merge window and are historical. It complements the Center's
incoming-citation monitoring and Citations Map's relationship exploration. This plan describes the agreed scope, including staged
capabilities not yet exposed. What remains belongs in the
[roadmap](../../ROADMAP.md), and implemented behavior in
[the product design](../design/PRODUCT_BEHAVIOR_DESIGN.md#feature-surface).

This plan owns References Center scope, interface, controller behavior and
acceptance. The [shared relationship contracts](CITATION_MAP_PLAN.md#shared-relationship-service)
currently live in the Map technical plan and serve both consumers; do not copy
their cache, identity, cancellation or source-completeness rules here. The
[Map UI plan](CITATION_MAP_UI_PLAN.md) continues to own the graph window. Keep
References Center's UI here until a separate UI document would reduce complexity.

## First scope and boundaries

- Open a paper, or a selected set of regular bibliographic items, from Zotero.
  Support an explicit paper target from Citations Center and, when available, Map.
- Display the selected paper's direct outgoing references, with local membership
  filters, a fixed newest-first order, progressive results and explicit refresh
  (search and a sort selector were withdrawn 2026-09-22).
- Reuse local navigation and the existing explicit Add to Library workflow.
  No background import, References Center-specific monitoring enrollment, unread
  state or reading log. Existing monitored-collection rules retain their normal effects.
- Do not fetch references of every returned work. That further lookup belongs
  to an explicit new target or Map relationship hydration.

Collection entry, library-wide browsing, Refresh All, bulk import, persistent
reading sessions and bibliography/PDF extraction are outside the first scope.
This does not restart the withdrawn PDF retrieval investigation. Existing import
behavior, including its current attachment handling, stays under its own contract.
References Center can ship before Map; graph actions appear only when that feature
is available, not as permanently disabled promises.

## Entry, window reuse and targets

Provide one References Center entry within the established plugin menu structure;
do not reorganize Citations Center's existing entries. Multi-selection skips notes,
attachments and deleted items and reports skipped selections when relevant.
An empty eligible selection does not create a misleading empty paper window.

The ordinary entry prefers a live References Center already showing the requested
target/context, then the most recently focused live References Center, as detailed
in the [handoff contract](#requests-and-window-reuse). It adds the explicitly
requested targets to its session navigator without duplicates,
and selects the first requested target. With no live window, create one. A native
Open in New Window action creates an independent session. Use a separate window
registry from Citations Center and Map; closing any one leaves the others intact.
For a multi-target entry, choose the destination using the first eligible requested
target and add the remaining targets there; do not distribute one selection across
several existing windows. Reserve a pending Reference window so repeated requests
merge/deduplicate targets instead of opening duplicates before initialization.

The left navigator represents targets explicitly opened in this window, not
monitored papers or the complete library. Preserve existing order and append new
targets in the supplied order. A repeated target reuses its saved view. Removing
a target from this navigator only releases its session state, never a Zotero item.
Bound retained result snapshots first: inactive results can be evicted while
keeping lightweight target handles, filters and reading anchors. Reopening an
evicted result explains the reload and restores its reading state where possible;
it does not require users to clear papers merely to continue browsing. Never
evict the selected view silently. Measure long-session navigator memory as well.

Local entry targets retain stable `(libraryID, itemKey)` handles even if remote
resolution fails. Explicit external targets use confirmed OpenAlex IDs, or a DOI
awaiting resolution. Distinct local copies may share fetched facts without losing
their local context. Reconcile an external placeholder when it resolves; a title
alone never deduplicates targets. Unresolved local targets remain navigable.

## Interface and interaction

The [interactive detail mockup](../../artifacts/citation-map/reference-map-details.html)
uses synthetic papers to review this list and its Map handoffs. It displays one
mock window at a time for review; production windows remain independent. The
demonstration chooser/import does not replace Zotero's native destination flow.
Its fixed graph layout is illustrative, not a rendering-library decision.

Detail baseline:

- Keep paper identity and source time first, source-wide actions second, then
  membership filters. A card's primary action applies to
  that card only; exploration links belong in More. Repeat the subject in menu
  labels when the source paper and selected reference could be confused.
- Reserve inline feedback above results for completion or recovery that must
  survive a card disappearing under a filter. Successful import names the work
  and actual destination, preserves the filter and updates counts; do not leave
  an apparently idle empty list or force selection of another source paper.
- Distinguish a source returning no references, filters hiding known results,
  missing metadata and a failed refresh retaining an older snapshot. Each offers
  only the applicable recovery; Clear filters does not retry a network request.
- Keep full titles and paths readable by wrapping. Toolbar rows do not wrap
  (2026-09-23): buttons keep single-line labels and a row that no longer fits
  is clipped at its end. The window has no minimum size; narrower than the
  720px layout minimum (200px navigator plus 520px reference pane) the root
  scrolls sideways, and the navigator collapses to a toggle strip for the
  window's session. Mockup
  density/sidebar dimensions are review candidates, not fixed constraints on
  native widgets or localization.

The mockup covers paper-list filtering, simulated import, selected-node detail,
explicit expansion and directional entry/reveal. Collection maps, incomplete
metadata, real loading/cancellation, multi-window focus and native chooser
geometry still need separate review. Its Refresh action deliberately demonstrates
failure with retained results; it does not model a real request or retry timing.

Use the established two-pane visual language, with independently scrolling panes,
a resizable divider, native theme/focus behavior and English/Chinese localization.
References Center owns its geometry preferences; it does not overwrite Citations
Center's window size or split ratio. Defaults may reuse the existing sizing helpers.

```text
References Center
+----------------------------+------------------------------------------------+
| Opened Papers              | A: selected paper title                        |
|                            | DOI / known local location                     |
| A                          | Source: OpenAlex / retrieval time              |
| B                          | [All] [In Library] [Not in Library]            |
| C                          |   [Show in Collection] [Refresh References]    |
|                            |   [Ref Map] [Citations Center] [Citations Map]*  |
|                            |------------------------------------------------|
|                            | Reference title / date / venue                 |
|                            | Local status badge / actual locations          |
|                            | [Open in Collection / Add...] [Official Page] |
|                            | [More...]                                      |
|                            |------------------------------------------------|
|                            | Reference card...                              |
+----------------------------+------------------------------------------------+
                             Metadata loaded / known references / state action
```

The starred Map action is conditional on Map availability. Sidebar click switches
the current window, saving the old paper's filter and reading anchor.
Clear the previous paper's actionable detail as the target changes so an old card
cannot be mistaken for the new paper's references. Opening a context menu does
not change selection. No Unread tab, unread-based dimming or Mark as Read action.
Withdrawn 2026-09-22 at the user's request: the navigator search box, the
reference search box and the sort selector. The navigator is the persisted
Recent Papers history since 2026-09-23 (viewed sources newest first, shared
limits with Citations Center's Recent filter, stable positions on reopen),
headed by the Citations Center sidebar's chip row — Recent, and Opened for
this window's session — with the collapse toggle at the right end;
references are
fixed newest-first by publication date with unresolved placeholders last. Do
not reintroduce these controls without a new user decision. A navigator
Refresh action was considered and left out the same day (no agreed meaning).
The navigator/pane divider, default width and remembered ratio are the
Citations Center's (2026-09-23).

Reference cards reuse bibliographic layout, local paths and external-link actions.
Open in Collection / Collections / Library / Locations follow actual destinations.
Add to Library uses current eligibility and destination permissions; it does not
promise import for every unresolved/no-DOI work. Viewing this work's references
is an explicit card menu action that adds/selects a navigator target. Clicking a
title/card alone does not recursively fetch, change the source paper or open a PDF.

Local-status filters are mutually exclusive: confirmed local match, confirmed
absence, or unresolved/checking. Missing DOI alone does not prove absence. All
includes placeholders. Local updates recompute badges/counts; if an import makes
a card leave Not in Library, show the operation outcome without resetting scroll.
Use stable work IDs for reading anchors with a nearby surviving-row fallback.

The fixed newest-first order is an interface order, never a claimed original
bibliography number. Missing metadata sorts to a clearly labelled unknown
group at the end. Batch merges preserve the reading anchor; local filtering
neither cancels the source load nor queries a new neighborhood.

## Button contract

Buttons are defined by their subject and capability, not by copying Citations
Center's action row. Header commands act on the current source paper A; card
commands act on that reference B; sidebar context commands act on the targeted
row even if it is not selected. Include the subject title in accessible names
where needed. Opening More or a context menu performs no lookup or selection.

### Header, navigator and filters

| Control                           | Visibility and meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Refresh References                | One state-driven read button (user decision 2026-09-23, replacing the 2026-09-22 always-Refresh button that a running read disabled): Refresh References when idle or complete, Pause while a read runs, Continue / Retry after a pause, the per-run batch budget or a failure (it resumes only the unresolved remainder), and Reload Source after an identity change. Refresh fetches a new direct-reference snapshot, resuming through retained facts. It is not a citation check or a refresh of every sidebar target. |
| Retry Lookup                      | Inline recovery for a failed resolvable DOI/ID lookup. Do not label it Refresh when no reference snapshot was obtained. With no usable identifier, show the limitation and local navigation instead of an ineffectual retry.                                                                                                                                                                                                                                                                                              |
| Second toolbar row                | Three-window navigation since 2026-09-22: Open References Map (A's References view through the Map entry contract, not a graph of only the currently filtered cards), Open Citations Center (returns an eligible local copy of A; several copies are chosen explicitly) and Open Citations Map (A's Citing view). Each is disabled without its prerequisite identity or local copy.                                                                                                                                       |
| Source location                   | Show A's local navigation when known, first in the toolbar row. The header More… menu was withdrawn 2026-09-22; its destinations moved to the second toolbar row. This remains usable when remote retrieval fails.                                                                                                                                                                                                                                                                                                        |
| Search opened papers              | Withdrawn 2026-09-22 with the navigator search box; the navigator lists opened papers most-recently-opened first. Never query the complete Zotero library.                                                                                                                                                                                                                                                                                                                                                                |
| Open in New Window                | Sidebar menu opens that row's target in an independent References Center. Keep source selection unchanged; reuse completed facts but no live load controller.                                                                                                                                                                                                                                                                                                                                                             |
| Remove from This Window           | Sidebar menu removes only that target/session state and cancels its reads. If selected, choose the next visible row, otherwise the previous visible row; with no visible rows, clear the detail. Confirmed imports keep their service lifecycle. No item-deletion confirmation or library mutation.                                                                                                                                                                                                                       |
| All / In Library / Not in Library | Filter local membership across accessible Zotero libraries. The Unresolved chip was withdrawn 2026-09-22: checking/failed matching stays visible under All with its Unresolved badge, and an unavailable library index does not mean every work is absent. No target-library assumption.                                                                                                                                                                                                                                  |
| Search references / Sort          | Withdrawn 2026-09-22; the list order is fixed year descending, title then stable ID for ties, unknown values last. No network request and no inferred original bibliography numbering.                                                                                                                                                                                                                                                                                                                                    |
| Clear filters                     | Contextual recovery when membership filters hide results. Reset membership to All, retaining source data and reading state where possible.                                                                                                                                                                                                                                                                                                                                                                                |

During an active lookup/load/refresh, show progress in the result footer: a bar
fixed to the bottom of the right pane, outside the scrolling list, that is
indeterminate while the reference list itself is read and counts resolved /
total references during metadata hydration, then disappears (taking no space)
once the read stops. Stopping is the header button's Pause, not a second
footer control. The navigator pane has its own footer for the local library
index scan, so Unresolved badges read as "not checked yet". Keep source
navigation and membership filters usable. Hide not-yet-implemented Map actions; for an existing
action temporarily unavailable, show a concise reason rather than an unexplained
disabled button. No Refresh All, monitoring toggle or read-state controls here.

### Reference card actions

Use one primary local action carrying the shared Highlight emphasis, Official
Page when available, a quiet OpenAlex link (moved out of More on 2026-09-22 to
match Citations Center cards), and More for secondary commands.
The primary action follows current capabilities, recomputed after local changes:

| Card state                                              | Primary local action                           | Additional behavior                                                                                                                  |
| ------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Known local item, one actual destination                | Open in Collection or Open in Library          | Navigate without opening an attachment. No DOI is needed for a direct known item handle.                                             |
| Known local item(s), multiple destinations              | Open in Collections... or Open in Locations... | Reuse actual-location resolution and grouped duplicate handling; never choose a library silently.                                    |
| Confirmed no local match, importable work               | Add to Library...                              | Open the existing explicit destination chooser. No write until confirmation.                                                         |
| Matching underway/failed or identity unresolved         | No inferred Add action                         | Show status/retry where useful; valid external links and graph/reference exploration can remain available independently.             |
| Confirmed absent but existing importer cannot import it | No enabled Add action                          | Explain the missing requirement, such as a usable DOI. Do not disable valid OpenAlex exploration just because import is unavailable. |

More offers View This Work's References for B when its OpenAlex ID or a resolvable
DOI is available: add/select B in this window and preserve A's list state. This
switches targets, rather than inserting B's references into A's list. When Map
exists, Show in Current Paper's Citations Map locates B in A's map, while Open
This Work's Citations Map targets B. The [Map handoff contract](#map-handoff-contract)
defines these distinct actions. Only valid URLs produce Official
Page/OpenAlex actions; a placeholder with a known OpenAlex ID can still open it.
All menus remain keyboard-accessible; no essential action depends on hover.
Source/card More can also offer View This Work's Citations in Citations Center
under the [direct Center handoff](#direct-center-handoff) eligibility rules.

For a locally matched, importable work, More may offer Add to Another Library...
when another writable library without a confirmed copy exists. It uses the existing cross-library import
capability and destination checks, not a second prominent Add button. A library
already containing the work is not a new-copy destination; choosing it follows
the existing duplicate handling and does not introduce same-library collection
filing. Never label this Add to This Library: the source paper's library is at
most a chooser default, not an implicit destination or eligibility requirement.
For external sources, let the chooser establish the destination explicitly.
If no eligible writable library exists, explain why Add is unavailable instead
of opening an empty chooser. Recheck permissions and duplicate state at confirmation.

### Loading and import feedback

| Control/state                     | Exact scope                                                                                                                                                                                                                                               |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Show More Results                 | List-end action reveals more already loaded matching rows/placeholders. It does not fetch source references or metadata.                                                                                                                                  |
| Continue / Retry                  | The header read button's label after a pause, the batch budget or a failure: resumes pending metadata/ID work and re-requests missing metadata. Known completed batches are retained. The status line says why entries remain (pending or missing count). |
| Pause                             | The header read button's label during the current target's queued/active reads, including refresh. Cancels those reads; keeps accepted data. It never cancels import or another window's work.                                                            |
| Rate limit / memory limit         | Explain why loading paused. Enable resumption only when it can proceed; offer applicable recovery instead of a retry loop. Local interaction remains available.                                                                                           |
| Adding / attachment stage         | Replace the initiating Add label with actual service progress and prevent duplicate activation while owned work runs. Other cards and read controls remain usable.                                                                                        |
| Import complete / partial failure | Recompute actual local destinations; report any filing failure without claiming the item was not saved. A destination navigation action does not retry import.                                                                                            |

These controls occupy their own regions; do not render every possible footer
action permanently. Show More can coexist with network progress because rendering
and retrieval are independent. A fully loaded result has no Continue or Pause.
Rapid clicks and stale card callbacks revalidate target, current capabilities and
operation ownership before acting; read-only library locations still allow navigation.

Preserve an import outcome if Not in Library filtering removes its card. Use one
brief inline message scoped to that work in the originating window, with navigation
when a saved item is known. Do not pin it in the wrong filter, reset the reading
position, resurrect a removed target, or add a global import-history panel. This
presentation adapts the existing import service; Citations Center's own feedback
behavior is unchanged.

## Reference loading and state

Selecting a target is an explicit read request: show a retained/cached snapshot
immediately if available; otherwise resolve the paper and load its reference IDs,
then an initial metadata batch. Opening an already loaded target does not silently
refresh it. Other sidebar targets remain unloaded until selected. This differs
deliberately from Citations Center's monitoring/check transaction behavior.
Continue ordinary-sized bibliographies automatically within a measured initial
request/memory budget, publishing each batch as it arrives. A transport batch
boundary is not a mandatory user click. Continue Loading appears when that budget
pauses the read, or after user cancellation; Show More still controls rendering
only. Revisit of a partial retained result does not silently restart its reads.

Use `referenced_works` as the direct-neighbor ID set and hydrate those IDs in
batches. Batch metadata completion is separate from reference-ID discovery and
from rendering more cards. An omitted metadata result leaves a placeholder and
can be retried; it does not remove the corresponding known reference.
Refresh uses the shared [snapshot replacement rule](CITATION_MAP_PLAN.md#refresh-and-local-changes):
replace a retained reference-ID list once its replacement is complete, then
hydrate metadata independently. Until then, keep the older list and its source
time. Do not mix provisional additions into its membership or use graph rendering
success as a condition for displaying References Center results.

| Situation                             | Expected behavior                                                                          |
| ------------------------------------- | ------------------------------------------------------------------------------------------ |
| Remote identity unresolved            | Keep local details/navigation and explain why references cannot be loaded.                 |
| Reference field unavailable           | Show unknown/unavailable, not zero references.                                             |
| Source returns an empty list          | Show no references returned by OpenAlex, not a claim that the paper has no bibliography.   |
| ID list known, metadata partial       | Show known reference count separately from loaded metadata; preserve placeholders.         |
| Budget pause, Stop or network failure | Retain accepted results; Continue or Retry addresses only remaining/failed work.           |
| Refresh in progress/fails             | Keep the older usable result with its timestamp; apply only valid replacement snapshots.   |
| Filters hide results                  | Explain the active restriction and offer clearing it; do not say the source returned zero. |

OpenAlex's matched reference list can be shorter than the printed bibliography;
see the [source coverage explanation](https://help.openalex.org/data/works/citations/).
Display source and time rather than promising all printed references or original
numbering. Authentication/rate-limit failures do not disable local inspection.

Each selection owns its read operations. Switching targets or closing the window
cancels/invalidates old reads without affecting another consumer; no late callback
can replace the current paper or clear its newer progress indicator. Preserve
accepted data for returning to a target within the session. Refresh and initial
loading share one current operation per target, rather than racing each other.
If the local target's DOI or confirmed remote identity changes, apply the shared
[identity-change rule](CITATION_MAP_PLAN.md#local-identity-changes). Do not present
old references under a newly resolved source title/identity without explanation.

## Reuse and separation

The current Center is split into model, view and controller responsibilities;
References Center should follow that structure with its own target model and
controller. Its own capability-to-action policy implements the button contract;
do not call `citationWorkActionPlan` unchanged, since that policy assumes a target
library and citation-specific action priorities. Do not clone `resultsDialog.ts` or turn it into a controller filled
with direction checks. Extract small common primitives as concrete reuse appears.

| Existing module                                                             | Proposed reuse boundary                                                                                                                                         |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `citationCenterModel.ts`                                                    | Reuse pure sizing/focus helpers; replace monitored-paper selection and unread ordering.                                                                         |
| `citationCenterView.ts`                                                     | Extract bibliographic card/shell pieces; leave read-state writes in the Citation adapter.                                                                       |
| `citationResultList.ts`                                                     | Reuse incremental rendering/reading positions through a neutral list contract; do not supply fabricated temporal states to satisfy its current required fields. |
| `citationLibrary.ts`, `citationNavigation.ts`                               | Reuse matching, invalidation and actual-location navigation; retain direct local-seed identity.                                                                 |
| `citationWorkActions.ts`, `citationImportOperations.ts`                     | Reuse action services through capability/owner adapters; audit citation-specific labels and parent keys.                                                        |
| `openalex.ts`                                                               | Reuse transport; new reference fields and result contracts belong to the shared relationship adapter.                                                           |
| `citationState.ts`, `citationResultCache.ts`, `citationCheckCoordinator.ts` | Preserve existing monitoring semantics; reference browsing neither writes them nor uses their transaction locks.                                                |

The relationship service supplies immutable source snapshots; the shared local
resolver supplies membership overlays. References Center builds a list and Map
builds graph scope/provenance. Neither renderer directly edits Zotero.
Neutral bibliographic data can be adapted from
existing citing-work DTOs without a repository-wide type rename. Validate Citations
Center regressions at each extraction before extending the shared piece.

## Import boundaries

Reference browsing is read-only; Add to Library is an explicit write action using
the existing destination dialog, New Collection flow, duplicate checks and save
guards. Navigation and import availability are separate: read-only locations may
still be navigable. Do not add an already-present item to another collection as a
new References Center feature; preserve the current product boundary.

Stop loading cancels reads only. A confirmed import has the existing service-owned
lifecycle; switching paper or closing a window must not claim to undo a committed
item or newly created collection. Adapt progress/error routing to the originating
Reference window without writing monitor/read state or updating an unrelated card.
Local membership notifications update all open consumers normally. The current
[import design](../design/CITATION_DISCOVERY_AND_IMPORT_DESIGN.md) remains authoritative
for save and cancellation behavior.
An import into an already monitored collection may become monitored through its
existing collection rule. References Center neither suppresses that behavior nor
adds its own monitoring enrollment or citation-check transaction.

## Direct Center handoff

Citations Center and References Center can open each other without Map being
installed. These actions belong in source/card secondary menus, leaving each
Center's primary monitoring or reference-list commands intact:

| Origin                                         | Action and destination                                                                                                                            |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Citations Center source A                      | View This Work's References opens A in References Center, preserving A's local context.                                                           |
| Citations Center citing card B                 | The same action opens B's references, even when B is external but has a confirmed OpenAlex ID or resolvable DOI. It does not show A's references. |
| References Center source A or reference card B | View This Work's Citations in Citations Center opens that work's exact eligible local item; resolve ambiguous copies explicitly.                  |

Reference entry follows its own lazy-read rules and may fetch the requested
paper's references. Citation entry remains read-only activation, using the
[Citation target/routing rules](CITATION_MAP_PLAN.md#local-target-and-window-routing),
without committing reference facts, enrolling the item or starting a check.
A remote-only work still has reference/Map exploration; do not invent a Citations
Center target or automatically import it to complete the link.

Capture the clicked paper's identity before async resolution; retain the source
window's selection, filters and scroll, and let a newer destination navigation
supersede an older reveal. Never route directly through Map just to reuse its
navigation code. Missing features are hidden, and opening failure leaves the
source usable. Do not add a universal switch that suggests all three modules
have identical entry requirements or shared current selection.

## Map handoff contract

> **Historical since 2026-09-23** — the Map is a view of the same window
> ([merge record](../archive/MAP_MERGE_PLAN.md)); no window handoff, reveal request
> or `citationWindowKey` hint exists.

This section owns References Center/Map action meanings, reuse and handoff behavior.
The separate [Citations Center integration](CITATION_MAP_PLAN.md#citations-center-integration)
preserves that Center's local-item, registry and monitoring-specific rules.
Map's UI links here; its graph scope rules remain in the Map plan. A denotes
the current source paper and B one of its direct references. Distinguish locating
a work in an existing context from making that work the new center:

| Origin and action                                                    | Destination and intent                                                                                                                                                  |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reference header: Open Citations Map                                 | Open/focus A in References mode. No implicit selection of a card or transfer of list filters.                                                                           |
| Reference B's More: Show in Current Paper's Citations Map            | Open/focus A in References mode and request selection of B; keep A as root.                                                                                             |
| Reference B's More: Open This Work's Citations Map                   | Open/focus B in References mode. A remains selected in the source References Center.                                                                                    |
| Map selected B: View This Work's References                          | Open/select B as the References Center source, showing B's own direct references. Available from either Map direction or a collection map when B can be resolved.       |
| A's References Map, direct-reference B: Locate in A's Reference List | Open/select A in References Center and locate its B card. Only offer this when accepted evidence places B in A's direct references; expanded-only nodes do not qualify. |

Use the actual paper titles in tooltips/accessibility text so "current paper"
never means a subsequently selected target. Map's Citing mode does not offer
Locate in A's Reference List merely because B cites A: that is the opposite
relationship. Do not add a generic "open list" action whose scope is ambiguous.
Map's own Graph/List switch still shows its current graph scope, not a References
Center target's bibliography.

### Requests and window reuse

Use a small typed navigation request containing the destination kind, explicit
target identity, Map direction when applicable, optional work-to-reveal identity,
and an optional originating-window ID for return routing. Attach compatible
immutable source snapshots with their revisions/time/completeness, not live
controllers, DOM objects, abort signals or Zotero item objects. Optional local
context uses stable library/item keys and is revalidated by the destination.
No general event bus or continuously synchronized window-selection state is needed.

For Map, match a live window by its currently displayed canonical root (or
exact collection scope for collection entry). If several match,
use the most recently focused match. Since the 2026-09-22 single-window
decision, direction is not a reuse key: A's Citing entry switches A's existing
shared Map window to Citations in place rather than opening a second window.
The Map's own Open in New Window button was withdrawn the same day; an
explicit independent request in the routing layer still bypasses reuse.
Preserve matching windows' expansions, filters and positions. A pending opening reserves
its target so repeated clicks do not create accidental duplicate windows.

For References Center, prefer the originating live Reference window for a return
to its source A; otherwise prefer a live window already displaying the exact
requested target/context, then apply the normal most-recent-window entry rule.
Use this same matching preference for ordinary Reference entry. Retain distinct
local-item contexts; a remote-only request may reuse an existing target whose
confirmed OpenAlex identity matches. Do not guess among conflicting local keys.
Selecting A restores A's saved filter/reading state, except for an explicit
reveal request's selection and reading anchor.

Routing occurs on the explicit action, once. Thereafter the two windows navigate
independently. The originating ID is a non-owning hint: if its window closed,
use normal entry behavior and never retain or resurrect its old controller.
Map Back restores Map history only; cross-window actions do not append a shared
history or silently redirect the source window.

### Reveal without changing scope

For a requested B already eligible in a Map, select B and reveal it only if
outside the viewport, without re-layout, Fit All or resetting expansions. If a
Map filter hides B, show its detail card with Hidden by filters and an explicit
filter-adjustment action; do not override filters. In References Center, a loaded
but not yet rendered B can be rendered/revealed locally. If membership filters
hide B, retain them and show an inline "B is hidden by filters" notice
with the normal clear action; reveal after the user clears the restriction.
Clearing through that notice creates a fresh explicit reveal intent; an unrelated
filter change cancels the old pending reveal. If a rendering budget excludes B
from the canvas, use its card/list location and explain the limit rather than
silently exceeding it or changing graph scope.

If the destination's retained snapshot does not contain B, a navigation hint is
not proof that B belongs in it. Explain the different/partial data state and offer
Continue or Refresh as applicable. Do not inject B into an old complete base,
expand unrelated branches, or refresh automatically just to satisfy highlighting.
For a newly created view, accepted source facts can initialize its base directly;
the selected B still must be supported by those facts. A failed reveal leaves the
destination usable and does not move the source selection.

Consume a reveal request once; user selection/filter changes or a newer entry
request invalidate its pending focus/scroll effects. Opening/resolving a window
may finish asynchronously, but late completion must not steal focus after newer
destination navigation. Opening failure is reported at the source without closing
or resetting it. Test repeated opens while the destination is still initializing.

### Shared facts and independent updates

An unfiltered reference-ID snapshot for A can seed A's new References Map; a
filtered list of visible cards cannot stand in for that snapshot. Reuse whatever
metadata is already available, with placeholders and partial-state disclosure.
Map still hydrates reference lists of in-scope neighbors to obtain cross-links;
opening the map does not claim those edges were already retrieved by the list.

An existing destination pins its accepted snapshot. New facts from the source or
shared cache do not silently replace it, erase expansions or restart layout;
source times and explicit refresh explain count differences. Share completed
facts without transferring request ownership: stopping/closing one consumer
does not abort the other's work or clear the plugin-owned cache.

Local membership is a separate live overlay. Importing B through References Center
updates Map badges/navigation and any active local-membership filter normally;
it does not refresh citation relations, change the center or add exploration
scope. A collection map's seed set still changes only on explicit scope refresh.
References Center's import capability does not add an import button to the initial
read-only Map. Never describe a successful import as proof of a new citation edge.

## Implementation stages and acceptance

The [implementation plan](RELATIONSHIP_IMPLEMENTATION_PLAN.md) owns the shared
priority order, module dependencies and step-by-step delivery. Its first four
stages establish reads, session ownership, the Reference window and import/Center
integration before Map delivery. The product acceptance cases remain here.

Before release, verify these cases with synthetic records and host interactions:

- A references B/C/D; only B is local. Correct counts, missing metadata placeholders
  and navigation survive loading, filtering and retry; no recursive fetch occurs.
- Missing DOI, title-format differences, duplicate local copies, multiple libraries
  and deleted/moved items retain accurate identity and action eligibility.
- Switching A to B during a slow load, stopping, refreshing and closing windows
  cannot apply A's late state to B or abort another window's request.
- Filtering and progressively hydrated cards preserve a useful reading
  anchor, distinguish unknown data from empty results and never invent numbering.
- Existing Citations Center unread state, monitoring checks, cache commits, window
  reuse and import behavior remain unchanged after shared-component extraction.
- Header A, reference card B and an unselected sidebar row each act on the correct
  target. Show More performs no request; Continue/Retry/Refresh have distinct scopes.
  External targets never inherit an implicit Add to This Library action; direct
  DOI-less local navigation and read-only destinations stay usable.
- Import completion under Not in Library keeps a visible outcome while removing
  the now-local card. Cross-library import checks duplicates again; partial filing
  failure never produces a misleading retry that blindly creates another item.
- Import cancellation before confirmation, an accepted import after window closure,
  New Collection cancellation and partial save failures retain existing semantics;
  successful imports update local badges without References Center initiating
  monitoring or graph loads; existing monitored-collection enrollment still works.
- Theme/scaling, long titles/paths, keyboard access, bounded session/cache memory
  and simultaneous Center/Map requests remain usable with clear partial states.
- For A -> B, show B in A's References Map, open B's own References Map and locate B
  back in A's list: roots, selection and saved source state remain distinct.
  A Citing Map and collection/expanded-only nodes never imply membership in A's list.
- Reuse a filtered/expanded A References window without resetting it; opening A
  References while A Citing is active preserves the Citing window. Hidden B,
  incomplete/older snapshots and unrendered cards get the appropriate reveal outcome.
- Repeated opens during initialization, newer navigation before completion and
  closing the origin/destination cannot produce duplicate accidental windows,
  late focus theft or shared cancellation. Refreshing one view preserves the other.
- Citation-to-Reference handoff works for external citing papers without Map;
  the reverse path requires the actual eligible local item and never checks or
  enrolls it. Multi-target Reference entry uses one window and loads only its
  selected target. Normal small bibliographies require no per-batch clicks.
- A DOI change invalidates obsolete resolution/read results and local matching;
  title-only edits do not discard confirmed relationships or the current layout.
- Refresh staging never mixes old/new membership, and incomplete metadata does
  not prevent a complete reference-ID replacement from being shown.

Graph rendering and cross-consumer navigation are verified when Map exists;
References Center's basic release does not depend on shipping an unavailable Map.
Runtime outcomes belong in the commit message, not prefilled as passes in this plan.
