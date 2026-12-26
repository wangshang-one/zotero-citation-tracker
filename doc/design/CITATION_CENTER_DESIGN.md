# Citation Center design

Extracted from [PRODUCT_BEHAVIOR_DESIGN.md](PRODUCT_BEHAVIOR_DESIGN.md) on 2026-11-10.
This document owns the following current behavior or acceptance sections;
extraction changes no implementation or recorded validation outcome.
How the window looks (scale, ground, colours, states, menus, title bar) is owned by
[MAIN_WINDOW_DESIGN.md](MAIN_WINDOW_DESIGN.md).

## Citation Tracker

Citation review uses one window, **Zotero Citation Tracker** (the 2026-09-23
merge of the former Citations Center and References Center, recorded in
[the merge record](../archive/CENTER_MERGE_PLAN.md)). Its independently scrolling left
pane lists papers under Recent, Monitoring and Unread (user decision
2026-09-23: "All" was ambiguous, and Unread returns after the Map merge had
withdrawn it): Monitoring and Unread
show OpenAlex-verified monitored papers, Unread those with unread citations
(the main-window View n Unread Citations entry opens its paper window with both
the left Unread list and right Unread Citations filter selected), both
ordered by publication date, newest first (user decision 2026-09-23: the
former unread-count-then-last-checked order, frozen per window session so
rows would not jump, gave a long Monitoring list no readable order; Zotero's
multipart date head is the key, undated papers sort last, ties by title,
and unread state and check times no longer move rows, so no per-window
order snapshot exists); Recent
is the machine-local viewing
history of [recentPapers.ts](../../src/modules/recentPapers.ts) — every paper
selected in any Center window, monitored or not, a local item or a remote
OpenAlex work opened from a card, newest first, at most `recentPapersLimit`
entries and none older than `recentPapersDays`, order stable within a
session; an ordinary window without an explicit filter opens on Recent when the history
has entries and on Monitored otherwise. The list shows each paper's Zotero
library and one deepest complete collection path (a remote work says it is
not in the library) and marks an unmonitored paper under Recent as kept for
reading. Switching to Monitoring or Unread never reorders: the selected
paper's row is scrolled to the top of the list (`scrollIntoView` at
`start`, so its neighbours stay reachable), and a selected paper the list
does not hold — an unmonitored local item or a remote work — is not added
to it (user decision 2026-09-23, replacing the earlier retained row): the
switch goes through, the list shows in full and the left footer announces
that the paper is not monitored; the right pane keeps showing it.

