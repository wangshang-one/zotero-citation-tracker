# References Center and Citations Map implementation

This plan owns delivery order, dependencies and stage completion criteria across
the three modules. Since 2026-09-23 the Map is a view of the Citations &
References Center and the collection scope is withdrawn
([merge record](../archive/MAP_MERGE_PLAN.md)); the window registry, handoff and
collection parts of stages 6 and 7 are historical. It does not redefine product behavior: the
[References Center plan](REFERENCE_CENTER_PLAN.md),
[Map plan](CITATION_MAP_PLAN.md) and [Map UI plan](CITATION_MAP_UI_PLAN.md)
own those contracts. Current progress belongs in the handoff; executed validation
belongs in the commit message. Implement and validate one coherent stage at a time.

## Priority and dependency order

| Stage                            | Priority and reason                                                                 | Depends on                  | Deliverable                                                                                                       |
| -------------------------------- | ----------------------------------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 1. Relationship reads            | P0: every new feature depends on trustworthy identity and completeness              | Existing OpenAlex transport | Typed singleton, bounded metadata batch and citing-page adapters, immutable source facts and contract regressions |
| 2. Read sessions                 | P0: prevents late writes, cross-window cancellation and uncontrolled API/memory use | 1                           | Plugin-owned browsing queue/cache; per-window generation and operation ownership; Reference list model            |
| 3. References Center             | P1: independently useful; validates the shared foundation before graphics           | 2                           | Independent window, target navigator, direct-reference list, filters, progressive loading and local navigation    |
| 4. Import and Center routes      | P1: completes the reference workflow without changing monitoring                    | 3                           | Explicit destination import, live membership updates and read-only routes between Centers                         |
| 5. Graph model                   | P1: correctness must precede layout                                                 | 2; integrate after 4        | Pure scope/evidence/expansion model and deterministic synthetic fixtures                                          |
| 6. Paper Map                     | P1: first usable graphical surface                                                  | 4, 5                        | Independent References/Citing window, graph/list/detail, local navigation and Center handoffs                     |
| 7. Advanced scope and acceptance | P2 in implementation order, still part of the initial agreed Map scope              | 6                           | Expansion/collapse, retained history, collection-induced graphs and measured limits                               |

P0 means correctness and isolation foundations, not extra user-facing restrictions.
Network failures retain usable state; strict rejection is reserved for identity,
malformed relationship facts and unsafe writes. Stages 3–4 can be delivered without
Map. Stage 7 is not implicitly dropped or moved to an indefinite backlog.

## Stage 1: relationship reads

1. Define separate metadata and reference field profiles. Canonicalize confirmed
   OpenAlex IDs; keep local item identity out of the transport DTO. Missing/null
   `referenced_works` means unavailable, an explicit empty array means known empty,
   and metadata-only reads mean not requested. Reject malformed IDs rather than
   silently accepting an incomplete list as complete.
2. Reuse authenticated transport, error classification, cancellation and retry.
   Add a singleton lookup by ID/DOI, one metadata/reference batch of at most 100
   unique IDs, and one cursor page of citing works. No recursive or all-page loop
   in these methods. Keep monitoring DTOs and complete-fetch callers unchanged.
3. Return immutable results with retrieval time and a reader-local revision.
   Return requested-but-missing batch IDs separately and preserve requested order.
   Missing metadata never removes a previously known reference edge.
4. Add synthetic regressions for field profiles, empty versus unavailable,
   duplicate/foreign/invalid IDs, reversed batch ordering, omitted works, paging,
   and cancellation before and after transport completion.

Completion: tests prove the boundary contracts; build and lint pass. This stage
does not expose menus, start background reads or claim that a native window exists.
Network contract fixtures are not live coverage measurements.

## Stage 2: shared ownership and Reference state

1. Instantiate one relationship service per plugin lifetime; dispose queue/cache
   on shutdown. Admit one browsing request at a time, at page/batch granularity;
   cancelled queued work never reaches HTTP. Keep monitoring locks independent.
2. Cache only completed immutable facts with field availability and revisions.
   Bound unowned cache entries, window-retained facts and refresh staging; measure
   representative payloads before setting final budgets. Preserve the active view.
3. Build a Reference target/session model with identity revision, captured target,
   pending ID batches, per-target filters/sort/reading anchor and per-operation
   cancellation. Old callbacks cannot replace a newer operation's data or status.
