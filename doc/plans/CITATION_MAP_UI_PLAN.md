# Citations Map UI and interaction plan

## Purpose and ownership

This was the proposed interface for the independent Citations Map window,
not implemented behavior. Since 2026-09-23 the Map is a view of the
Citations & References Center ([merge record](../archive/MAP_MERGE_PLAN.md)): the
window composition, window and interaction, handoff and Back / history
passages below are historical, while the visual encoding of nodes and
edges, the input details and the state table still guide the hosted view. The [feature plan](CITATION_MAP_PLAN.md) owns graph scope,
edge meaning, expansion/collapse, filtering semantics, data loading and release
acceptance. This document owns layout, visual encoding, controls, selection,
detail presentation and local-navigation presentation. Link to those rules;
do not duplicate the graph algorithm or maintain another feature backlog here.
The 2026-09-28 [multi-hop redesign](CITATION_MAP_PLAN.md#multi-hop-year-map-redesign)
supersedes the old year/depth filter and expansion-control proposals below:
Year and Level are separate controls, Level requests same-direction frontier
reads, and only First Core centres the publication-year rings. The old control
text remains as historical context, not a specification for that redesign.

Use the existing Zotero-native visual language for window controls, typography,
menus, themes and focus. Citations Map has its own graph surface and layout;
it is not a reskin of Citations Center or a settings pane. The preferences guide's
settings-specific hierarchy is not automatically a requirement for this window.

## Multi-hop controls and layout

This is the current interface contract for the
[multi-hop graph contract](CITATION_MAP_PLAN.md#multi-hop-year-map-redesign).
The older window and depth-filter controls below are historical for this
redesign. Keep the Map in the existing right pane and retain ordinary-click
selection, right-click popup card, Fit View, in-window Fullscreen and the
current citation, monitoring and unread visual meanings.

The first implementation round provides the two controls, numbered promoted
cores, same-direction reads, year-context dimming, source progress and a labelled
bounded overview. Detailed ineligible-action explanations, a dedicated focus
command for large overviews, measured capacity, collision resolution and a
reviewed lobe contour remain design/acceptance work rather than shipped claims.

### Toolbar and node card

- The top row has separate Year and Level controls beside the existing View,
  graph Filter and actions, rather than a Year/Level layout switch. Year
  shows All, Recent 3, Recent 5 or Recent 10. Level shows the requested
  global target 1, 2, 3, 4, 5, and later levels when offered; its selected
  number never implies loading is complete. Both controls expose their
  current values as text and remain keyboard-accessible at narrow widths.
  A small status or tooltip identifies promoted local branches beyond the
  Level target, e.g. "Level 1 + B branch".
- Ordinary node click still selects and highlights actual incoming/outgoing
  citation relations; it never fetches. The right-click card separates
  First Core replacement from local promotion. A non-root work can show
  Set as First Core. An eligible direct neighbor of First Core can show Set
  as Second Core; a work admitted through Second Core can show Set as Third
  Core. The card states why an ineligible action is absent or disabled,
  including identity uncertainty, a repeated core, missing provenance or a
  source read not yet accepted. Promoted works offer Remove Core, which also
  removes later promotions as defined in the graph contract. Collection,
  Official Page and OpenAlex stay on the first action row; First, Second and
  Third Core actions share a separate second row. Continue, Retry and Pause
  remain tied to the work's own read state.
- Replace the paired Expand References / Expand Citing Works actions in the
  main card with promotion in the current Map direction. The opposite
  direction is entered by choosing References Map or Citations Map through
  View, not by quietly mixing both directions in this graph. The existing
  Set as Core Paper action becomes Set as First Core; localization names
  first/second/third consistently in English and Chinese. Keep the card
  scrollable and its focused action stable across live progress redraws.
- The footer reports "Level N: completed/required sources" plus current
  work, queued work, Pause/Continue and any incomplete/unavailable count.
  Count promoted-source reads even when they lie beyond the requested Level.
  The active source shows true per-stage completed/total counts when known;
  source lookup alone is indeterminate, and the row closes when loading stops.
  It does not cover the graph with a permanent expansion strip. A card can
  show the selected work's neighborhood status and which core path admitted
  it. A source with no new unique works may still have added true edges;
  report that as success, not a failed expansion.

### One year-ring coordinate system

- First Core alone is fixed at the centre. Publication year determines every
  other work's ring regardless of Level or promoted-core role. Second/Third
  Cores remain on their own publication-year rings at their existing angular
  positions; their children occupy their own year rings near the promoted
  source's angular direction. No secondary year rings, duplicate work
  spheres or inferred citation edges are drawn. The visual result is an
  asymmetric, connected lobe rather than a guaranteed round second ball.
- Every First, Second and Third Core uses the same four-tick reticle and a
  nearby 1, 2 or 3, clear of its outermost glow. Promoted cores do not add
  a different circular outline. The marks do not reuse the citation-count
  colour, monitoring halo or unread corona. One cool-coloured set of crisp
  ticks gently expands and fades like the unread corona, without a second
  glow stroke; its number stays fixed. Reduced motion keeps the static
  reticle. Selection remains a separate
  temporary state. A low-contrast branch region can identify a promoted lobe; focusing
  it brings its real nodes and edges forward while unrelated content dims.
  Do not draw an enclosure that implies an unrelated node inside the lobe
  belongs to it. Shared works appear once; selection/card content names all
  accepted promotion paths even if one stable path anchors their position.
- Layout stores an angle and its provenance/manual-drag status separately
  from the current Cartesian point. Compute year-ring radii from the loaded
  scope, independent of Year visibility. When a new year or more works
  change the radii, reproject every retained work to its own year's new
  radius, preserving manually chosen angles; resolve collisions
  deterministically. Do not keep old points while moving only the guides.
  Reflow should animate briefly only when motion is allowed and must not
  reset the camera after each page. Dragging still changes angle on the
  assigned ring. Set as First Core creates a new root-relative layout;
  returning to a retained prior session restores its own layout and camera.
- Year filtering hides ordinary out-of-range/undated works while leaving
  First Core and any promoted path context clearly subdued and labelled.
  This includes future-dated cores when a recent-Year range ends at the
  current year. Level, Year and bounded-overview visibility do not discard
  retained node positions or change loaded-scope year-ring radii.
  A visible descendant whose source is hidden identifies that source in
  its card; no line is fabricated across the gap. Show loaded, visible and
  hidden counts. A selected work hidden by a filter retains its card with
  an explanation and a way to restore visibility without silently clearing
  the filter. The selected card's Show in Map action explicitly resets Year
  and the graph Filter to All; a work outside the requested Level instead
  names Level as the reason and uses the Level control. Promotion and Level
  do not change the Year selection.

### Density and acceptance

- Preserve directed citation arrows and the existing selected-edge-above-
  related-body paint order. The bounded overview reserves visible edge slots
  for the selected work's incident relations before unrelated edges, and
  reports both shown/total node and edge counts. Node-card "in Map" figures
  count drawn lines in this view; the footer reports total accepted lines. In
  a dense graph, make promoted-branch focus or
  an explicitly labelled aggregate overview available before the renderer's
  provisional guard makes the whole graph unavailable. A focused projection
  names its hidden-node/edge counts and never discards accepted graph facts.
  Rework the present full-scope node guard so it does not reject a bounded
  focused projection merely because retained hidden nodes exceed the limit.
  Fit View fits the chosen projection without changing First Core or
  restarting network reads.
- Review synthetic A with direct B and C, shared D reached through both,
  C reached through promoted B for Third Core, a cycle back to A, and a
  later-arriving publication year. Verify one sphere per work, stable core
  chain, year-guide alignment, branch-removal behavior, partial/error
  status, light/dark legibility, keyboard card actions, reduced motion,
  narrow-toolbar access and drag/zoom stability while batches arrive.
  Native desktop review decides the lobe's final contour and opacity; a
  mockup or synthetic SVG test cannot establish real-window performance.

## Proposed window composition

> **Historical since 2026-09-23** — the graph is drawn in the Center's
> right pane under the View dropdown; see the [merge record](../archive/MAP_MERGE_PLAN.md).

The 2026-09-22 user decision replaced the earlier two-row header, permanent
detail column and compact footer: the window is titled **Citations & References
Map**, all controls sit together (in one toolbar row until 2026-09-23, since
then in a collapsible left column, one control per line): a
References Map / Citations Map dropdown
first, then the membership filter (All References or All Citations following
the mode, In Library, Not in Library) and a
Graph View / List View dropdown (the loaded-work search box, the Unresolved filter choice
and the Map's Open in New Window button are withdrawn per the same review),
the read action is
one **Refresh Map** button, **Back** carries a Back to… history dropdown, the
detail card floats over the graph only while a paper is selected, and the
footer's phase/counts/legend moved into an on-demand **More Information**
panel. A contextual expansion strip appears only when needed and owns every
resume action.

```text
Citations & References Map                                        [window controls]
A: current center title
[References Map      v] [All References v] [Graph View v] [Fit] [Refresh Map]
(dropdown chevrons sit at the button's right edge, 2026-09-23)
[Back][v] [More Information]
Expanded: [B references · Continue · Collapse]
+---------------------------------------------------------------+
|                                                 +-----------+ |
|            Graph or paper list                  | Selected  | |
|                                                 | paper     | |
|                                                 | (floating)| |
+---------------------------------------------------------------+
```

This wireframe specifies information hierarchy, not final pixel dimensions.
References/Citations are paper-view choices; collection view instead shows the
collection path and Include subcollections control. Do not show irrelevant
paper-mode controls for a collection. Toolbar View switches graph/list and
connection emphasis; filters contain local membership, year and loaded depth.
The feature plan defines their scope-preserving behavior.
The year filter includes an explicit Include unknown year option, initially on;
an unknown year is never treated as zero. Local-only filtering includes known
local seeds even if their remote identity is unresolved, and explains that
unresolved external nodes cannot yet be classified as local.

Selected filters remain visible when results are empty. The expansion
strip can collapse long histories behind a Show expansions control rather than
consume the canvas. Each chip names its source paper and direction, with the
full title available on focus/hover. No expansion strip is shown for a base graph.

The detail card floats over the graph with a bounded width and appears only
while a node is selected (2026-09-22 decision; no permanent column or selection
hint). The bottom-drawer variant for narrow windows was withdrawn 2026-09-23:
the card is capped at the surface width minus its insets and shrinks with a
narrow window, and the controls column collapses, so the card never has to
move to the bottom edge. The window imposes no minimum size.
Graph and list are alternate main views, not three permanently competing
columns. Final spacing must be reviewed at actual Zotero scaling.

## Window and interaction

> **Historical since 2026-09-23** — no Map window, mode dropdown, Graph /
> List choice, Back history or cross-window handoff exists.

Use a dedicated non-modal Citations Map window with its own lifecycle. Closing
Citations Center must not close Map; opening Map must not replace Center or
alter its filters. Entry actions may originate from a paper, a collection or
Citations Center or References Center. Repeatedly opening an already displayed base target should
activate its Map rather than create accidental duplicates. The Map's own
Open in New Window button was withdrawn on 2026-09-22, so the UI no longer
offers comparison windows; the routing layer still supports independent
windows internally. A Map window owns its requests and view state.
Match existing windows by their currently displayed target and scope; since the
2026-09-22 single-window decision, direction is no longer a reuse key. If explicit
duplicates exist, activate the most recently focused matching window. Opening
an existing Map preserves its expansions, filters and viewport. Use as center
changes that window's displayed target rather than leaving a stale registry key.
An A/References entry switches an existing A/Citing window's mode in place
instead of opening a second window. Shared entry and
reveal behavior is owned by the [Reference/Map handoff contract](REFERENCE_CENTER_PLAN.md#map-handoff-contract),
including pending-window reuse and preserving filters during explicit node reveal.
In-window References/Citations controls stay in the current window, saving each
mode's view; they do not activate another matching window. Use as center retains
the paper mode, or defaults to References when leaving a collection map. Back
restores the previous scope. A newly invoked entry's explicit direction takes
precedence over the default References mode.

Single click selects a node and opens/replaces the one detail card. It does not
navigate Zotero, mark citations read or open another window. Hover shows only
short bibliographic identification; it neither fetches neighbors nor steals focus.
Dragging moves a node; background drag pans; zoom preserves selection. Keyboard
selection in the list opens the same card. Escape closes the card or current
menu without changing graph scope. External navigation requires an explicit action.
The first paper view defaults to References. An unmatched root opens a useful
local-information card with an explicit resolution failure, not a fabricated
empty citation neighborhood. Closing Map releases its in-memory view/history;
restoring complete sessions across application restarts is outside the first scope.

Use an embedded graph surface because Zotero has no built-in citation-graph
widget. Prefer native window, control and navigation mechanisms around it. Use
a docked card rather than nested system dialogs or accumulating floating cards;
its position remains stable while the graph pans or resizes.
The same card serves graph and list selection. It overlays part of the canvas
while open, with a clear close control and usable list access; do not add a
second detail window or repeatedly recenter the graph to make room. The card's
width cap and the collapsible controls column keep the card and canvas usable
side by side (2026-09-23).

If a filter hides the selected node, keep its card with a Hidden by filters notice;
do not silently clear filters or keep drawing that node as another exception.
If collapse or refresh removes it from scope, clear selection and return focus
to a stable control. A reveal request can select a loaded but filtered-out work
and show its card with the same notice; revealing it requires an explicit
filter change.
Local membership updates can change local-only visibility, with updated counts
and stable positions for surviving nodes; they do not modify exploration scope.

## Nodes, edges and visual meaning

- Root: a distinct outer halo and persistent label. Other nodes use a uniform
  default size; global citation count is not silently encoded as importance.
- Membership: an icon/badge plus accessible text, optionally reinforced by
  color. Distinguish In this collection (collection scope), In local library,
  No local match and Unresolved/checking. No DOI alone does not mean absent.
- Labels: author/year plus a short title at useful zoom levels; full title for
  the selected node and in its card. Reduce overlapping labels as zoom decreases.
- Edges: thin solid directed lines for retrieved citation facts. Highlight the
  selected node's incoming/outgoing edges and fade unrelated edges. An edge
  tooltip states which paper cites which; no similarity or inferred edge is mixed
  into this view. Reciprocal edges and cycles must remain representable.
- Layout: keep A central for the initial one-hop graph and spread its neighbors
  with collision handling. Do not claim that force-layout distance means semantic
  similarity. On expansion keep existing positions as stable as practicable,
  placing new nodes near their expansion source. Re-layout is explicit; avoid
  continuous animation and full recentering whenever a batch arrives.

Level is shown in the card and scope controls; optional level outlines may help,
but concentric positioning is not required. Year coloring, citation-count sizing
and alternate time layouts can be considered later rather than overloading the
initial legend.

## Detail card and local navigation

> **Partly historical since 2026-09-23** — the node card's decided content
> and its four actions are in the [merge record](../archive/MAP_MERGE_PLAN.md#the-node-card);
> the Locate / View … in Center rows below are withdrawn.

The card contains full title, authors, publication year/date, venue, DOI or
OpenAlex ID, relation to A, base/expansion provenance, and local membership.
Distinguish OpenAlex's global cited-by count from incoming/outgoing edges within
this map. Show unavailable values as unknown, not zero. Offer Official Page and
OpenAlex links when available; abstract is optional and fetched on demand.

Local matches show library names and full collection paths. Display the local
instances returned by the [feature plan's identity contract](CITATION_MAP_PLAN.md#data-and-module-boundaries);
the renderer must not infer matches from titles or duplicate nodes by location.
An unresolved remote identity does not remove navigation for a known local seed.
Show remote resolution and local membership separately. When an edge retains
older source evidence after a partial refresh, its details expose that source
time; a successful refresh elsewhere must not make it appear newly verified.

| Local destination                 | Proposed Map action        | Behavior                                                  |
| --------------------------------- | -------------------------- | --------------------------------------------------------- |
| One item, one collection          | Open in Collection         | Select the existing item in that collection in Zotero     |
| Multiple collections for an item  | Open in Collections...     | Choose an actual full-path location, then select the item |
| No collection membership          | Open in Library            | Select the existing item in its library                   |
| Multiple item instances/libraries | Open in Locations...       | Choose library/item/location explicitly                   |
| No confirmed match                | No local-navigation action | Keep external links; unresolved identity is explained     |

These actions navigate to Zotero; they do not open a PDF, move an item or add it
to a collection. Keep Map open with its view preserved. Reuse the existing
navigation resolver and revalidate targets at activation. Map labels can use the
requested Open wording without renaming Center's existing Show in labels.
Do not enumerate the entire library in an item's location menu; large destination
lists need a real scrollable chooser or the docked card's scrollable list.

Importing an external node is not required for the first read-only map. If added
later, reuse the current explicit destination/import workflow and duplicate
checks; membership then refreshes without reloading or resetting the graph.
An explicit View This Work's References action opens the selected paper as a
[References Center](REFERENCE_CENTER_PLAN.md) target. For a direct-reference B in
A's References Map, Locate in A's Reference List instead opens A and requests B's
card. Eligibility, reuse and hidden-result handling follow the
[handoff contract](REFERENCE_CENTER_PLAN.md#map-handoff-contract). Neither action
changes the Map root; its own list view still shows the graph's eligible nodes.

Citations Center integration has a separate [technical contract](CITATION_MAP_PLAN.md#citations-center-integration).
For A's Citing Map, a direct citing B can offer Locate in A's Citing List. Opening
the root or selected work as its own Citations Center target requires an eligible
local item; remote-only nodes retain Map exploration and external links. Use
secondary menu entries and explicit item/library selection for ambiguous local
contexts. Do not show unread badges or Mark as Read in the initial Map.
Center filters are preserved on return, with an explicit recovery action when
they hide the target. Never confuse this action with Graph/List view switching.

## State presentation

| State                          | Main presentation                                                 | Available interaction                         |
| ------------------------------ | ----------------------------------------------------------------- | --------------------------------------------- |
| Initial loading                | Target title, progress and a short explanation of what is loading | Cancel and local target details               |
| Nodes available, edges loading | Existing nodes plus a Relationships loading notice                | Select, navigate and inspect loaded works     |
| Partial/cancelled              | Retained graph/list with loaded counts and Partial status         | Continue where supported; change display      |
| Request failure                | Concise inline error attached to the affected load/expansion      | Retry failed work; keep existing graph usable |
| Rate-limit pause               | Paused status and known retry availability                        | Inspect/filter locally; resume when available |
| Successful empty neighborhood  | No works returned by source, with the root still shown            | Switch direction or inspect root              |
| Filters hide all results       | No matches for current filters, with Clear filters                | Keep scope; restore visibility                |
| Unresolved root or local match | Explicit unresolved badge and explanation                         | Known local navigation/links where valid      |
| Existing graph refresh failure | Previous source time and Failed to refresh notice                 | Keep prior graph and Retry                    |
| Graph renderer/layout failure  | Same-scope list/detail view and a Graph unavailable notice        | Inspect/filter locally; Retry Graph Rendering |

Use persistent inline state near its affected region rather than repeated modal
alerts. Loading counts must not pretend that an unknown total is zero. Separate
scope data progress from the layout calculation so arranging nodes is not shown
as downloading more papers. The [feature plan](CITATION_MAP_PLAN.md#data-loading-and-completeness)
defines which results may be called complete.

Footer Stop loading cancels current-view network work while retaining accepted
data; an expansion's own Cancel affects only that operation. Removing its chip
means Collapse and may remove dependent scope, as defined in the feature plan.
After cancellation, offer Continue for remaining work. Zero newly added works
is a successful expansion result when its neighbors were already present.
For model-size or rendering limits, explain which limit was reached: loading
can pause independently of switching to list view. Do not promise that list
view permits unlimited loading. Retry/continue controls identify the affected
operation rather than restarting every query in the window.
During refresh, progress describes the staged replacement; displayed membership
keeps its older source time until that operation commits. A rendering retry is
separate from Refresh and never downloads citation data. Disclose removal of old
Back entries under memory limits. If an inactive mode view expired, explain that
when it loads a fresh base; do not imply its earlier expansions were restored.

## Input, theme and sizing details

- Keep toolbar controls and textual labels consistent with native Zotero controls.
  Use theme-aware background, text, border, selection and focus colors. Custom
  graph colors supplement icons/text rather than encode membership by color alone.
- Distinguish pointer selection, keyboard focus and the root marker. Hover is
  optional information; every action and full title must also be reachable by
  keyboard or the list/detail card. Do not make double-click necessary.
- Maintain visible focus and predictable toolbar/list/card tab order. Closing
  the card returns focus to its initiating node/list row; menus close before
  Escape closes the card. Respect reduced-motion preferences for layout changes.
- Treat titles, authors and venue names as text. Long titles and collection paths
  wrap in the card; canvas labels may truncate, with the full label accessible.
  Paper content must not become executable markup.
- Show concise author/year/title on nodes and complete bibliographic identity in
  the card. Localized labels must fit English and Simplified Chinese without
  fixed widths based on one language. Placeholder typography must not resemble
  a confirmed zero count or a real article title.
- Keep the card title and close control visible while its content scrolls. Group
  bibliographic details, local navigation and graph exploration distinctly;
  show actions unavailable in the current state with an adjacent reason where
  useful, rather than leaving a row of unexplained disabled buttons.
- Dragging and batch arrival do not continuously re-fit the viewport. Fit view
  and Re-layout are distinct: fitting changes the camera, rearranging changes
  node positions. Neither operation expands scope or changes citation facts.

## UI review deliverables

The [interactive detail mockup](../../artifacts/citation-map/reference-map-details.html)
provides synthetic References Center / paper Map flows. Review the following
presentation details against it:

- The root remains visually distinct from the selected node; clicking another
  node changes detail, not graph center. Membership is also written as text.
- Card relation counts explicitly say **Within this map**; they are not global
  citation totals or counts inferred from the currently visible filtered subset.
- Locate in A's Reference List and View B's References name different actions.
  A hidden destination produces a notice and an explicit filter reset, preserving
  the user's current filters until then.
- Local filtering keeps the root as context. Existing node positions remain
  stable when an expansion adds nodes or a filter hides them. A selected hidden
  node retains its detail and a clear explanation.
- Detail never moves below the canvas (the narrow-window drawer was withdrawn
  2026-09-23 in favour of a window minimum). Do not squeeze full
  bibliographic text into node labels or make hover the only way to read it.

The mockup intentionally omits collection view, graph camera/history, actual
loading and native multi-window behavior; it does not complete those review
deliverables. Its rendering-failure design option is a scenario illustration,
not an exercised graph-library failure. UI review must still cover those gaps.

Before implementation, review one wireframe/mockup covering the paper base view,
collection view, selected-node card and expanded graph, then variations for dark
theme, a narrow window, long labels and partial/error states. Illustrative papers
must be synthetic or clearly marked as examples. Mockups, if created, belong
under a linked `artifacts/citation-map/` directory, not a second requirements file.

The [feature acceptance examples](CITATION_MAP_PLAN.md#acceptance-examples-before-release)
remain the single checklist at this stage; do not copy a parallel pass/fail list
here. Runtime validation results belong in the commit message, engineering status in the
handoff. The mockup cannot establish actual Zotero behavior or performance.
