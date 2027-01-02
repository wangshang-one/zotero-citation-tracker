# Map region and radial layout plan

> **Record, not instruction.** Stages 1 and 2 were carried out on
> 2026-09-23 (validation is in [the changelog](../../CHANGELOG.md#unreleased));
> stage 3, the desktop acceptance, is open and tracked in
> [the roadmap](../validation/CITATION_CENTER_TEST_CHECKLIST.md#what-only-the-daily-use-shows). For current behaviour read
> [the product design](../design/CITATION_MAP_DESIGN.md#map-views-and-reads).
> The user's first desktop look found the rings unreadably small with 50
> direct citations and, once readable, too thin in information; the same
> day the Map became rings of publication years with unlabelled nodes sized
> by citation count, a green dot for library copies, screen-pixel sizes,
> faint cross-edges and upstream / downstream colouring on selection (the
> compact grid and a layout switch were tried and withdrawn), and the paper
> block above the region was withdrawn as repeating the list, and the Map's
> pane became a scrolling stream (the frame, the node card, the graph card)
> with the floating card and the expansion strip gone; a day's detour that
> put the cards in the left pane was reversed, the left pane being the
> primary sidebar — recorded in the product design, not in this plan.

On 2026-09-23, after the Map became a view of the Citations & References
Center ([merge record](MAP_MERGE_PLAN.md)), the user reviewed the hosted
graph on the desktop and asked for its next form: the graph is drawn in a
**bounded region** of the right pane under the paper block instead of taking
the whole pane, the paper block stays and follows the graph's centre, the
region follows the left pane's collapse, a small cluster of symbol buttons
in the region's corner gives fullscreen, exit and "back to the paper", and
the layout should make the citation **levels** readable (the user asked
whether a sphere would). This plan owns the proposed design, its stages and
completion criteria. Engineering status belongs in
[the handoff](../../handoff.md); implemented behaviour belongs in
[the product design](../design/CITATION_MAP_DESIGN.md#map-views-and-reads); the
graph's data contracts stay in [the Map plan](../plans/CITATION_MAP_PLAN.md) and the
visual encoding of nodes and edges in [the UI plan](../plans/CITATION_MAP_UI_PLAN.md).

## Proposed design

### The right pane in a Map view

Today a Map view is the button row and then the canvas, which fills the
pane and hides the paper block. Proposed rows, top to bottom, all inside the
pane's shared inset (`--cc-pane-inset`) and rhythm:

1. **The button row** — View, Filter, Show in Collection / Library, Refresh
   Map (Fit View moves into the region's corner cluster, see below).
2. **The paper block** — the same `CitationCenterPaperBlock` the list views
   show (title, "date · venue", DOI, monitoring since / last checked), fixed,
   not scrolling. It names the graph's centre. **Set as Current Paper** on a
   node already selects that work; with the block on screen it redraws to
   the new paper at once, and the left list follows as it does today.
3. **The expansion strip** — only while it has entries (the selected node's
   Expand entries, Continue, one row per branch), a wrapping row 8px below
   the block, as today. It stays outside the region so the canvas edge is
   straight.
4. **The Map region** — a rounded rectangle with the cards' border and
   background, filling the remaining height (minimum 240px), 8px below the
   row above it. Inside it the graph is as free as today: pan, zoom, node
   drag, keyboard selection, the floating node card, the drawing guards.
   Nothing about the canvas changes except its frame.

The Map footer stays at the bottom of the pane below the region, as every
pane's footer does.

### The corner cluster

Three square symbol buttons, 28px, sit in the region's top-right corner
inside it, 8px from its edges, above the canvas (the node card avoids that
corner). Each has a tooltip and an accessible label; none has a text label.

| Button            | Symbol | Does                                                                                                                                                                                                                                                                                                                    |
| ----------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Centre on paper   | ◎      | The camera returns to the default view: the current paper at the centre of the region at the default scale (the one a fresh graph opens with). Positions are untouched.                                                                                                                                                 |
| Fit View          | ⊡      | Today's Fit View: the whole visible graph inside the region. It leaves the button row so the graph's camera actions live together.                                                                                                                                                                                      |
| Fullscreen / Exit | ⛶ / ⤡  | The region alone fills the Center window's content area: the left pane, the button row, the paper block and the expansion strip hide; the Map footer stays at the bottom for progress and notices. The same button (now ⤡) and Escape restore the layout. The state lives for the window session and is not remembered. |

Fullscreen is **in-window** in this plan: the window itself keeps its size
and place, so Windows snap layouts and the user's other windows are not
disturbed. Whether the button should also take the window into the operating
system's fullscreen (`window.fullScreen`) is an open question below. While
fullscreen, Set as Current Paper still works (the region redraws around the
new paper); the View dropdown is out of reach until exit, as intended.

### Following the left pane

The region is a row of the right pane's grid, so collapsing or expanding the
left pane, dragging the divider or resizing the window resizes it. A
`ResizeObserver` on the region tells the renderer, which keeps the world
point at the region's centre where it is and keeps the scale — the graph
neither jumps nor re-fits on its own. Fit View and Centre on paper are the
explicit ways to re-frame.

### Radial layout: rings by level

The user asked whether a spherical structure would show the citation
hierarchy. A 3D sphere is not proposed: the renderer is a locally bundled
SVG with no graph dependency (a project rule), a sphere occludes its own far
side, and node drag and label reading on a projected sphere are worse than
on a plane. The same reading — "how far from my paper is this work" — is
given on the plane by **concentric rings**:

- The current paper sits at the centre with its halo.
- Ring _k_ holds the nodes at exploration depth _k_, which the graph model
  already computes from accepted exploration paths (`citationGraph.ts`,
  `depths`): the base neighbourhood (direct references, or direct citing
  works) is ring 1; a branch expanded from a ring-1 node lands on ring 2;
  and so on. Citation cross-links never move a node to another ring.
- Ring radius grows with the ring's node count so that neighbouring nodes
  keep a minimum arc distance (labels stay readable); the rings are drawn
  faintly with a label at the top ("References" or "Cited by" for ring 1
  in the view's direction, "2 hops" beyond).
- Angular order: nodes group around the angle of the node whose expansion
  admitted them (their parent), so a branch reads as a wedge; within a
  group, newest publication first, clockwise. Ring 1 (all children of the
  root) is ordered by publication date alone.
- Edges keep today's encoding (citing → referenced, the selected node's
  edges highlighted) and are drawn as straight lines; the direction arrows
  are unchanged, so a mixed-direction expansion (Expand Citing Works on a
  references map) still reads correctly: the ring says the distance, the
  arrow says the direction.
- Positions stay per session and draggable: dragging a node off its ring
  is allowed and kept; new nodes admitted later are placed on their ring
  without moving the others; a filter hides nodes and leaves gaps; Refresh
  Map keeps retained positions. Nothing re-packs the rings behind the user's
  back. Centre on paper moves the camera, not the nodes.

The ring layout replaces `placeGraphNodes`' collision-spaced spiral for
initial placement only; the drawing guards (200 nodes, 2000 edges) and the
list of retained facts are unchanged.

## Boundaries

- No stage writes to `zotero.sqlite` or to item metadata, tags, notes or
  collections; a Map read still records nothing.
- No new remembered preferences: fullscreen, the camera and the positions
  live for the window session.
- The relationship service, the graph model and `PaperMapSession` are
  unchanged; the stages touch `mapPane.ts`, `citationGraphSvg.ts`,
  `citationGraphLayout.ts`, the controller's Map hosting and the
  stylesheet.
- Every stage ends with the native relationship suite and the full suite
  green, a fresh export and a changelog record before the next begins.

## Stages

1. **The region.** The paper block and the expansion strip above a bounded
   region that fills the rest of the pane; the region follows the layout
   through a `ResizeObserver` with the camera kept; the corner cluster with
   Centre on paper, Fit View (withdrawn from the button row) and in-window
   Fullscreen / Exit with Escape. Complete when the Map fixtures pass
   against the region (block shown and updated by Set as Current Paper,
   the three buttons, fullscreen hiding and restoring the other panes).
2. **Rings.** The radial initial placement by exploration depth with ring
   guides and labels, parent-wedge angular order and per-ring spacing;
   retained positions, drag, filter gaps and Refresh unchanged. Complete
   when the layout fixtures assert ring membership by depth, the order
   within a ring and that retained positions survive a redraw.
3. **Acceptance.** Desktop review on a real graph: the region under the
   block, collapse and divider following, fullscreen and exit, Centre on
   paper, Fit View, the rings with a two-hop expansion, drag off a ring.

## Acceptance

- The paper block is visible in both Map views and changes with Set as
  Current Paper; the graph never covers it.
- The region resizes with the left pane and the window without moving the
  graph's centre or scale; Fit View and Centre on paper re-frame explicitly.
- Fullscreen shows the region alone with its footer; Escape and the corner
  button restore the layout; nothing is remembered.
- Rings read as levels: ring 1 is exactly the base neighbourhood, a branch
  is a wedge on the next ring, and a node dragged off its ring stays put.

## Open questions

Decided 2026-09-23 as proposed: in-window fullscreen only, Fit View leaves
the button row for the corner cluster, and ring 1 is one ring ordered by
date.

- Whether Fullscreen should also put the window into the operating
  system's fullscreen (proposed: no, in-window only; an OS fullscreen can be
  added later as a second step of the same button if wanted).
- Whether Fit View should stay in the button row as well (proposed: no,
  the corner cluster is the graph's camera toolbar; the row keeps the
  actions that read or change data).
- Whether ring 1 should be split into two half-rings when both directions
  are present around the root (references left, citing works right;
  proposed: no, one ring ordered by date, the arrows carry the direction).