4. Initial loading publishes each accepted batch. Refresh retains the old ID set
   until a valid replacement ID list is available; metadata hydration is separate.
   Cancel retains accepted progress; Continue resumes remaining work only.

Completion: two-session cancellation, stale response, DOI change, shutdown,
cache-profile isolation, staged refresh and bounded-queue fixtures pass. Confirm
shared rate-limit admission with existing monitoring before activating UI reads.

## Stage 3: standalone References Center

1. Add independent window registry/controller and owned native window lifecycle.
   Use existing theme/localization patterns and current menu grouping; do not copy
   Citations Center's monitoring controller into the new window.
2. Add opened-target navigation, lazy reads for the selected target, two separate
   searches, membership filters, explicit loading/completeness and placeholders.
   Keep render pagination independent of network continuation.
3. Resolve local membership and navigation through existing services, including
   DOI-less local origins, duplicate copies and multiple actual locations.
4. Wire closure and local-change invalidation. Preserve source selection under
   navigator filtering and ignore late results after switching targets.

Completion: usable source → direct references → local navigation flow in Zotero;
English/Chinese, keyboard, long labels and failed/partial reads checked. Existing
Citations Center sidebar/unread/window tests still pass. Do not show unavailable
Map buttons before Stage 6 provides them.

## Stage 4: imports and Center-to-Center handoffs

1. Adapt card action policy, not target-library assumptions. Reuse the existing
   destination chooser and import service; destination is explicit and editable.
2. Keep accepted imports service-owned after window closure. Refresh membership
   overlays and persistent completion feedback without changing reference facts.
3. Add subject-specific Center routes with exact local handles. Extend Citations
   Center's read-only reveal intent where necessary; never simulate an unread or
   refresh action to make a destination visible.

Completion: destination cancellation, duplicate recheck, partial filing failure,
cross-library actions, card disappearance and closed-origin import fixtures pass;
native chooser acceptance remains distinct from synthetic controller tests.

## Stage 5: graph semantics before rendering

Implement normalized nodes, directed evidence-backed edges, base membership and
expansion ownership as pure data. Test A → B/C/D and B → C/E, shared expansions,
cycles, missing metadata and refresh replacement. Filters change visibility only.
Store immutable fact revisions for history; do not reconstruct old graphs from
the latest shared cache. Collapse removes only unsupported exploration scope.

Completion: deterministic graph fixtures pass independently of the renderer and
Zotero. Map DTOs contain no live item/window objects or monitoring state.

## Stage 6: paper Map and integration

1. Prototype the renderer against the graph model with locally bundled code.
   Choose a library after measuring label readability, keyboard/list access,
   layout cancellation and responsiveness; the current fixed-layout mockup is
   not production rendering code.
2. Add independent Map window registry, References/Citing mode, detail/list view,
   root/selection distinction, explicit source completeness and local navigation.
3. Wire typed Center handoffs: A-centered reveal of B versus B-centered entry;
   preserve existing destination filters and scope. Validate eligibility before
   returning an external Map node to Citations Center.
4. Fall back to same-scope list/detail if rendering fails. Retrying rendering must
   not fetch data or reset scope. Keep initial Map read-only.

Completion: Reference → Map → Reference and Citation → Map → Citation work without
monitoring/unread writes; renderer failures, independent window reuse and stale
layout callbacks are covered. Establish measured canvas and model budgets.

## Stage 7: expanded and collection scope

Wire explicit one-hop expansion, collapse, Back and direction-view restoration;
then collection seed capture, local-only unresolved seeds and explicit scope
refresh. Test shared nodes, deleted/moved local items and memory-limited history.
Verify theme/scaling, multiple windows and responsiveness with representative
data in Zotero. Confirm no renderer/network state is persisted to Zotero metadata
or the sync protocol. Record remaining environment limits rather than inventing
passing results. Release/export follows the existing release checklist only when
requested; implementation does not increment the version.

## Validation and continuation

For each code stage run targeted regressions, `npm run build` (including both
typecheck scopes) and `npm run lint:check`. Update the affected behavior owner and
Unreleased entry; leave exact next work in `CODEX_HANDOFF.md`. Before task
completion run the strict record check against the task-start revision. Avoid
retesting unaffected stages without a new change or failure that warrants it.

The transport query shapes follow OpenAlex's [field selection](https://help.openalex.org/api/selecting-fields/)
and [citation data](https://help.openalex.org/data/works/citations/) contracts.
Verify current API query details when implementing each adapter; fixture success
does not establish publisher coverage or real-service availability.