The window's view is global ([merge record](../archive/MAP_MERGE_PLAN.md)): a
**View** dropdown leads the right pane's button row (the user moved it
there from the left pane's header row on 2026-09-23, once the merge was
done: the view belongs with the pane it switches, and it stays reachable
while the left pane is collapsed) with **Citation List**, **Citation
Map**, **Reference List** and **Reference Map**; switching the view keeps
the paper, selecting
a paper keeps the view, and an entry naming a view (`showCitationCenter({
view })`, a paper entry point, an open request to a live window) sets it.
The left pane's header row follows the view: Recent, Monitoring, Unread and
Check All under the Citations views, Recent alone under the References
views. The right pane has a
fixed button row above one surface per view: after View, a **Filter**
dropdown whose choices follow the
view (All Citations, Unread Citations, In Library, Not in Library with
counts — "Unread Citations" because the sidebar's Unread counts papers and
this choice counts the selected paper's citations, user decision
2026-09-24; All
References, In Library, Not in Library, Unresolved; a Map view's All Citations
or All References, Unread Citations in the Citation Map, In Library and Not in
Library, applied to nodes and counting the citations or references and not the
core paper, [Map design](CITATION_MAP_DESIGN.md)), the
dropdown taking the pressed look whenever a narrowing choice is active so
a filtered list is visible at the control (user decision 2026-09-24),
the paper's Show in Collection / Library action (one destination navigates
directly, several open the native chooser; a remote work's matched copies
serve in the Reference List), and a read button
(Refresh Citations; Refresh References, Continue / Retry or Reload Source
with the pane's state; Refresh Map), the read button disabled while a run is
active.
The dropdowns use shared native XUL menulists (`windowDropdown.ts`) with
plugin-scoped outer styling. Explicit citation/reference list filter choices
start at the top; citation data updates and Load More preserve reading anchors.
Mark All as Read
is removed (user decision 2026-09-23); each citing card's Mark as Read acknowledges
that citing work's currently known alerts across item records in the active
Zotero profile, provided the initiating item's alert is still unread when the
serialized action executes. Its scope tooltip and accessible name have no
changing count. On the retained read card, Mark as Unread restores exactly
the item alerts cleared by the recent read in the same local/canonical
transaction; unrelated previously read relationships stay read. Counts,
sidebar, status indicators and Map marks follow both actions. This does not
merge item histories or suppress a relationship first discovered after the
read. This is the read state of versions up to 0.21.0; with the tracker store
[it belongs to the citing work](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#read-state-belongs-to-the-citing-work).
The card always shows one read-state badge for monitored results: green
Unread or gray Read. Mark as Read and the retained card's Mark as Unread
are quiet buttons without a colour of a state. In Library (including another Zotero library) is blue and
shows a library/collection path; Not in Library is gray. Read-only results
have no recorded read state. Citing cards no longer have a More menu (user
decision 2026-10-01). A
References card's
More… menu remains about
that work alone: View This Work's Citations, View This Work's References
(the work joins the list and opens on the named view; a remote work whose
DOI matches a library item — the hosted model's entries first, then the
library index, the first copy when several exist — opens as that local
paper), Open This Work's Citation Map and Open This Work's Reference Map
(the work joins the list and the view switches to the named graph).
The former "Show in Current Paper's Map" reveal and "Add to Another
Library…" entries are withdrawn.

### Titles and their markup

Zotero keeps a small citeproc-style markup set in a title field — `<i>`,
`<b>`, `<sub>`, `<sup>`, a small-caps span and a `nocase` span — and
renders it everywhere it shows a title. This plugin printed it, so a
sidebar row read `GaAs<sub>0.51</sub>Sb<sub>0.49</sub>/InP` (user report
2026-09-24). [richTitle.ts](../../src/modules/richTitle.ts) renders it
instead, through `Zotero.Utilities.Internal.renderItemTitle`, the same
renderer Zotero's tab bar, item tree, reader and citation dialog use, so a
title looks the same inside this plugin as outside it. That call is not
declared in `zotero-types`, so it is guarded and falls back to stripping
the tags: a missing renderer costs the styling, never the words.

A title is shown in two forms. Where it is displayed it is rendered;
where it is plain text — an accessible label, a tooltip, the Map's SVG
`<title>` — it is `titleText`, the words without the tags. The title bar shows
the name of the plugin in every view, never a work.
The card and row builders describe elements as data, which cannot hold DOM
nodes, so those write the words as the element's text and the markup in a
`data-rich-title` attribute, and `renderTitlesIn` renders them once the
tree exists; an element is therefore correct even if that pass never runs.

**A work you hold shows your own copy's title.** OpenAlex flattens a
title's markup before the plugin sees it and sometimes leaves a scar —
`Ho3+-Doped`, `Pr:LiYF 4` — and that loss is upstream and cannot be undone
here, since guessing which digits were subscripts would wreck `2-GHz`,
`4H-SiC` and `1195 nm`. What can be done is to prefer the better copy
already in hand: `libraryTitleFor` takes the title of the matched library
item, which keeps the markup, and only when the match still resolves to a
live regular item in the library it claims. It also ends a split where one
paper read one way in the sidebar and another in its card. A work with no
local copy keeps OpenAlex's text.

Every remaining menu that offers the four views reads `CENTER_VIEW_CHOICES`, the
View dropdown's own list, so all of them name the same four in the same
order with the same words (user decision 2026-09-24). The item menu in
the main window and the References pane's
card menu had each hard-coded their own order, and had drifted: the
dropdown grouped by direction while the two menus grouped by form. A
graph entry needs the paper's own DOI, which `centerViewNeedsDoi` decides;
a list entry does not.

Below the button row each view scrolls the highlighted paper block followed
by its cards. The block is one `CitationCenterPaperBlock` built by the
controller and rendered identically in both views (user decision
2026-09-23: the paper does not change with the view, so its block must not
either, and switching views cannot flicker): the title, the "date · venue"
line the cards use (a local item's date and journal, conference, proceedings,
book or publisher field; a remote work's OpenAlex date and venue), the DOI,
plus monitoring since and last checked for a monitored paper; an unmonitored
paper keeps to those core lines. A paper that is not monitored — an
unmonitored local item or a remote work — gets a **read-only** Citation List
read through the relationship service the way a Citation Map reads: no baseline, no unread state, nothing recorded, the Unread choice
hidden, a persistent footer status explaining the list and a notice when the
read stops after its page budget. Enrolment stays in the item context
menu; the Center never enrols a paper. The Reference List is the reference
pane described under the relationship service above.

Every pane ends in one footer (`paneFooter.ts`), hidden while empty, the
single place for transient information: a progress row with the control that
stops the run (Cancel for a citation check or a Check All batch, Pause for
a reference read or a Map refresh), status
rows only for a condition that carries its remedy (a failed library check
with Retry Local Status, a Map drawing failure with Retry) or a scan in
progress, and dismissible messages capped at three. Everything else is a
brief notice (`PaneFooter.announce`, five seconds, once per appearance of
the condition; failures stay until the condition clears): a paused, partial
or interrupted read, a stale or removed source, a read-only list, an import
outcome, the Map's scope and budget notices. The lasting reminder lives on
the control instead (user decision 2026-09-23): the read button and the
Map's Refresh Map turn amber (`data-attention`)
while a read stopped short or failed, and the References filter offers an
Unresolved choice with its count. The left footer carries list-level
matters (Check All progress and failure counts, the index scan, the
hidden-by-Unread notice); the right footer — one per view — carries the
selected paper's and the view's matters. Messages routed through
`citationWindowFeedback.ts` land in the footer of the pane their anchor sits
in; a card's message names the work and offers a Show action that scrolls the
card into view. Cards carry no inline messages. The user's own Mark as Read
never removes what the user is looking at (user decision 2026-09-24, after
the last unread citation's Mark as Read emptied the right pane and dropped
the paper from the left Unread list at once): under Unread Citations the
marked card stays in place with a gray Read badge and Mark as Unread available
while the count reads
the truth, and the selected paper stays in the sidebar's Unread list
reading as read, each until the user navigates — another paper, or the
filter chosen again — applies the new state
(`CitationResultListModel`'s retained entries;
`filterCitationCenterCandidates`' retained paper). When another paper is
chosen under Unread, its row is selected before the outgoing read row closes
from bottom to top over 300 ms, without a separate fade. A single clipping
wrapper shrinks around the full-size card, so its text and padding do not
relayout during the fold. Rows below rise in normal layout while rows above
stay still. Scroll anchoring is suspended for this fold. A rerender retains
the wrapper until the transition finishes or the view changes. The departing
row cannot receive input, and reduced-motion settings skip the transition. A filter
choice removes the retained row directly. Rebuilding the current paper's
detail model transfers that transient retention; saved per-paper reading positions
do not, so navigation cannot resurrect read cards. An unread ID absent from cached
metadata gets an actionable localized placeholder with its OpenAlex ID. That
placeholder is view-only and is never persisted as real work metadata. After
acknowledgement it follows the same transient card-retention rule.

**A mark disturbs nothing else** (2026-12-26, after the window flickered at each
Mark as Read). From the submission of a write until the next read of the
tracker store, the detail, the sidebar and the Map are _updating_: they keep the
values of the last successful read, however many writes overlap. The values
become _unavailable_ only when their read failed, when there was none for the
selection, when the library index they need is not there, or when the store's
runtime ended or was replaced. An old value never passes as current: the
attribute `data-unread-availability` says the state at once.

- _Updating_ moves nothing and is not announced. Its line "Updating…" stands
  outside the flow and shows only after a second without a break; the delay is
  in the stylesheet. _Unavailable_ is shown and announced at once.
- The clicked button is off and busy until its card is new. Mark as Read and
  Mark as Unread of the other cards go on working, because the store reads each
  card again before it writes; they are off when the store takes no writes. The
  Unread filter and the choice Unread Citations go on working too and filter the
  kept rows and cards at once. Actions that take their target from an unread
  state (the latest unread citation of the item menu, mark all) wait.
- The next read replaces only the cards, rows and header lines that differ. The
  focus goes to the same action of the same work, also when a write overtakes
  the painting and when the card has other buttons now, but never away from
  where the user has put it meanwhile. An action that is gone or off leaves the
  focus on its card, a work that is gone on the pane: neither does anything on
  Enter, and Tab goes on from there. Each window has one record of where the
  reader is (`followReader`), which every paint asks. A window that is behind
  takes no focus; it asks when it is in front again. The scroll position stays.

A successful
complete citation check intersects unread IDs with the returned citation set,
while preserving seen-ID history; cache restoration alone never clears alerts.
The sidebar deliberately has no numeric
unread badge: unread state drives filtering, visual emphasis, and
accessible labels only, never ordering (2026-09-23). Do not restore a sidebar count badge without an explicit
product change. Sidebar rendering reuses a row while its title and location are
unchanged; selection, monitoring and the unread count update it in place, and
its listeners dispatch with the current paper object. Only changed
rows are rebuilt and only reordered rows move. Its divider is resizable with a machine-local
remembered user split ratio; before the user resizes it, the sidebar uses a bounded
responsive width, and double-clicking the divider restores that adaptive
default. The filter group does not grow into spare header space, so widening
the pane cannot raise its measured minimum or prevent shrinking/resetting it.
The adaptive default fits the header row's natural width — the filters,
Check All and the collapse toggle with the row's gap and padding, measured
in the live document, with a 320px default floor. This fits the
buttons on default opening and double-click reset (2026-09-27 user
clarification of the 2026-09-23 header-fit decision). Empty Recent and Unread
lists also fit their updated headers while using that default. Manual dragging and
keyboard resizing have no fixed minimum expanded sidebar width; the
620px right-pane minimum remains. Filter buttons clip at the end;
header/count updates, window resizing, view changes and collapse/restore
do not enlarge a remembered user split to fit the header. While a drag is
active, automatic relayout cannot reset its live width. The pointer's initial
offset within the divider is retained, and move bursts update layout once per
animation frame; release flushes the last pending move and saves once. At
60px or narrower the drag previews a 36px folded strip with its expand toggle;
the preview clears at 84px or wider. Only the existing divider line is
highlighted during dragging or hovering. Keyboard focus has a separate
`:focus-visible` outline; retained pointer focus cannot latch the line's colour.
No second sidebar-edge
highlight or width animation is added. Release commits the preview,
while Escape or pointer cancellation restores the pre-drag layout. Folding
keeps the pre-drag expanded ratio and only the current window's folded state;
the strip retains its 8px draggable divider, which expands it by dragging
right. The toggle restores the remembered expanded ratio, and double-click
expands and resets to the header-fitting default. Home folds, End expands
to the right-pane limit, and arrows adjust or fold near the same threshold.
Lost pointer capture
or a move without the primary button ends and remembers the last valid
width/state. Capture failure
leaves no active drag, and disposal releases capture without saving an
unfinished split. Every end restores the layout's previous text-selection
setting. The Citation List
reuses the complete single-paper results with the unread and local-library
filter choices. A citing-work card shows its normalized DOI when supplied and
the primary OpenAlex source beside the date. If the primary source is absent,
an available best open-access source is labelled as a source rather than a
journal; when both are absent, no venue is invented. Unchanged citation cards
stay in place on refresh; changed
data replaces the affected card and a changed order moves the affected cards,
preserving the existing reading-anchor restoration. Temporal status uses one
normalized new/unread ID lookup per detail render, with baseline first and new
before unread, and each render builds its list entries only once.
Opening or changing selection alone never performs citation
discovery for a monitored paper; missing cached details can trigger metadata
restoration for known IDs. Explicit Check/Refresh
entry points request a check. The native title bar closes the
full-window center without a duplicate content footer. Opening the center from a
paper-specific check selects that exact paper while retaining the monitored
paper navigator. The sidebar context menu uses only flat native menu items. An
unfiled paper offers the library root; a filed paper instead lists every direct
`Library / Collection / …` destination below a disabled heading, including
explicit ancestor and descendant memberships. In-library citing-work cards use
the same destination model: they open a sole library root or sole collection
directly and show an anchored native collection/location chooser only for
multiple destinations. Duplicate DOI items at the
same destination are grouped and selected together. Both surfaces call one
Zotero-native navigator that switches to the library tab, waits for collection
content, selects the exact items, and focuses the main window only after a
successful selection. Every entry path and Check All exclude unavailable and
not-yet-verified papers;
their diagnosis and coverage recheck stay in Zotero's main item view. Citation
history for papers no longer monitored is excluded unless such a currently
checkable paper is the explicit focused target. The center uses
canonical citation state and the machine-local exact-result cache and does not
project or scan the complete Zotero library.

Center windows are tracked in one process-level registry keyed by
`overview` or `paper:<library>:<itemKey>` for standard entry windows. Explicit
**Open in New Window** requests receive an additional unique session suffix,
so even the same paper can be compared in separate windows. Registry keys stay
stable while sidebar selection changes. An entry whose key already has a
live window activates it and sends selection and filter commands to it. It does
not recreate the DOM, discard scroll or layout state, or cancel an unrelated
in-progress refresh merely to bring a window forward. If that entry's window
has navigated elsewhere, reopening the entry selects the requested paper there.

Every window, paper windows included, offers Check All for every monitored
paper (the paper-window exclusion was withdrawn 2026-09-23 because such a
window lists all monitored papers too; the button was Refresh All until the
user's review of the same day settled that it is the monitoring pass — the
same citation check the automatic pass and Settings > Check Now run,
committing baselines and unread state — and named it so; it acts on every
monitored paper whichever filter or view is shown). Each window keeps its own filters and
reading position. Ordinary sidebar clicks select another paper in the same
window and retain the sidebar filter. The native title bar always
shows the fixed localized product name (**Zotero Citation Tracker**);
paper identity appears only in the window content.
Switching cancels or invalidates the previous detail load. The sidebar context
menu's **Open in New Window** opens an independent session with the current
sidebar filter; merely opening that menu does not change the source selection.

Queued entry requests carry a navigation revision: a later sidebar selection,
sidebar filter or different entry request invalidates older queued navigation.
An explicit paper Unread request overrides that paper's saved result filter
when its detail renders; ordinary navigation still restores reading state.
Only the current load owns refresh-progress cleanup. Closing a window invalidates
its selections and queued requests, and late callbacks do not update its UI.
A paper that Check All has already fetched is still recorded.
Teardown registration is independent of the ready bridge: `CenterCleanup`
receives each acquired resource immediately and retains the established
subscription/layout/sidebar/References/Map release order. Partial initialization
failure releases every acquired resource, and one cleanup error cannot skip
later releases. Index scans and queued requests have their own idempotent
disposal; late results cannot repopulate a disposed owner. Active request work
is still cancelled by the window's existing load controllers. The Map removes
its document Escape listener and releases fullscreen when its document stays
open; disposed views reject further rendering/actions. Map disposal commits its
disposed state before fullscreen restoration, and isolates layout, listener,
session and renderer releases so one exception cannot skip the remaining cleanup.
MapPane itself owns and disconnects its region ResizeObserver and removes its
local Escape handler. It clears retained renderer references on final disposal;
a queued observer callback checks disposal before reading geometry. Its loading
Pause action captures the shown session and checks visibility, identity and
disposal before cancelling, so a stale control cannot stop another paper. Pause
applies to the active base or expansion without marking a navigation interruption.
Nested pane hosts also report their owner disposed as closed and guard direct
navigation, refresh and toolbar callbacks. References hides its section/footer
and clears its pane on disposal, even when the document survives.
References exposes source matching through a query, not its mutable registry.
Reset clears the References model's visible selection before suspending the
read, retaining its entry and accepted data. Queued renders cannot restore
cleared content even if the window still names the same paper; reopening
selects the retained entry and an interrupted read waits for Continue.
Sidebar popup commands check owner disposal and host closure at execution,
including native entries retained after their popup was removed.
Map sessions compare normalized identity as well as paper key/direction. A
changed or removed DOI releases both directions' old sessions and drawings;
the visible graph is revalidated on render and refresh. An equivalent normalized
DOI retains its session and does not start another read.
Changing papers removes the previous paper's actionable detail immediately,
after saving its reading state, while the new cache/library lookup is pending.

Window size is never remembered (2026-09-22 user decision): every Citations
Center window opens at the shared computed geometry, and manual resizing or
maximizing lasts only for that window's session (the layout observes its
own size, so Maximize and Restore lay the panes out even where the host
sends no resize event; an opening maximized by default was tried and
withdrawn on 2026-09-24 because a zoomed window is not the macOS
convention). The split ratio remains a
remembered preference shared by overview and paper windows. Reading positions
and result filters belong to
the live window session, not persistent preferences for closed paper windows.

The Center sidebar owns an explicit Check All action for currently
monitored papers. It checks the papers one after the other, as the automatic check does:
each is fetched and recorded before the next is asked for, so its number stands at
once, a cancellation keeps what was finished, and a paper that cannot be fetched or
recorded is counted as failed. A failure of the store itself ends the run. It shows its progress and Cancel in the sidebar footer only while active. The
selected-paper refresh remains independent and reports paging progress and
Cancel in the right pane's footer while leaving the existing detail content
visible. Batch and selected-paper refreshes disable each other. After each commit, the center
rebuilds its citation-state index and detail cache before repainting the sidebar
and selected detail; the shared citation-results invalidation also refreshes the
native collection-tree reminders, while the completed check-status event has
already refreshed the affected Citation Status rows.
Check-status events update the Center's actions and reconcile its selection
without rebuilding unchanged sidebar rows; citation, monitoring and library
changes still render the rows whose information can have changed.

Citations Center implementation is separated by responsibility: the tested
`citationCenterModel.ts` owns reusable-window, filtering, ordering, progress,
and responsive sizing rules; `citationCenterView.ts` owns the static shell,
the paper block, citing-work cards, the fixed button row and shared button
descriptions; `referencePane.ts` owns the Reference List's rendering; and
`resultsDialog.ts` remains the controller for Zotero state, requests,
cancellation, selection, the view switch, the hosted reference model and
incremental repainting. Keep DOM identifiers in
the view stable because the controller deliberately resolves those nodes after
`citationCenterHost.ts` opens the owned `citationCenter.xhtml` chrome window
and builds the shell into it; visual constants live as named values in
`windowValues.css`, which `sharedWindow.css`, `citationCenter.css` and
`windowMenus.css` use, with only runtime-computed values inline.

The superseded `citationItemActions.ts` cache-only opener and old
`collectionScope.ts` collection-check helper remain removed. Collection
monitoring is now a durable recursive rule, not a separate results UI:
Citations Center consumes the deduplicated effective-paper union and does not
group or categorize rows by collection. Canonical v2 synchronizes collection
targets and tombstones; each device resolves current Zotero membership locally
so a target arriving before its Zotero collection remains safely pending.
Active English and Simplified Chinese add-on message sets are in exact key
parity and have no unreferenced runtime keys.

The declarative Citations Center shell and paper-detail view have an isolated
DOM/action contract suite. Their Fluent labels can be injected by tests but
default to the same runtime localization. Real Zotero 10 visual, native-menu,
OpenAlex, cancellation, theme, scaling, and accessibility checks are tracked in
`doc/validation/CITATION_CENTER_TEST_CHECKLIST.md`; each entry remains pending unless a
matching manual run is recorded in that version's Validation record in
`CHANGELOG.md`. `doc/validation/ZOTERO_10_COMPATIBILITY_AUDIT.md` describes only
the current product surface and no longer asks testers to exercise removed
collection-check commands.

## Citation Tracker layout

### Native typography

Owned Center hosts and destination dialogs register once with Zotero's
`UIProperties.registerRoot` when available. Native platform styles supply the
family; there is no bundled font or plugin font preference. Hosts without this
capability retain the native stylesheet default. Registration is weakly held by
Zotero; plugin observers and pending timers are disposed by their existing owners.
Settings keep their host-owned typography; the menus of our windows follow the
same registration.

The roles `--ct-type-*` derive from `--zotero-font-size` with a 1rem fallback.
The ratios use the inspected 13px native default: 13px controls, 14px card
headings, 18px paper headings, 12px metadata, paths and badges, 20px for the large
numbers of a card, 16px for inherited text and headings of a pane. Unitless
line heights and intrinsic button heights allow enlargement; layout geometry is
not multiplied wholesale and devicePixelRatio is never applied to CSS text sizes.

Native non-bubbling UI-property events are observed in document capture, with
font-ready/loading events coalesced through a cancellable timer. CenterLayout
remeasures its adaptive header without rebuilding lists or changing manual split
preferences. Map years use the native text scale times inverse camera scale;
hidden Maps use their last drawing scale when updating labels, preserving node
transforms. Core-rank text and HTML Map content share the CSS text roles. Font
updates do not change graph facts, node radii, retained camera or selected paper.
Remaining platform/display acceptance belongs to the
[typography checklist](../validation/CITATION_CENTER_TEST_CHECKLIST.md#native-typography-and-scaling).

### Pane geometry

The Center preserves a user-selected split ratio during window resizing.
Both panes share a 14px base inset (`--cc-pane-inset`) for controls and
content. Headers, pane footers, list scrollers and the Map reserve symmetric native thin
scrollbar gutters, keeping the collapse toggle aligned with paper rows and
preventing inset changes when lists overflow or views change. The folded
header has no gutter. The Map takes the whole pane below the toolbar, without an
inset, a frame or a ground of its own. The
adaptive opening/reset fit includes the header gutters without constraining
manual dragging. Both view scrollers use the sidebar list's 10px top inset,
so the first sidebar row and the paper block start on
one line (user review 2026-09-23). The paper block and every card in both
views share one vertical rhythm: text lines 4px apart, a control row 8px
below the line above it, the block and cards 8px apart (`--cc-card-gap`, also
shared by sidebar paper rows); the block shows
Monitoring since and Last checked on their own lines. All three list scrollers
use 14px bottom padding, with no trailing margin on the final card; intermediate
cards remain 8px apart. Sidebar titles retain rich visual formatting and their
two-line limit; hovering the title reveals the full plain title, and accessible
row labels use plain titles while retaining location and unread information.
Sidebar and result cards share transparent idle surfaces, 1px subtle borders
and 8px corners. The buttons of the window clear Zotero's native background images
so that the teal tint and stripe of a selection and the pointer cues are visible. Sidebar text density,
selection/read semantics and keyboard behavior remain distinct from result actions.
Manual splits have
no fixed left floor and retain the 620px detail minimum; their layout minimum
is 628px including the divider, or 664px with the 36px folded strip. The
adaptive default uses at least 320px left and may raise its layout minimum
to fit the left header.
Since 2026-09-23 no feature window imposes a native minimum size
(so Windows snap layouts can tile them on any screen; the earlier root CSS
minimum that constrained the native window is removed): a window narrower
than the layout scrolls horizontally in the host to reach the full layout.
The divider answers drag, arrow keys, Home/End and double-click reset and
stores one ratio for every Center window. Temporary clamping never overwrites
the preferred ratio. The former 520px
sidebar cap is removed for user splits; double-click restores the adaptive
default and clears both ratio and legacy pixel preferences. Old pixel widths
migrate once using the loaded layout width excluding the divider. Each
window's left column collapses to a toggle strip for that window's session
(the sidebar column becomes 36px and retains an 8px divider;
the split ratio remains the only remembered layout preference, beside the
viewing-history preference which is content, not layout), and toolbar
rows in every window do not wrap: their buttons keep single-line labels and
a row that no longer fits is clipped at its end rather than reflowed (user
decision; list rows and card actions still wrap). Native
window tests verify the shrink/scroll and collapse behaviour directly;
occluded test windows receive
explicit resize events to exercise ratio restoration and reset behavior.

Pane footers intentionally overlay cards, including persistent reminders.
The user reaffirmed this priority on 2026-09-27: appearing or disappearing
must not move cards, add dynamic trailing scroll space or automatically scroll
the list. Possible temporary coverage is an accepted presentation tradeoff.
Their ground is the overlay's tint of 97 % over a 16px backdrop blur with 150%
saturation, because a lighter tint does not hide what is below on a translucent
window. Without the window material, with reduced transparency and in forced
colours it is opaque. There is no blur
animation or change to footer timing, card geometry or scrolling space.

## Dropdown selection feedback

View, filter, year and level use the same native XUL menulist helper with
native=true. The control owns its selected value, popup, selection marker and
keyboard behavior. Localized accessible labels describe each selector's purpose;
the native selected value provides its selection semantics. Dynamic option
labels refresh the displayed selection; option visibility follows the current
view. Tooltips use tooltiptext. Native selectors do not imitate the former
HTML button's pressed appearance; the selected label identifies the filter.

The user accepted the year trial's appearance and authorized unification.
The old HTML menu-button implementation and year-only helper are removed.
Actual screen-reader and macOS acceptance remain untested.

## Control visual detail alignment

Native toolbar selectors and HTML action buttons use the same --ct-type-control
text role. Toolbar controls share a height derived from that text role, with a
28px floor. Both header rows share the control height plus identical padding and
border space, aligning their bottom dividers. Native selector selection/popup
behavior remains intact; its outer skin shares HTML button background, border,
radius, padding, hover and focus rules instead of host gradient layers.
HTML buttons use Zotero's --color-button base where available, retaining the
previous translucent-gray fallback. The pointer mixes 8% and pressing 14% of black
or white into that base. The read button (Refresh) is the one filled teal button.

Unselected read sidebar rows retain their .68 dimming, but their location text
is no longer dimmed a second time. Selected location text inherits the selected
foreground at full opacity. Forced colors removes sidebar dimming. The focus ring
is 2px teal with a gap of 2px; clipped rows leave room for it.
The existing no-wrap/clipping policy and group spacing are unchanged at the
user's request to exclude overflow work; optional wider grouping would consume
more scarce toolbar space and is not implemented.

The toolbar height follows Zotero font scaling, not a fixed screen-pixel height.
The compact sidebar collapse toggle remains smaller by design and centered in
the shared row. Selected/primary/disabled states remain distinct.

Sidebar selection reveal uses native scrollIntoView. The paper list defines
scroll-padding-block matching its 10px/14px content padding so automatic
start/nearest alignment preserves the visible inset.

Passive sidebar redraws do not request selection scrolling. Explicit opening/
navigation requests reveal at the top; filter changes reveal at start or nearest
for Recent. Empty results consume the request. Secondary action buttons use
normal weight/full opacity; opacity reduction is reserved for disabled actions
(the separate read-card dimming remains unchanged).

Attention controls retain their amber when hovered/pressed; the same 8% and 14%
supply feedback without replacing the persistent state color.
Disabled controls do not receive this pointer feedback.

Button selected/attention states change colors, not font weight or border
width. Stable typography prevents state-only changes from moving neighbors.
Persistent primary-action emphasis remains independent of interaction state.

Graph expansion uses Zotero 20px universal maximize/minimize arrow resources
rendered at 10px (approximately 8px visible bounds, matching the camera-fit
glyph in its 14px canvas) with context-fill inherited from button color; the button
retains its 24px minimum target. Expand Graph / Restore Layout
labels describe in-window expansion; the operating-system title bar is unchanged.
The camera-fit glyph remains custom. The host restore.svg is a document restore
action and is deliberately not used for layout restoration.

The two icon buttons in the graph's corner are 24px square with a centered 14px
square icon frame; the menus before them have the same height and quiet look. Optical adjustment happens inside that frame (10px host arrow
image versus 14px camera SVG); hover/focus targets share button geometry.
The decorative frame ignores pointer events and is hidden from accessibility.

## Title line stability

Sidebar titles reserve two lines (2.7em at line-height 1.35), followed by the
single-line location. Long sidebar titles retain two-line ellipsis. Right-side
paper and result titles stay complete with natural wrapping and card height.
Only sub/sup inside data-rich-title receives 75% font size, zero inline line
height, baseline alignment and relative offsets (-.2em bottom for sub, -.4em
top for sup). The normal title baseline remains unchanged. No item metadata or
plain Unicode script characters are rewritten. Native font scaling remains in
control; physical glyph clipping and macOS acceptance require visual review.

The citation list omits the redundant filtered/total count line when every
matching result is displayed. The dropdown owns filter counts; partial-display
progress remains while more batches are available. Empty/error feedback stays.

Pane scrollbars use Zotero's --color-scrollbar and
--color-scrollbar-background variables with native thin width, matching its
Windows item-pane styling. Aligned header/footer/Map gutters use the same width.
No plugin opacity or hover overrides remain. Native state feedback and
forced-color handling remain with Gecko.
