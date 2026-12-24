# Citations & References Map merge plan

> **Record, not instruction.** This plan was carried out in full on
> 2026-09-23 (stages 1–5 and the closing review; validation is in
> [the changelog](../../CHANGELOG.md#unreleased)). For current behaviour read
> [the product design](../design/CITATION_CENTER_DESIGN.md#citation-tracker)
> and [the README](../../README.md#browse-a-papers-map). The open questions
> below were resolved as proposed: the Map filters offer no Unread choice,
> and a paper's expansions survive Set as Current Paper under the shared
> budget. One placement was reversed the same day, after the merge: the
> View dropdown leads the **right pane's button row** again, before
> Filter, not the left pane's header row; everything else about the view
> (global, four names, both panes following it) stands. The left pane's
> Unread filter, withdrawn in stage 1, was restored the same day, the
> Monitored filter renamed Monitoring and Refresh All renamed Check All
> (user decisions).

On 2026-09-23, with the Center merge complete, the user judged the separate
Map window a mistake: the Citations & References Center already holds the
paper, the direction, the library filter, the node details and the list, and
the Map only draws the same relationships as a graph. The Map therefore
becomes a **view** of the Center — the graph is one more way to show the
selected paper's citations or references — and the standalone Map window,
its mode and Graph/List controls, its Back history and every cross-window
handoff go away. This plan owns the decided design, the stage order and the
completion criteria. Engineering status belongs in
[the handoff](../../CODEX_HANDOFF.md); implemented behaviour belongs in
[the product design](../design/CITATION_CENTER_DESIGN.md#citation-tracker);
the graph's data contracts stay in [the Map plan](../plans/CITATION_MAP_PLAN.md).

## Decided design

### One global view, chosen in the left pane

The View dropdown moves from the right pane's button row to the **first
position of the left pane's header row**; it is the window's highest-level
state. Its four choices name the content and its form:

1. **Citations List**
2. **Citations Map**
3. **References List**
4. **References Map**

The view is global: switching the view keeps the selected paper, selecting a
paper keeps the view. The per-paper view memory of the Center merge is
withdrawn. Both panes follow the view: the left pane's list filters and its
Refresh All, and the right pane's button row. The header row stays one row
(user decision): View, the filters that apply, Refresh All where it applies,
and the collapse toggle at the right end; like every toolbar row it clips at
its end rather than wrapping when the pane is narrower than the row. While
the left pane is collapsed only its toggle shows; the view is switched after
expanding it.

### Left pane per view

| View                            | List   | Filters and actions            |
| ------------------------------- | ------ | ------------------------------ |
| Citations List, Citations Map   | papers | Recent, Monitored, Refresh All |
| References List, References Map | papers | Recent                         |

Unread is not a left-pane filter any more: the Citations List's own Unread
filter choice covers it (user decision). Monitored and Refresh All are
citation-monitoring concepts and do not appear under the References views.
The list itself, the Recent history, the divider, the ratio and the collapse
toggle are unchanged.

### Right pane per view

| View            | Button row                                                                                                                                   |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Citations List  | Filter (All Citations, Unread, In Library, Not in Library), Show in Collection / Library, Refresh Citations                                  |
| References List | Filter (All References, In Library, Not in Library, Unresolved), Show in Collection / Library, Refresh References / Continue / Reload Source |
| Citations Map   | Filter (All Citations, In Library, Not in Library), Show in Collection / Library, Fit View, Refresh Map                                      |
| References Map  | Filter (All References, In Library, Not in Library), Show in Collection / Library, Fit View, Refresh Map                                     |

The **Open in … Map** button is withdrawn: switching the view is the way to
the graph. Refresh Map re-reads the graph's base membership as today's
Refresh Map does and is disabled while a read runs; the footer's progress
row carries the run.

### The graph surface

The Map view scrolls nothing: below the button row the right pane is the
graph canvas the Map window draws today, with the same self-drawn SVG
renderer, the same expansion strip (expand / collapse one-hop branches,
Continue for an interrupted branch) and the same floating node card. Kept:
the canvas, the expansion strip, Fit View, the node card, drag and keyboard
focus. Withdrawn: the References Map / Citations Map dropdown (the view),
Graph View / List View (the List views), More Information (its counts move
into the node card and the footer), Back and its history dropdown (the
left list and Recent are the history), Open in New Window, and every
Locate / Return / Use as Center handoff between windows.

The map's own left controls column and its collapse toggle disappear with
the window; the canvas takes the whole right pane below the button row.

### The node card

The floating node card keeps its form (a card over the canvas, closed by ×
or by selecting nothing) and is redesigned inside, because most of what it
lists today is now on the window's buttons. Content: title, "date · venue",
DOI, the library badge with the paper's location path, and the branch state
(expanded, pending, unavailable). Actions, at most four:

- **Show in Collection / Library** — only for a node with a local copy.
- **Official Page** and **OpenAlex** — as on the cards.
- **Set as Current Paper** — the node joins the Recent list and becomes the
  selected paper; the view does not change, so the graph redraws around it
  (this replaces Use as Center and the Back history).

Expand / Collapse for the node stays in the expansion strip, not in the
card.

### Sessions, budgets and memory

The `PaperMapSession` (one per paper and direction) moves under the window's
controller the way `ReferenceCenterModel` did: sessions are created when a
Map view first shows a paper, retained under the shared capacity budget with
the same eviction, suspended when another paper or view shows, and disposed
with the window. Positions, expansions and the filter belong to the session
for the window's life. No history frames exist. The relationship service,
queue, capacity rules and the graph model (`citationGraph.ts`,
`citationGraphLayout.ts`, `citationGraphSvg.ts`) are unchanged.

### Footers

The Map view reports through the right pane's footer exactly as the other
views do: the progress row with its stop control while a read runs, brief
notices for scope and budget conditions, sticky failures until they clear,
and the attention colour on Refresh Map while a read has failed. The node
card carries no notices.

### Entry points

The item context menu's opening group becomes **Open in Citations List**,
**Open in Citations Map**, **Open in References List**, **Open in References
Map** (the same four names as the view), each opening the one Center on that
view for the selected paper (the Map entries need a valid DOI, as today).
The card More… menu keeps its four entries; its two Map entries switch the
view instead of opening a window. The global entry is unchanged.

### Collection maps are withdrawn

The user decided against a collection view. The collection context menu
loses **Open Collection in Map**; `collectionMapSeeds.ts`,
`collectionMapSession.ts`, their fixtures and the collection scope of the
graph are removed. Monitoring a collection is unaffected.

## Boundaries for every stage

- No stage writes to `zotero.sqlite` or to item metadata, tags, notes or
  collections; a Map read still never touches baselines, result caches or
  unread state.
- No new remembered preferences: the view, the sessions and the node card
  live for the window's session.
- The graph renderer, layout and model are reused as they are; the stages
  move where they are hosted and what surrounds them.
- Every stage ends with the native relationship suite and the full suite
  green, a fresh export and a changelog record before the next begins.

## Hosting decision

The Map view is hosted by the Center's controller (`resultsDialog.ts`) the
way the References View is: the drawing and interaction part of
`paperMapWindow.ts` (canvas, expansion strip, node card, Fit View, drag and
keyboard focus) is extracted into a `MapPane` component with a small host
interface (window, the session for the selected paper and direction, the
filter, a render scheduler, a reporter, and "set as current paper"), and the
controller owns the sessions, the view switch, the button row and the footer.

## Stages

1. **View in the left pane.** The View dropdown moves to the left pane's
   header row with the four names; the list filters and Refresh All follow
   the view; the right pane's button row follows the view for the two List
   views; the per-paper view memory is withdrawn. Map views are present in
   the dropdown but open the existing Map window until stage 2. Complete
   when the Center fixtures pass against the moved dropdown and the
   view-following rows.
2. **MapPane.** The Map window's canvas, expansion strip, node card and Fit
   View become a component that takes a container, a session and a filter;
   the Map window renders through it. Complete when the Map window's
   fixtures pass unchanged.
3. **Map views in the Center.** The controller hosts `MapPane` for the two
   Map views with sessions per paper and direction, the Filter / Show in
   Collection / Fit View / Refresh Map row and the footer; the item menu's
   Map entries and the card menu's Map entries open the views. Complete when
   the Map fixtures, adapted to the Center, pass against the hosted views.
4. **Node card redesign.** The card's content and its four actions,
   including Set as Current Paper; Use as Center, Back, More Information
   and the Locate / Return actions are deleted. Complete when the node-card
   fixtures assert the new content and actions.
5. **Retirement.** Delete the Map window, its document and stylesheet, its
   registry and routing, the collection map modules and fixtures, and the
   handoff fields (`citationWindowKey`, `referenceOrigin`, `citationTarget`
   as window hints); update the product design, README, the Map plans'
   window sections (frozen notices), the checklist and the document index;
   freeze this plan.

## Acceptance

- Desktop review: the four views from the left pane, both panes following
  the view, the graph filling the right pane, Fit View, the expansion strip,
  the node card's content and Set as Current Paper, and the four item-menu
  entries.
- The graph's reads still record nothing (the local-state fixtures).
- Windows snap tiling, the divider, the collapse toggle and the shared
  ratio behave as they do today; a Map view under a narrow window shrinks
  its canvas rather than the window refusing the size.

## Open questions

- Whether the Map views' Filter should also offer Unread for a monitored
  paper's citations (proposed: no; Unread is a list concept).
- Whether a node's expansion state should survive Set as Current Paper for
  the previous paper (proposed: yes, its session is retained under the
  budget like any other).
