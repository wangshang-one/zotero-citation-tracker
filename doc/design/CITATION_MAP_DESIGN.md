# Citation Map design

Extracted from [PRODUCT_BEHAVIOR_DESIGN.md](PRODUCT_BEHAVIOR_DESIGN.md) on 2026-11-10.
This document owns the following current behavior or acceptance sections;
extraction changes no implementation or recorded validation outcome.

## Decided by the user

Binding until the user changes it; the rest of this document changes under the usual rules.

- **`map-lines`** (2026-12-22, changed 2026-12-25). Static arrows, or a moving flow from the cited work to the work that
  cites it, as a soft glowing point or a comet with a fading tail; a line carries one. Point and comet both stay; the
  point is a small round light without a rim. Three choices: the state (Dynamic, Static), the style (light point or comet
  when dynamic, arrows when static) and the colour (aurora, the default, and ice). Unread works have a smaller glow and a
  breathing that can be seen. The models settle colour, glow, speed and the like.
- **`map-scope`** (2026-12-22, changed 2026-12-25). Both Maps can show only the works saved in the library. The choice
  stands in one dropdown together with All, Unread and Not in Library, not as a switch beside a filter.
- **`map-layouts`** (2026-09-28, changed 2026-12-22 and 2026-12-25). The year rings are one set, always centred on the
  paper of the Map, its star, and depth gets no rings of its own. Beside them stands a second, free layout by citation
  relations, freely switchable. The two are chosen in a dropdown that stands first in the corner, each with a symbol:
  Orbits (轨道) and Clusters (星团). [Multi-hop design](../plans/CITATION_MAP_PLAN.md#multi-hop-year-map-redesign).
- **`map-views`** (2026-12-22, changed 2026-12-26). Citations Map and References Map are views of their own with the same
  logic and style. A third shows both lists at once, Level 1 only, with the references and the citing works told apart by
  colour, on the arrows and on the light; the models settle the details. Since 2026-09-23 the Map is a view of the one
  window, without a window of its own and without Maps of collections.
- **`map-positions`** (2026-12-26). A work in the Map is its star, a planet or a moon, and can be moved freely between the
  three, but there is always one star. Three buttons with symbols set the position: a centre and two orbits with the own
  place in orange. At most three levels. The years on the rings can be shown or hidden.
- **Not wanted for now:** the connection between two papers that do not cite each other, over the works between them
  (tried on 2026-12-26).

Not the user's, but part of the scope: similarity graphs and ranked recommendations are outside the Map.

## Citation graph model

The pure [graph model](../../src/modules/citationGraph.ts) owns normalized OpenAlex
nodes, paper/collection base membership, one-hop expansion ownership and directed
evidence. It has no network, Zotero item/window objects or monitoring state and
feeds the Center's Map views. Local collection placeholders use namespaced
library/item-key IDs; the collection scope that used them was withdrawn on
2026-09-23 (below).

Scope and facts are separate: reference hydration adds only edges between
in-scope nodes. Expansion depth follows accepted exploration paths from the
base, not citation shortcuts. Collapse traverses surviving ownership from the
base, removing disconnected cycles while preserving shared branches. Accepted
relations between surviving nodes remain available after collapse; explicitly
reopening a completed retained neighborhood reuses its facts.

Neighborhood operations use identity-checked tokens. Initial citing pages publish
progressively; refresh stages replacement membership until completion. Pause
retains accepted progress/staging and Continue issues a new token, rejecting late
replies. Unavailable reads do not prove an empty neighborhood. A complete outgoing
reference list is one observation; incoming pages retain their individual revision
and time. Cursor validation, totals, failures and request scheduling belong to the
Map read session and existing relationship reader.

An edge record always runs from citing to referenced work, whichever way
the Map draws its arrow. Hydration and neighborhood reads
of the same outgoing list contribute only their newest accepted revision;
independent incoming evidence remains distinct. Conflicting accepted complete
lists mark an edge as disputed while preserving its supporting timestamps. A
metadata-only or unavailable reference read does not erase positive evidence.

Immutable snapshots retain membership and source revisions for history restoration.
Restoring a snapshot invalidates prior operation and hydration tokens. The list
and eventual canvas share a visibility projection: filters never alter scope or
depth, the paper root can remain a labelled context node, and hidden nodes
never create shortcut edges. The Center's controller owns retained sessions
and view state as described below; remaining acceptance belongs to the
[implementation plan](../plans/RELATIONSHIP_IMPLEMENTATION_PLAN.md).

### Collection maps (withdrawn)

The user decided against a collection view on 2026-09-23
([merge record](../archive/MAP_MERGE_PLAN.md#collection-maps-are-withdrawn)): the
collection context menu's Open Collection in Map entry, the collection seed
capture, the collection session and their fixtures were removed with the Map
window. The graph model keeps its collection-placeholder identities as data;
nothing uses them. Monitoring a collection is unaffected.

### Map views and reads

[PaperMapSession](../../src/modules/paperMapSession.ts) loads a confirmed root,
outgoing reference membership or bounded incoming pages, and reference-profile
batches for in-scope cross-links. It uses the shared service queue/cache and
reserves retained graph plus staging before accepting each candidate. Cancellation
invalidates late callbacks; Continue retains the last accepted cursor and pending
batches. A failed/partial incoming refresh keeps the old graph until completion.
Missing metadata and unavailable reference lists are separate from known empty
lists. Model-size guards are serialized-unit estimates, not measured heap limits.

The Map toolbar has separate Year and Level controls. Year All or a recent
3/5/10-calendar-year range changes visibility only. Level is 1, 2 or 3 and defaults
to 1.

**A work has one of three positions** (user decision 2026-12-26, in place of a chain of
First, Second and Third Core): the one Main Core, the paper of the Map; a
Sub-core; or neither. The reader's words for them are **star**, **planet** and **moon**,
in every text, label and notice; in the code they are `main`, `sub` and `none`.

- _Sub-cores._ Any other OpenAlex work of the accepted graph can be one, in any
  layer, also one found through another sub-core; their number has no limit, and
  the set keeps the order of choice. A local-only work cannot: there is nothing to
  read. A sub-core's direct neighbourhood in the Map's direction is read and shown
  beside what Level shows, one hop, also beyond Level 3; it shares the read that Level
  made of the same source.
- _Taking the role back_ removes only this role and what is shown for it alone, and
  starts no read. The way from the Main Core to a sub-core, the drawing's chain of
  parents, stays visible when Level is lowered or another role is taken back. Year
  and In Library apply to the works on the way; no line stands in for a hidden one.
- _A role ends by itself_ when no accepted relation reaches the work any more. This is
  checked against the whole accepted graph after each accepted replacement of the base
  or of a branch, and the footer says how many planets were lost. A failed or
  interrupted replacement changes nothing.
- _Another Main Core_ opens the Map of that work; the former Map keeps its state in the
  session.

Selecting a node alone never reads, and no filter changes what is read.
An open recent-year Map invalidates its display projection when the local
calendar year changes. Leaving the Map cancels that calendar wake-up until the
Map is shown again; Year All does not depend on that clock.

**One menu says which works are shown** (user decision 2026-12-25, in place of
the switch In Library | All of 2026-12-22 and a Filter beside it): All Citations or
All References, Unread Citations (Citations Map only), In Library, Not in
Library, in the order of the Citations List; exactly one is chosen. In Library
shows the root and every work saved
in any Zotero library, with the relations among them; only the root is exempt,
so a sub-core that is not saved is hidden too and keeps its role. It is a display projection:
reads follow Level, and layout, rings and sizes come from the whole graph, so
no work moves on a switch. The other three narrow the display under the scope
All: they share its camera, fit and notices. Unread within In Library is given up.

- _Choice._ The preference `mapScope` (`all` by default, `library`) holds for both
  Maps and is read when a window opens. Unread Citations and Not in Library are
  not remembered: they belong to one Map session and leave the preference as it is.
- _Counts._ Each entry counts the works at the current Level and Year without
  the root, before the drawing limit, whatever is chosen. A work whose membership
  is not known is neither In Library nor Not in Library. The limit and its notice
  follow the shown scope.
- _Membership._ It comes from the last finished scan of the library, which
  holds while a new one runs: every change in the library starts a scan, and
  the shown works must not vanish each time. The start of a scan therefore
  redraws nothing for membership, its end does. Before the first result and
  after a failed scan only the root is confirmed; a footer status then counts
  the works that can still be checked, and a work without a DOI cannot. With an
  index and works at this Level and Year, none of them saved, the status says
  that none was found. The locations in a card and the marks of monitored
  papers need the current index.
- _Way to a work._ A shown work without a visible line names in its card the
  works it was reached through, up the expansion parents without the root, or
  says that it was reached directly from the star. No substitute line is drawn.
- _Camera._ Each scope keeps its own per Map and layout. In Library fits the shown works
  when it first shows one, and Fit View does so there; under All it fits the
  whole graph.
- _Hidden selection._ The card of a selected work outside In Library says so and
  names All Citations or All References. Show in Map clears Year and the narrowing
  choice; it goes to All unless the work is saved and In Library is remembered.

A session retains separate base/branch cursors, failures and pending hydration.
The [exploration](../../src/modules/mapExploration.ts) decides what the session reads
next, one source at a time:

- _Order._ The base; then the sub-cores in the order of choice; then the sources of each
  layer before the requested Level, first those with the most lines to works of the
  accepted graph, then by ID. A request that runs is finished before another source is
  taken, and the source it belonged to keeps its cursor. A source whose card asks to
  go on comes first.
- _One run_ sends at most 200 requests to OpenAlex, as many as the Map can draw works.
  Every request that leaves the computer counts, pages, batches and the transport's own
  repetitions included, the base too; an answer from the cache does not. The session
  asks the exploration before each one, and a refusal pauses the read at its place without an
  error.
- _A new run_ begins with an act of the reader: the first read of a Map, a higher Level, a new
  sub-core, Continue or Refresh. While a run goes on these change what is read next but do not
  renew its allowance, except Refresh, which starts a run of its own. A redraw, leaving the Map
  and coming back, and a role taken back never renew it. After a Pause by the reader only Continue
  or Refresh reads on.
- _Failures._ A source that failed or stopped short is passed over and counted apart; Continue
  on its card, or the footer's Continue, repeats it, once for each press. That OpenAlex has no
  reference list of a work is an answer and not a stop: the source counts as unresolved, and only
  Refresh, or Continue on the card, asks for it again.

"Fully read through Level N" means that the base and every source of the layers
before N have their complete list and finished metadata. The footer reports it beside the
requested Level, with the pending and the unresolved sources, sub-cores among them, each
counted once; what is drawn changes neither. Before the first graph the base counts as one
pending source, or as one unresolved when its read failed. The row is there only while a source is
pending or unresolved. At Level 1 without planets there is one list, which the row names as in the Map of both.
Whenever no run goes on and a source is pending, failed or stopped short, the main button of the
toolbar is the one Continue, for the base and all other sources together; so a read that stopped can always go on,
whatever is drawn. Full view hides the toolbar, and there it stands in the footer. Refresh can be pressed whenever no read runs, also after a Refresh that was paused or
failed; the graph from before stands until the new one is accepted. The progress row is
visible only while a run goes on, also in the short turn between two of its sources, so that Pause
stays under the reader's hand. Source lookup is indeterminate until a count
is known, then citation/reference and metadata stages display their own true
completed/total counts. A completed branch cannot leave an animated bar or a
nonfunctional Pause behind.
The one-root Map has no secondary year rings or duplicate work nodes.

The underlying session still supports branch collapse for its collection-scope
owner and retains shared members and supported in-scope edges. Taking the role of a
sub-core back changes the view state instead of collapsing a potentially shared
branch. Operation bookkeeping is admitted before switching reads, and all
retained branch progress counts toward the shared session budget. No Map
operation deletes or changes a Zotero item.

Refresh reconciles the base before still-reachable enabled branches, in the order of
reading and within one run. Each paged replacement remains staged until
complete; paused/failed work retains its older readable membership. A collapsed
or orphaned branch is removed from the refresh queue. Continue resumes the active
operation; other incomplete branches remain individually resumable. Source title,
base count and base retrieval time remain associated with the root while the
operation indicator names the active branch. Center-return eligibility continues
to use direct base membership. Collection scopes reuse the same branch operations
with their independently captured base described above.

Since 2026-09-23 the graph is drawn by the Zotero Craft's
two Map views ([merge record](../archive/MAP_MERGE_PLAN.md)). The
[Map pane](../../src/modules/mapPane.ts) renders one session — the selected
paper in the view's direction — into the right pane below the
toolbar ([region plan](../archive/MAP_REGION_PLAN.md), stage 1, 2026-09-23): a region
without a frame or a ground of its own ([rule 3](MAIN_WINDOW_DESIGN.md#3-one-translucent-ground)),
at least 240px tall, filling the pane from the toolbar to its edges, that holds the canvas and a corner
cluster: the layout dropdown and the menus **Lines** and **Years** (all below), then two icon
buttons, the camera and window actions (user decision
2026-09-24, folding Center on Paper into one action): Fit to View — a target; the whole graph,
its outermost ring and year labels included, centred in the frame both
ways at a fitting size, the view a graph opens with (the camera never
shrinks below 400×300 world units, so a one-ring graph is not blown up;
that floor grows around the graph's centre, since a corner-anchored floor
put a small graph in the left third of the frame, user review
2026-09-24) — and
Fullscreen and its way back (arrows outward and inward). How the controls look is in
[rule 6](MAIN_WINDOW_DESIGN.md#6-what-lies-over-other-content). These expand content inside the window,
not the operating-system window. Nothing stands between toolbar and region (user
decision 2026-09-23);
the left list or its footer names the current paper, and Paper Info opens its card. A `ResizeObserver` on the region keeps the world point at
its centre and the scale when the divider moves or
the window resizes, so the graph neither jumps nor re-fits on its own.
Node dragging updates its transform and incident edge paths in place. Selection
and popup-card gestures reuse the SVG while the graph snapshot, library index,
scope, filter, layout and monitored/unread marks are unchanged; selection only updates colours.
Changes to any of those inputs rebuild the drawing. Switching papers or resetting
the pane clears that reuse state when suspending its drawing. Full redraws format
each distinct evidence timestamp once, retaining the same locale and tooltip text.
An unchanged drawing also reuses its bounded overview and expansion anchors;
progress and card updates do not recompute either.
While the tracker store writes, the Map keeps its unread marks and says so only after a second,
as the rest of the window does ([A mark disturbs nothing else](CITATION_CENTER_DESIGN.md)).
Fullscreen is in-window: the layout's `data-map-fullscreen` hides the rail, the left
pane, the splitter and the toolbar, the columns
collapse to the region, the title of the star stands at the leading end of the row of controls
([full view](MAIN_WINDOW_DESIGN.md#9-content)), the Map footer stays for progress and notices, and
the corner button or an unconsumed Escape (a node card's Escape closes the
card first) restores the layout; leaving the Map views exits it; nothing is
remembered.

The graph reads as structure and trend, not as a list (user decisions
2026-09-23, after the first rings and labels): nodes carry **no label**.
The default placement is **concentric rings of publication years**
([region plan](../archive/MAP_REGION_PLAN.md)): the root at the centre; one ring per
year present, nearest to the root's year innermost (a root without a year
orders the years by the view's direction), undated works on one outermost
ring; each ring's radius grows with its node count so neighbours keep the
largest node apart and lies a fixed gap beyond the ring inside; on a ring
the root's own neighbourhood sits at each work's date angle within the
year (1 January at the top, clockwise) while that keeps neighbours a label
cell apart — a sparse ring reads the season, a single work its month — and
spreads evenly from the top clockwise by date otherwise, and an
expanded branch sits in a wedge around the node whose expansion admitted
it (the neighbourhood whose source is one level up), oldest first within
the wedge, its nodes drawn lighter than the base. Faint dashed guides with
the year (or Undated) at the top are drawn around the root's point. A
label is **drawn behind the bodies**, which is what keeps a year off a
work, and sits `RING_LABEL_GAP` beside its own ring's line at
`RING_LABEL_SIZE` (user decisions 2026-09-24). Both are screen
measurements, like the edges' gaps, because the bodies and the guides
are. Two other placements were tried and both failed on association:
clearing the largest body by distance needed a cap at a share of the room
to the next ring, which put the label nearly half way there, where it
read as floating between two rings; and moving it inside the line came
from reading the user's "behind" as "below". A body at the January angle
can cover a label, which is the accepted cost of the labels being behind
the bodies. The sky-coloured outline stays, for the guides the label does
cross.

The angle around a ring is **not** a month. Works on a ring are always
ordered clockwise by date from the top, but their exact angle is the
date's own only while the ring is sparse enough to keep neighbours a
label cell apart, which on a ring of radius 90 means about 25 days;
otherwise they spread evenly and the angle is rank, and an expanded
branch uses wedges around its parent instead. A month dial was asked for
and declined on 2026-09-24 for that reason: it would be false on most
rings of a real graph, and the alternatives cost more than it is worth,
since dropping the even spread overlaps the bodies and widening each year
into a band needs about 160px for five works in one month.

A node is a **small sphere** (user decision 2026-09-24, replacing the
ring, the centre dot, the monitoring halo and the red star with one
vocabulary). The Map reads as a model of a solar system, and the encoding
follows that: the year rings are orbits, and each work is a body on one of
them. Two questions are kept apart, each with its own channel family.

_What the work is._ Its **size** and its **body colour** are both its
OpenAlex citation count (`cited_by_count` joins the relationship reads;
10px at the bottom of the scale and 20px at its top, the floor being what
the sphere shading needs to read). The colour is a sample of matplotlib's
**inferno**, one of the perceptually uniform colormaps built for its
version 2.0 in the CAM02-UCS space, so equal steps along the scale look
like equal steps in the count. Inferno is a black-body ramp, which makes
the astronomical reading exact: a hotter body has been cited more.
`graphCitationFraction` is the one curve both channels use,
`graphCitationColor` interpolates the ten stops in
`GRAPH_CITATION_COLORS`, and `graphCitationRamp` gives the colour bar the
same samples so it cannot drift from the bodies. The ramp starts
`CITATION_SCALE_FLOOR` above its own black, so the least cited body is
still visible against the sky. A work whose count is not known keeps the
stylesheet's neutral grey body, an unlit rock: the bottom of an intensity
scale states "barely cited", which is not the same as "not known".

`CITATION_SCALE_FLOOR` starts the ramp a third of the way along it, and
that number is measured rather than chosen by eye. A perceptually uniform
colormap runs from near black to near white, so against any background one
of its ends disappears; the standard answer is to put the background at an
extreme and cut the matching end off the ramp. Against the original fixed dark canvas,
inferno's bottom stop gives a contrast ratio of 1.13 and its second 1.04,
the worst point on the whole ramp, while 0.35 lands on a magenta at 2.03.
The cost is a third of the range and it is small, because the curve is
logarithmic and adaptive, so a graph's works spread across what is left.
The floor matters more here than it would in a plain heatmap, since the
bottom of the scale is also where the bodies are smallest: the two
channels agree, and at that end they would otherwise compound into
invisibility.

_What the work is to you._ Its **atmosphere**, one ordered channel in
three steps: absent for a work that is not in your library, faint for a
copy you hold, bright for one you monitor, the monitored step raised on
2026-09-24 because it read too close to the library step it has to be
told apart from. On an alerting body the channel drops to two steps,
yours or not, both drawn at the bright step: beside a lit glow the
faint step cannot be told from the bright one, and the question a new
citation raises is whether you already hold it, not whether you monitor
it. The card still says which. This replaced a centre dot and
an outer halo that marked the same bodies twice in a library where nearly
every copy is monitored. A work whose membership cannot be resolved, for
want of a usable DOI, is drawn like one that is absent; on a 10px body a
third level of glow is past what the channel carries, and the card says
which it is.

_The alert._ A work that is a new, unread citation of a monitored paper in
the map **breathes** (user decision 2026-12-22): its body swells by 12% and
the glow around it, in the alert colour, goes from 30% to full strength and
from 2.5 to 5.5px beyond the body, over 2.6 seconds. This replaced a corona
that reached to 1.9 radii, which the user found too large, and which had
replaced a tilted red ring system on 2026-09-25. Each work has its own
phase, taken from its id, so the sky does not pulse as one. Motion is never
the only carrier: with `prefers-reduced-motion`, in forced colours and past
`FLARE_LIMIT` unread IDs in the whole scope, where a sky full of pulses is
both distracting and expensive, the glow stays lit at its full strength and
reach around a body of its ordinary size. The body keeps its own
citation colour underneath, so the alert costs the work none of its
standing, which the old solid red star did.

The breath is small for a reason: a body's size is how often the work was
cited, and a pulse that crossed the gap between two counts would corrupt
the channel it borrows. It is drawn in a group of its own inside the node,
because the node's own transform is the zoom compensation that keeps
bodies at a fixed screen size, and an animation there would take that
compensation with it. Its period and phase belong to the renderer and not
the stylesheet: full redraws rebuild the nodes, so one clock lets a
redrawn body resume where the one it replaced was. Before selection and drag
updates became local, each click rebuilt the graph and restarted every
animation, flashing the glows back to full brightness.

In dark mode the glow is gold (`#ffd24a`) beside a white atmosphere. In light
mode it is a warm gold-orange (`#d18a15`), and the atmosphere uses a soft
blue-grey (`#6486a3`), with local strength 0.55 and monitored/local-unread
strength 0.78. Each glow has a gradient for its own radius, which starts just
under the body's edge and is clear further in, so that it does not shine
through a body that a selection makes translucent. Around an unread work that
is also yours the atmosphere stands still and is wider than usual: its bright
band lies 1.5px outside the glow's largest reach, so both states can be told
apart on a body of any size. Unrelated alerts retain a 0.7 strength budget
instead of inheriting blanket 0.22 group opacity. No per-node blur filter is
introduced.

Keeping both lights matters because the overlap is not a rarity: importing a discovered
citation does not mark it read, and a recursively monitored collection
makes every member monitored, so a new citation you already hold is the
ordinary outcome of the plugin's own workflow.

The sphere is built from two gradients every body shares, in object
bounding box units so one definition serves every size: a light offset up
and left that makes a disc read as a ball, and an atmosphere that fades in
clear of the body's edge rather than on its rim, where it was nearly lost
against a bright, much cited body. The shading is kept gentle, so the body's
own colour still carries the scale; a shaded sphere is slightly harder to
compare by colour than a flat disc, which is the price of the metaphor and
is paid back by the size channel saying the same thing.

The Map follows the actual Zotero chrome-window theme through the named values
of the window and `prefers-color-scheme`. Zotero's manual theme overrides
automatic system selection. Map-local CSS variables also feed SVG gradient
stops and arrowheads; switching themes changes presentation in place without
an observer, redraw, data request or popup rebuild. It preserves camera,
selection, filters, pointer capture and popup scroll/focus. Native Windows
Zotero 10.0.3 regressions cover manual light/dark changes; physical OS theme
switching, other platforms, forced-colour rendering and desktop visual review
remain acceptance items.

A quiet contour distinguishes pale bodies from a light canvas and low-count
bodies from a dark canvas. Body and lighting share a compositing group. In
light mode bodies remain opaque: a canvas-coloured wash above lighting softens
deep bodies by 0.22 and unrelated bodies by 0.68, hiding edges behind the sphere
instead of exposing them through transparency. Unrelated edges use 0.12 opacity
while a selection is active. Dark mode retains deep/unrelated body opacity
0.78/0.22, no wash, and unrelated-edge opacity 0.22. These washes leave original
count fills, radii and the scale unchanged; clearing selection restores the
ordinary presentation. Selection contours are separate layers
above lighting within the same animated shell, so deep-node dimming cannot
suppress them. Keyboard focus shows the same boundary without selecting a node;
there is no additional status ring or citation-fill change. Unrelated library/
monitoring atmospheres remain subdued independently of the unread cue.

Selection paints the chosen body and its direct citing/referenced neighbours
above unrelated bodies, then paints incident edges above all spheres. An
unrelated root has no clarity exemption; related deep bodies override depth
dimming. Unrelated bodies/edges stay behind with gentle screen-sized blur
(0.65px/0.45px); focused nodes and forced colours suppress blur. Clearing
selection restores ordinary edge-before-body order and depth treatment. One
selection policy handles both complete drawing and in-place selection updates.
The SVG keeps fixed hit-target, background-edge, background-node,
foreground-node and foreground-edge layers. Selection moves only edges and
nodes whose direct-relation state changes; the background edge layer receives
one shared blur instead of a filter on every edge. Panning does not rewrite
the blur size until the scale changes. Internal Tab traversal follows graph
order despite the paint-layer order.
Edges clear both source and target bodies by radius plus 4px; overlapping
clearances hide a short path instead of reversing it. Visible edges do not
capture pointers: transparent 8px evidence-hover paths stay behind bodies and
share their geometry/title. Existing nodes retain their identities, focus and
wall-clock breathing phase; keyboard traversal follows graph order even when
painting order changes, with native focus movement at graph boundaries.

Node accessible names include the year and localized membership, monitoring and unread
words. Disputed edges include localized conflict wording before their existing
identity and supporting evidence timestamps in the tooltip; no new permanent
line style or colour encoding is added. The words of a state
have [the colours of the window](MAIN_WINDOW_DESIGN.md#4-colour); the base computed colour contrast does not certify dimmed states.

In forced colours, nodes and state strokes use system colours, the unread glow has
a distinct dashed outline, shading/animation stop and the colour key is hidden
because the overridden fills no longer carry that mapping. Popup dismissal,
non-modal navigation and footer layout retain their existing behaviour.

**The scale belongs to the graph, not to the plugin** (user question
2026-09-24, on a bar that read 0 to 1000 whatever the graph held): its top
is the highest count any work in the scope is known to have, named on the
colour bar, and its bottom stays 0, which is a citation count's real
floor. A fixed ceiling bought comparability between graphs, which is not a
task anyone has here, since the exact number is in the node's card, and it
cost the scale its range: a graph whose works all sat under fifty used the
bottom fifth of it, and every classic above a thousand shared one colour.
The top is read from the whole scope rather than the visible projection,
so hiding a work with a filter cannot move it.

The curve is **logarithmic**, which is how citation counts are distributed
and what makes an adaptive top safe: under the square root it replaced, a
single classic of fifty thousand would have left a hundred-citation work
at 0.045, indistinguishable from an uncited one.

A **colour bar** in the frame's bottom-left names the scale from 0 to that
top, built from the same samples; it is one strip with three numbers, small
enough not to repeat the crowding that withdrew a five-glyph key from the
frame the same day. The number between the ends is a round one about the middle of the bar, at its true place on the curve
(`graphCitationMiddle`), because with the ends alone the bar reads as even steps.

The bar has its name above and its numbers below, and all of the legend begins at one edge (the user, 2026-12-27).
Above the bar the **legend** names the two lights around a work, **Unread** and **In Library**, each with its light as the Map draws it and
only while a drawn work has it. The breath of an unread work never fades to nothing, so that a still look finds it, too. The
legend stands above a constant room at the bottom, which Fit leaves free of works as well: a footer that comes or goes covers and moves nothing.

**A selection does not repaint anything's resting marks.** It dims what it
does not touch and lights its own edges, orange for what the selected work
cites and blue for what cites it; the selected body keeps a theme-readable contour,
since it is the one the card and the lit edges belong to. The neighbours'
own bodies used to take those colours, which fought the encoding they
already carried.

The Main Core is the body at the centre of the year rings and has a four-tick
**reticle**, clear of the body's outermost glow. The centre was
left unmarked first, on the ground that its position is unique; a crowded
centre made that too hard to find (user decisions 2026-09-24, in that
order). A sub-core has the same reticle with two ticks, left and right, at its own
place on the rings: the shape tells the two apart, also in forced colours, and there is no
numeral, because sub-cores have no order. The label of the node for a screen reader and its
tooltip name the star and the planets.
The reticle uses a theme-aware cool colour. One crisp set of ticks gently
expands and fades on a 2.4-second breath that all cores share, without a second
wide glow stroke behind it. Reduced-motion
or forced-colour settings keep the static, legible marker. The core cue
remains distinct from the warm unread-citation glow.
Core reticles paint in a separate, pointer-transparent overlay
above nodes and selected relationship lines. Selecting an unrelated work may
dim a core's sphere, but cannot hide its role marker.
Every core still reports its own citations and library status like any
other body, and the reticle points to its role rather than changing those
marks. All of it is
kept in screen pixels at every zoom (node and core-marker
groups are scaled by the inverse zoom; edges and guides use non-scaling
strokes; Fit accounts for the largest node), so zooming changes distances
only. Bigger nodes crowd a busy ring more at the opening fit, and widening
the rings would not help: they are measured in graph units and Fit cancels
any increase, so zooming in is the remedy. The marks are named where a node is asked about: the hover
text and the node card say Monitored and New Citation in the cards'
words, the filter offers Unread Citations (hidden in the
Reference Map), and a citation or monitoring state change re-renders the
shown graph. A drawn key of the marks was tried inside the frame and
withdrawn the same day (2026-09-24) for crowding the graph.
**Lines** (user decisions 2026-12-22 and 2026-12-25), a button with a native menu
in the region's corner right of the layout (the look belongs to the drawing and is
chosen rarely), chooses how an edge shows its direction, in three groups of radio entries: Motion (Dynamic,
Static), Style (Light Point, Comet under Dynamic, Arrows under Static; those of the
other motion are disabled, so that the open menu does not move) and Color (Aurora,
Ice). The caption never changes; the tooltip and the accessible name give the
present choice. The menu stays open after a choice: Zotero closes a menu before its
command runs, so [`windowDropdown.ts`](../../src/modules/windowDropdown.ts) takes
the command earlier. The preference `mapLines` holds the three parts in one value
(`dynamic-comet-aurora` by default), so that in one window a choice of one never
loses another; it is read when a window opens. Of two windows with different choices
the last choice counts, with all three parts as that window shows them. The values up to 0.21.0 are read too: a style and a
colour are Dynamic, `arrows` is Static with Comet and Aurora behind it. Color also
tints the resting arrowheads (`--map-arrow`); the lines and what marks a selection
keep their colours. Light travels along the drawn curve from the cited work to the
work that cites it, so it says what an arrow says; the lines then carry no
arrowheads, and the tooltip of Lines says which way it goes. No sentence stands in the
Map for it (the user, 2026-12-27). With
reduced motion, in forced colours or without a canvas the Map shows arrows
whatever the choice, and follows those settings live. The menu does not change for
it; while Dynamic is chosen the tooltip says why arrows are seen.

**Years** (user decision 2026-12-26), the same kind of menu right of Lines, shows or hides
the years on the rings, "Undated" among them: Show or Hide. Its caption never changes; the
accessible name and the tooltip give the present choice. Hide takes away the texts alone. The
style sheet does it by an attribute of the region, so the drawing, the places and the camera stand
and a new drawing follows from its first moment. The years in the tooltip, the card and the
accessible name of a work stay. The preference `mapYears` (`show` by default, `hide`; anything
else is Show) is read when a window opens and holds for all Maps. In Clusters, which has no
years, the button is disabled in its place, its tooltip says so, and the choice is kept.

[`citationGraphFlow.ts`](../../src/modules/citationGraphFlow.ts) owns the light.

- _Which edges._ All take turns in a fixed order that spreads neighbours
  apart, at most 24 at once and one light per edge; with a work selected, only
  its own edges, at most 16 from the moment of the selection, in the orange and
  blue of the selection. Left out
  are edges shorter than 12px, edges outside the frame while nothing is
  selected, and two reciprocal edges less than 4px apart in the middle.
- _Pace._ 45px a second, 70 with a selection, a trip between 0.6 and 2.8
  seconds. Launches keep 70ms apart, and two arrivals at one work 120ms, as
  reckoned at the launch: a later zoom or selection may bring them closer.
  Turn and progress belong to the directed edge and survive redraws, zoom, pan
  and a while out of sight; an edge that can carry no light for a time, outside
  the frame for example, loses its light and waits for its next turn. A new
  selection or the other Map starts the turns anew.
- _Drawing._ One canvas over the SVG, hidden from pointers and accessibility,
  with every body a light touches cut out of it, so that the light passes behind
  the works. The renderer tells it when camera, size, selection or geometry change;
  it then reads the curves once, at the next frame. Other frames touch only the
  lights under way and the bodies in the frame.
- _Dragging._ The light goes on while the reader pans or drags a work (user decision
  2026-12-26): it keeps its place on its line, and on the lines of a dragged work it
  follows the line.
- _Rest._ No frame is requested while the Map is out of sight, its window is
  inactive or minimised, or no edge can carry light. A change of the drawing of a
  visible Map, a resize for example, still draws one frame, so that no light stands
  beside its line. That time does not count: the light goes on from where it was.

An arrow **follows the citation forward in time** (user decision
2026-09-24): it leaves the work that was cited and points at the work that
cites it, so a Citation Map's arrows spread out of the core paper into
everything that has picked it up, and a Reference Map's flow inward from
everything it was built on. The edge record keeps its own orientation
(citing to referenced); only the drawing is reversed, in
`applyEdgeGeometry`, which passes the referenced point first. The rule is
a property of the edge, not of the map, so it reads the same on the
cross-citations that belong to no root.

An edge is a **gently bowed curve** from a gap outside the cited work to a
measured gap outside the work that cites it, with the arrowhead's tip at
that point, pointing along the curve
([graphEdgeCurve](../../src/modules/citationGraphLayout.ts)). Everything about
it that should look constant is a screen measurement converted through the
current scale and refreshed when the zoom changes it
(`applyEdgeGeometry`): each gap is its endpoint node's own radius plus 4px,
and the arrowhead is 8px whatever the stroke's weight (`userSpaceOnUse`,
with `refX` at the marker's tip). Panning and resizing keep the scale, so
they skip that work. Both ends are trimmed along the original quadratic,
retaining its shape and tangent directions when selected edges paint above
spheres. Combined clearances that leave no room hide the path rather than
drawing a reversed segment or stub.

An edge is faint but never fainter than a body: at 0.45 opacity it renders
at a contrast of 2.37 against the sky, above the faintest body's 2.03 and
below the scale's middle. It was 0.28 and 1.63 until the bodies took
saturated colour, at which point the structure the graph is about sank
underneath them (user review 2026-09-24). By the same measure the core
paper's reticle runs 12px past its atmosphere at full resting opacity; at
6px and 0.7 beside a body of up to 20px it read as four specks.

The bow is 12% of the chord, capped at 40px, always to the same side of
the direction of travel; a quadratic curve reaches half its control
offset, so an edge leaves its chord by up to 20px. It is not decoration.
The ring layout puts nodes at an angle on concentric circles, so three
works fall on one line routinely: every base node is collinear with the
root, as is anything sharing its angle on another ring. Straight edges
then lie on top of one another, and because node discs are opaque and
drawn over the edges, a line from C to A running through B appears to stop
at B and reads as C citing B. Bowing by a share of the chord parts edges
that share an end, since their lengths differ.

Three earlier geometries were tried on 2026-09-24. The first bowed a fixed
12 graph units and trimmed 19 at the start and 22 at the end: those are
graph units while the nodes are screen pixels, so the gap grew with the
zoom and with the scale a graph happened to fit at — a four-node graph
fitted at the camera's 400-unit floor turned the 22-unit trim into about
80 pixels — any edge shorter than 41 units drew backwards, and the fixed
bow swung wildly on a short edge while vanishing on a long one. The second
made the gap and the head screen measurements. The third dropped the bow
entirely, on the mistaken ground that it existed to part reciprocal pairs,
which a citation graph does not have; the user's question about three
collinear works restored it, proportional this time.

Every edge is equally faint at rest, the core paper's own among them. Its
direct edges were drawn at a third of that weight until 2026-09-24, on the
ground that a base node's membership already said it was connected; that
hid the relation each map is named for, so a Reference Map drew none of
the thirty-one references it had read and showed only the cross-citations
between them. A
selected node's own edges are 1.5px at 0.75 opacity, restrained on
purpose: their colour alone already separates them from the dimmed rest,
and a core paper with forty citations otherwise lit forty opaque lines
converging on one point (user review 2026-09-24). That convergence is
inherent — a hub's edges meet at its rim whatever they weigh — and so is
the fact that selecting the core paper of a Citation Map colours nearly
every node, since the map is by construction the works that cite it; the
colouring earns its keep on any other node.
Selecting a node colours what it cites (upstream, orange) and what cites
it (downstream, blue) with their edges and steps everything else back; the
hover text carries the title, up to three authors, year and venue, the
citation count and the membership words, which the accessible label and
the card keep too. On the rings, retained positions are kept as they are: a node's distance from the root
is its year, so a drag slides it along its ring, never off it (user review
2026-09-23), and where it was slid to stays put; the root is the rings'
centre and cannot be dragged at all — dragging it pans the canvas, a click
still selects it; a node admitted later is placed on its ring without
moving the others, a filter leaves gaps, Refresh Map keeps positions, and Center on
Paper moves the camera only. The compact grid and the layout switch of the
same day (rings or grid) are withdrawn; the drawing guards are unchanged.

**Free Layout** (user decision 2026-12-22) arranges the works by their
citations alone, so that works that cite each other stand together and the
groups around a paper show. A dropdown, first in the corner, chooses it (**Clusters**)
or the year rings (**Orbits**) for all Maps and shows the present one with its symbol
(names and place: user decision 2026-12-25). The preference `mapLayout`
(`rings` by default, `free`) is read when a window opens. Selection, focus,
the shown works, Year and Level stay as they are at a switch. Free has no year
rings and no year labels, so **Years** is disabled; bodies, lines, light and marks are the same, and the
year stands in the tooltip, the card and the accessible name.

- _Placement._ `placeFreeNodes` in
  [`citationGraphLayout.ts`](../../src/modules/citationGraphLayout.ts) is a
  pure function of the works, their relations, the root and the places that are
  fixed. The root is at the origin. Every other work starts beside its placed
  neighbours, else beside the work that admitted it, else around the root, in the
  order of a hash of its id, and takes 120 steps of falling length: all works
  repel each other up to a distance, related ones attract. No random number and
  no clock is used, so the same graph opens the same way, and no simulation goes
  on afterwards. No work placed ends closer than 36 units to another.
- _What makes the groups._ A relation pulls the more, the more neighbours its two
  works share, which tells a relation within a group from one between two. The
  root does not count as shared, and a relation to it pulls far less than the
  others: nearly every work has one, and the root would gather all groups around
  itself. A work without any relation is held as weakly, by the work that admitted
  it or by the root.
- _What is placed._ All loaded works by all their accepted relations, whatever
  scope, filter, Year and Level show, so that none of these moves a work. With
  more than 200 loaded works only those drawn, and each keeps its place.
- _First read._ Until the base is read as far as it can be (complete, in part or
  unavailable), each drawing places the graph anew around the works the reader
  has dragged, so that the result does not depend on the order in which answers
  arrive. A pause or an error does not end the first read. Nothing is placed anew while a
  work is being dragged: one that arrives then gets a place beside the others,
  and the drop itself places and draws the graph anew. The drawing that ends the
  first read fits the view once, after the drop if a drag is under way, unless the
  reader has panned or zoomed since the last fit; a press on Fit View is a fit, and
  dragging a work moves no view. A read that stops before that end fits once in the same way, so that what it has
  brought is in sight. A read that
  passes 200 works keeps the places of its last drawing. Afterwards, also
  in a later expansion or Refresh Map, every work keeps its place and new ones
  come beside it.
- _Dragging._ A work moves anywhere and stays where it was left; the root pans the
  canvas as on the rings. Each layout keeps its own places and, for each scope, its own
  camera, for the window's session.

### One Map with references and citing works

**Citation & Reference Map** (user decision 2026-12-26; view key `both-map`) shows at once which works
the star builds on and which build on it. The reader must never take one for the other; everything
below serves that. The two Maps of one direction do not change.

- _Reading._ One `PaperMapSession` of the kind `both`: its base is the star with its references, and
  the citing list is the expansion of the star in that direction. There is no third direction, no
  second session and no other queue. The star is looked up once per read and once per Refresh, and
  that record serves both lists. The order is the star, the first request of each list, the rest of
  the references, the rest of the citing works, in one run of at most 200 requests. The Map has one level and no
  planets, so Level and Planet are greyed; those of the other Maps are kept.
- _One side's trouble leaves the other._ Each side has a state of its own: loading, complete, paused,
  failed or unavailable. An empty list is complete, not unavailable. A failed lookup of the star stops
  both. Continue, in the toolbar and on the star's card, goes on with both sides, repeats what failed and
  skips what is complete; missing details are asked for without reading the list again. An unavailable list
  is asked for again by Refresh alone. Refresh keeps the accepted list of a side until its
  replacement is complete.
- _Halves._ The side goes by the accepted lists, never by the year. A work in both stands on the left with
  both lines. When it becomes shared late, it moves there, loses its place on the right and keeps
  selection and focus.
- _Orbits._ Ring k carries the k-th year of the left and the k-th of the right, nearest to the star's
  year first; at the same distance the older one first on the left, the newer one on the right. For a
  star without a year the left descends and the right ascends. Undated works take the last ring of
  their half. The radius fits the more crowded half, and a half with fewer years has no arc further
  out. The years come from all accepted works of the half, so Year and the chosen list move nothing.
  Each half runs from January at the top to December at the bottom. Two labels stand at the top beside the seam, and no work stands where a
  label is, also when Years hides them. This holds at Fit when the smaller side of the drawing area is
  about 520px or more, and at every closer zoom; in a smaller area the works keep their size on the
  screen, as in the other Maps.
- _Clusters._ The forces of the other Maps, with every work kept on its side of the gap at every step.
  A relation between two works on opposite sides, neither of them the star, pulls along the gap only:
  pulling towards it pressed the works into a column at the edge of the gap. The gap grows with the
  number of works. Kept works that it pushes onto each other part along its edge, each to the nearest
  free height.
- _Dragging._ A work stays on its half arc, clear of the labels, or on its side of the gap; beyond the
  end it stays at that end. The bounds hold for kept places and for the pass that removes collisions.
- _Headings._ They belong to the frame and count the accepted works of a side after the chosen
  list and Year, before the bound of the drawing; a shared work counts in both. A side whose list is not complete counts what is
  loaded out of the whole list, as 14 of 90, and adds its state. While a replacement is under way or has failed the
  number is that of the earlier list, and the state says so: updating, update paused, update failed. They stand below the corner controls and wrap before they meet.
- _Colours._ The star's lines to its references are orange (`--map-edge-up`), those to its citing works
  blue (`--map-edge-down`), with arrow or light, whatever is selected. All other lines and their
  light are as in the other Maps, and so is the number of lights.
- _Overview._ The star, then up to half of the 199 other places for each side. Places that one side does
  not need go to the other, the odd one to the references. A shared work takes one place, of the references, and
  counts in the numbers of both. The star's own lines come first under the bound of 2,000 lines.
  The selected work and the one with the focus are always drawn: a citing work that becomes shared
  moves to a side that may be full.
- _Footer and keyboard._ Tab goes from the star to the references, the shared works and then the works that
  only cite. The footer names the side that stopped, and announces a change without moving the
  focus. When both are complete it shows nothing, and a screen reader is told once.

In every Map the focus goes from **Pause** in the footer to **Continue** in the toolbar, or in the footer in full view, when the read stops or
fails ([rule 5](MAIN_WINDOW_DESIGN.md#5-controls) for all footers). **Continue** is one button over all its changes. While its read runs it
stays there, greyed, as long as it has the focus, so that after another failure it can be pressed
again. When everything is read the focus goes from either of them to the star, or to the card over it;
a reader who has moved on keeps their place.

### Sessions and the pane

The Map owner (`centerMapView.ts`) owns one `PaperMapSession`
per paper and kind of Map, created when a Map view first shows the paper,
retained under the shared capacity budget with the Center's other sessions
(an evicted session announces it in the footer and reloads a fresh base
when shown again, without replaying expansions), paused when another paper
or view shows, resumed when it returns, and disposed with the window. Only a
read still loading when navigation interrupts it is marked for automatic
resumption; already paused, partial, failed or completed reads are not restarted
by a return. The marker is consumed on return and removed on eviction or disposal.
A chosen Unread Citations or Not in Library, the selection, the node
positions and the camera of each layout and scope belong to the session for the window's
session.
Each view retains its last nonzero visible surface size. Show and resize
notifications share size reconciliation, preserving centre and scale once per
actual change, including returning after another view resized. Hidden/zero
measurements leave the baseline intact and same-size notifications do nothing;
initial fitting and explicit Fit keep their own semantics.
nothing about a graph is remembered across windows or restarts. No Map read
writes to monitoring baselines, result caches, unread state or original
Zotero metadata, and the Center ignores the initial `about:blank` unload
emitted by `openDialog`; only its owned chrome document initializes or
disposes its controller.

The toolbar of the Map views has, after its two switches, the menu of the shown works, Year and Level, then
Paper Info and Refresh Map (the layout,
Lines, Years and Fit View are in the region's corner cluster). Every label is whole at every
width: what has no room goes on to the next line ([a narrow
toolbar](MAIN_WINDOW_DESIGN.md#9-content)). Refresh Map rereads
the base before still-reachable enabled branches within one run
and is greyed while a read runs, without losing the focus; the Map footer carries the run's
progress with Pause, the brief scope and budget notices, and a drawing
failure with Retry (which fetches nothing), and Refresh Map takes the
attention colour while a read has failed. The left pane is the primary sidebar in every view and the Map never
borrows it (user decision 2026-09-24, reversing the previous day's cards
there): the Map's pane is the graph's **frame alone** (user decision
2026-09-24, retiring the same day's scrolling stream, whose cards sat
below a frame that already filled the pane). Nothing scrolls
(`#citation-center-map` is `overflow: hidden`) and the wheel zooms
anywhere in the frame; the earlier Shift-to-scroll exception went with the
stream. Nothing is drawn over the graph but the corner controls and, while
a node is chosen, its card: a strip carrying a key of the node marks and
the graph's summary was tried inside the frame and withdrawn the same day
(2026-09-24) because it crowded the graph.

A click and a right-click ask different things of a node (user decision
2026-09-24, after the card competed with the very relations it explains):
a **click reads the graph** — it selects the node, colours its upstream
and downstream and draws nothing over them — while a **right-click asks
for its details**. Gecko delivers the context-menu key on a focused node
as the same `contextmenu` event, so the keyboard reaches the card too; the
renderer consumes that event, so no native menu opens over the graph, and
the pointer paths are unaffected because a non-primary button never starts
a drag.

The right-click opens the node's **popup card**, centred over the graph
behind a scrim ([mapPane.ts](../../src/modules/mapPane.ts)). It is a `role="dialog"`
and not `aria-modal`, because the toolbar, the sidebar and the footer
stay reachable. It carries the work's title, up to six authors,
"date · venue" and DOI; four figures, each number meaning one thing —
OpenAlex's Cited by, Cites in Map and Cited in Map from the visible edges,
and Published; Monitored and New Citation, as the graph draws them, each in the colour of its word. When a filter
hides the work, a sentence says so with **Show in Map** beside it.

Below them stand rows with a label level with the first line beside it (user
decision 2026-12-26, in place of like buttons for unlike things and a "Core N"
badge):

- **Library**: the work's places in Zotero, each path on its own line, at most three,
  then how many more. Without a place **Not in Library** or **No DOI** stands there in grey,
  or **Unresolved** in amber while the work or its place is unknown. Show in Library below it is disabled. A path already says
  that the work is in the library (user decision 2026-12-26, in place of a coloured
  In Library as the label).
- **Open**: Show in Library, Official Page and OpenAlex, always these three in this
  order. One without a target is disabled and keeps its place. With several places
  Show in Library has ▾ behind its name and opens the chooser. Each has a symbol
  before its name: the folder and the globe of Zotero's own set, and the mark of OpenAlex.
- **Monitoring**, for the star when it is monitored and has been checked: since when, and the last check that succeeded.
- **Position**, not for a local-only work unless it is the star: three buttons, Star,
  Planet and Moon, like those of Open (user decision 2026-12-26). Exactly one is marked, the present
  position, and does nothing; a click on another one takes that position. Star opens the
  work and makes it the centre while the view stays; Planet opens
  its neighbourhood; Moon takes the role of a planet back. A Map needs its star, so on the
  star itself the other two are dimmed with `aria-disabled`, not `disabled`: they do nothing
  but can be reached. What a button does, or why it cannot be taken, is its tooltip,
  which a screen reader reads, too; no line of text stands below them. A narrow card
  wraps between them. Before its name each has the same small symbol, two orbits around a centre with a
  point on each, and only the colour differs: orange marks the button's own place, the centre, the
  inner or the outer orbit. The orbits are open around their points, no point changes
  its size, and the points do not stand on one line. The symbols are drawn in the card, hidden from a screen reader, and
  their colours are variables of the style sheet for the light and the dark theme and for
  forced colours.
- **Reading**, with **Continue**, when the work's read in the present direction has
  stopped short, whatever its position.

The old root session stays retained under the budget.

The card of the open work, **Paper Info**, is this card in another place, 640 wide
([Paper Info](MAIN_WINDOW_DESIGN.md#9-content)), built by the same
[workCard.ts](../../src/modules/workCard.ts). Opening one closes the other.

The card closes on its ×, on Escape, or on a click anywhere outside it.
That outside click lands on the scrim, which stops it there: it cannot
select another node, clear the selection or pan (user decision
2026-09-24). **Closing the card keeps the selection** and its
upstream/downstream colouring, which the card had been covering; a click
on the empty canvas clears the selection, and right-clicking the same node
again reopens its card. Opening the card moves the focus into it and closing it
hands the focus back to the node. A same-session/node redraw restores a focused
enabled action by its stable action/direction key, so the position button
that was pressed keeps the focus; a removed or disabled action falls back to the card. These changes require foreground document focus; outside
focus and background windows remain undisturbed. Cards still rebuild when drawn
so callbacks and displayed facts stay current; no card cache is introduced.
Fullscreen changes nothing but the frame's
size. The lasting conditions the graph card used to hold are one footer status
instead: while something is pending or unresolved, the star's own read included, it reports the
requested and the fully read level with the counts. The
operation in progress is the footer's progress row and clears at completion.
There is no Map window,
mode dropdown, Graph / List choice, More Information panel, Back history,
Use as Center, collection scope or Locate / Return handoff between windows;
no history of what was opened is kept, and a card's Map entries switch
the view.

The current renderer is a provisional locally bundled SVG implementation, using
stable positions, on the year rings or by a fixed number of steps in Free, rather
than a running force simulation. It adds no
graph-library dependency. Named keyboard nodes, full text in the detail card and
the same-scope list complement shortened canvas labels. Pan, zoom and node drag
are implemented without continuous animation; what moves by itself is the light
along the edges and the breath. Each drag belongs to one captured
pointer. Capture loss, cancellation,
released buttons, view suspension or a dragged node becoming hidden/removed end
that drag; identity replacement cannot transfer an in-flight gesture to another
node. Ordinary updates retain a drag when its node remains visible. Zoom waits
until dragging ends. Detail action focus is restored by node/action identity
only in the focused window; vanished or disabled actions return focus to the
stable filter control.
Focus restoration does not reactivate a background window.
Drawing guards currently limit the surface to 200 nodes of the shown scope and
2000 visible edges. A larger one is drawn as a labelled overview; selecting a
different node recomputes it without dropping accepted source facts. Only works that
Year and the chosen list let through take a place, in this order until 200 are taken:

1. the Main Core, the selected work, the sub-cores, the last chosen first;
2. the way to each of these in the same order; a way that does not fit whole is left out;
3. in turn one more direct neighbour for the selected work and for each sub-core;
4. layer 1;
5. the deeper works.

Within 3, 4 and 5 the next one is always the one with visible lines to the most works already
taken, then the one with more citations, then by ID; the count is renewed after each. A work is
taken without its parent. This replaced an even spread over years and branches (2026-12-26),
which could leave out exactly the works that many others share. Of the lines at most 2000 are
drawn: those of the selected work, then those between a work and its parent, then those of
sub-cores, then the rest by ID. A sub-core without a place keeps its role and returns, the last
chosen first, as places open; that others may have to be taken back for that is
accepted. The notice counts the works and lines that Year and the list let through, and
names the lines alone when only lines are left out. The full accepted graph
still determines year-ring layout; this overview is a drawing bound, not a
measured limit on layout time.
Rendering errors keep the last drawing with Retry in the footer.
Retrying rendering changes no source facts. The [synthetic probe](../../artifacts/citation-map/RENDERER_PROBE_20260921.md)
records limited browser observations. The separate
[native lifecycle and sizing record](../../artifacts/relationship-native/ACCEPTANCE_20260922.md)
covers scoped service teardown/restart, large-list fallback and bounded SVG DOM
timings. Native visual geometry, pointer behavior and sustained-scale acceptance
remain open; the current drawing limits remain provisional.

The main item menu offers **Open in Citation Map** and **Open in Reference
Map** for one regular paper, beside the two list entries. A valid DOI
enables the entry; a missing or invalid DOI leaves it disabled with an
explanation; monitoring is not required or modified, and the Center opens
on the named graph view for the paper through the same route as the list
entries. [Native window fixtures](../../artifacts/relationship-native/REPORT.md)
recorded the pre-merge window lifecycles; the hosted views are covered by
the Center's relationship fixtures. Manual focus/pointer/visual and
representative-library acceptance remain open in the implementation plan.
