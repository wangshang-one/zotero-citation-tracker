# Citation Center design

Extracted from [PRODUCT_BEHAVIOR_DESIGN.md](PRODUCT_BEHAVIOR_DESIGN.md) on 2026-11-10.
This document owns the following current behavior or acceptance sections;
extraction changes no implementation or recorded validation outcome.
How the window looks (scale, ground, colours, states, menus, title bar) is owned by
[MAIN_WINDOW_DESIGN.md](MAIN_WINDOW_DESIGN.md).

## Decided by the user

Binding until the user changes it, and so is what is marked `(user, <date>)` at its place below; the rest of this document changes under the usual rules.

- **`palette`** (2026-11-10). The colours of the indicators stay as they are; the user accepted them in their
  environment, the green of unselected rows included. A selected or forced-colour collection mark may look the same for
  unread and current. Since 2026-12-28 the mark is the collection's icon, in the user's choice of signs and colours. No
  colour work starts without new evidence or a request.
- **A digit in its status ring.** Unread numbers have no ring since 2026-11-10, and the user accepted the look. The test
  of the digit's place is retired, its strict criteria were never met, and its centring is not taken up again
  ([evidence](../../artifacts/status-centering/REPORT.md)).

## Zotero Craft

Citation review uses one window, **Zotero Craft** (the 2026-09-23
merge of the former Citations Center and References Center, recorded in
[the merge record](../archive/CENTER_MERGE_PLAN.md)). Its independently scrolling left
pane lists papers in two parts, All and Unread (user decision 2026-12-26; the
look and the rules of the list are in
[the design of the main window](MAIN_WINDOW_DESIGN.md#8-list)). All
shows the OpenAlex-verified monitored papers, Unread those with unread citations
(the main-window View n Unread Citations entry shows its paper with both
the left Unread list and right Unread Citations filter selected), both
ordered by publication date, newest first (user decision 2026-09-23: the
former unread-count-then-last-checked order, frozen per window session so
rows would not jump, gave a long list no readable order; Zotero's
multipart date head is the key, undated papers sort last, ties by title,
and unread state and check times no longer move rows, so no per-window
order snapshot exists). In a new or existing window a paper opened from Zotero chooses
Unread when monitored with unread citations, All for other monitored papers. Until the counts
are current it chooses All, then decides once unless the user chose a part or another request intervened.
Opening without a paper keeps the part, initially All. Inside the plugin, rows, results and the Map keep it too.
The result filter follows the view as before. An unread entry sets both filters to Unread only for a monitored paper.

For an unmonitored paper opened from Zotero, even through an unread command or notification,
neither part is pressed. The read-only list shows all results if the saved filter was Unread. Both keep their counts.
The list holds only the title and Unmonitored at its head, once, in place of the footer.
Choosing either part keeps the work open and moves its name to the footer. Until then another
unmonitored work replaces it there at the head. If the work becomes monitored or a monitored
work opens, even from a result, its count chooses the part. This state is local to the window.
There is no viewing history. The five preferences of the former list Recent are cleared once by
[runtimePreferenceCleanup.ts](../../src/modules/runtimePreferenceCleanup.ts). The
list shows each paper's Zotero library and one deepest complete collection path.
Switching between the parts never reorders: the selected
paper's row is scrolled to the top of the list (`scrollIntoView` at
`start`, so its neighbours stay reachable), and a selected paper the part
does not hold is not added to it (user decision 2026-09-23): the
switch goes through, the right pane keeps showing the paper, and the footer of the
list names it with the reason (not monitored, not among the unread, or monitored without
confirmed citations) until it has a row or another work is opened. The numbers of All and
Unread, the rows and that reason follow one criterion: a paper belongs to the list when it
is monitored and OpenAlex has confirmed that its present DOI matches the work of
its list, when a list already exists. The sidebar names a changed DOI or a DOI
confirmed to name a different work. The right pane says what to do in one status
row of its footer that stays as long as
the paper has no confirmed citations and changes with the reason. While it is not known which papers are monitored, or
what is unread, the footer gives no reason that rests on it.

The window's view is global ([merge record](../archive/MAP_MERGE_PLAN.md)): a
toolbar leads the right pane, with a switch **List | Map** and a switch
**Citations | References | Both** (user decision 2026-12-26, in place of a **View**
dropdown; [the toolbar](MAIN_WINDOW_DESIGN.md#9-content)). Together they name the
five views: the two lists and the Map of citations, of references and of both.
Switching the view keeps the paper, selecting
a paper keeps the view, and an entry naming a view (`showCitationCenter({
view })`, a paper entry point, an open request to a live window) sets it.
The head of the list, All, Unread and Check All, is the same in every
view. The right pane has a
fixed toolbar above one surface per view: after the switches, a **Filter**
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
**Paper Info**, which opens the card of the open work, and a read button
(Refresh Citations; Refresh References, or Read Again after a changed DOI;
Refresh Map; after a read that stopped, Continue with Refresh as an ordinary button before it), the read button disabled while a run is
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
Each result is one row with a rule below it, the same in both lists
([a result](MAIN_WINDOW_DESIGN.md#9-content)). Below the title come the authors, then date · venue,
then the DOI or, for an untitled work without a DOI, its OpenAlex ID. Each stands on its own
line behind its sign and wraps as needed. Empty lines are omitted. "Card" in this document means that row or the card
of a work. The read state of a monitored result shows in the weight
of its title and, where it can be marked, in the envelope of its button, green for unread and gray for read; only a screen reader
hears the word (user, 2026-12-30). Mark as Read and the retained row's Mark as Unread are quiet buttons. A work in a library (including another Zotero library) shows its
library/collection path in blue; Not in Library is gray. Read-only results
have no recorded read state. The actions of a row stand in its last line, among them
Official Page and OpenAlex as buttons of their own (user decision 2026-12-27, in
place of a menu Open). In the Reference List the last one is **Open in**, a menu
with what is about that work alone: Open in Citation List, Open in Citation
Map, Open in Reference List and Open in Reference Map (the work joins the list
and opens on the named view; a remote work whose DOI matches a library item —
the hosted model's entries first, then the library index, the first copy when
several exist — opens as that local paper).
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

Every menu that offers the four views reads `CENTER_VIEW_CHOICES`, so all of them name the same four in the same
order with the same words (user decision 2026-09-24). The item menu in
the main window and the References pane's
card menu had each hard-coded their own order, and had drifted. A
graph entry needs the paper's own DOI, which `centerViewNeedsDoi` decides;
a list entry does not.

Below the toolbar each view scrolls its results alone. What a block of the paper over them
said until 0.24.0 is in the card of **Paper Info** (user decision 2026-12-26), one card in every
view, built by the controller (`openWorkCard`): the title, the authors, the "date · venue"
line of a local item (its date and journal, conference, proceedings,
book or publisher field) or of a remote work (OpenAlex's date and venue), the DOI, the count and the year,
its places with their actions, and monitoring since and last checked for a monitored paper. What is
empty is left out. A paper without a current
list says there why: its DOI changed, names a different work, is missing, or is
unknown to OpenAlex. A paper that is not monitored — an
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
with Check Library Again, a Map drawing failure with Draw Again, an open paper whose
citations are not confirmed) or a scan in progress, and dismissible messages capped at three. Everything else is a
brief notice (`PaneFooter.announce`, five seconds, once per appearance of
the condition; failures stay until the condition clears): a paused, partial
or interrupted read, a stale or removed source, a read-only list, an import
outcome, the Map's scope and budget notices. A notice speaks of an earlier list only where one is kept. The lasting reminder lives on
the control instead (user decision 2026-09-23): the main button of the toolbar is an amber Continue (`data-attention`)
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
marked card stays in place, reading Read in gray, with Mark as Unread available
while the count reads
the truth, and the selected paper stays in the sidebar's Unread list
reading as read, each until the user navigates — another paper, or the
filter chosen again — applies the new state
(`CitationResultListModel`'s retained entries;
`filterCitationCenterCandidates`' retained paper). When another paper is
chosen under Unread, its row is selected before the outgoing read row closes
from bottom to top over 300 ms, without a separate fade. A single clipping
wrapper shrinks around the full-size card, so its text and padding do not
relayout while it closes. Rows below rise in normal layout while rows above
stay still. Scroll anchoring is suspended meanwhile. A rerender retains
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
A paper with unread citations has their number at the end of its first line
(user decision 2026-12-26, which replaces the one of 2026-09-23 against a number
here); unread state never decides the order. Sidebar rendering reuses a row while its title and location are
unchanged; selection, monitoring and the unread count update it in place, and
its listeners dispatch with the current paper object. Only changed
rows are rebuilt and only reordered rows move. Its divider is resizable with a machine-local
remembered user split ratio; before the user resizes it, the sidebar uses a bounded
responsive width, and double-clicking the divider restores that adaptive
default. The adaptive default fits the natural width of the head of the list, both
parts and Check All with its word, measured in the live document, with a floor of 320px.
The floor holds for every way to change the width: dragging, the arrow keys, Home,
a stored ratio and a small window. Where the head has less room than it needs, Check All
shows its sign alone; its name and tooltip stay. The right pane keeps 480px. Count updates, window resizing and view changes
do not enlarge a remembered user split to fit the head. While a drag is
active, automatic relayout cannot reset its live width. The pointer's initial
offset within the divider is retained, and move bursts update layout once per
animation frame; release flushes the last pending move and saves once. Only the
existing divider line is highlighted during dragging or hovering. Keyboard focus has a separate
`:focus-visible` outline; retained pointer focus cannot latch the line's colour.
No second sidebar-edge highlight or width animation is added. Escape or pointer
cancellation restores the width before the drag. The list cannot be folded away
(user decision 2026-12-26), and a fold that an older version stored is ignored. Home goes to
the floor, End to the right-pane limit, and a double click to the adaptive default.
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
stay in place on refresh, a change of the read state alone is written into the card (`markResultRow`), other changed
data replaces the affected card and a changed order moves the affected cards,
preserving the existing reading-anchor restoration. Temporal status uses one
normalized new/unread ID lookup per detail render, with baseline first and new
before unread, and each render builds its list entries only once.
Opening or changing selection alone never performs citation
discovery for a monitored paper; missing cached details can trigger metadata
restoration for known IDs. Explicit Check/Refresh
entry points request a check. The native title bar closes the
full-window center without a duplicate content footer. Opening the center from a
paper-specific check selects that exact paper and the part it belongs to. The sidebar context menu uses only flat native menu items. An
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

Since the user's request of 2026-12-27 each window has a session ID. The most
recently active live window takes entries, including while it starts. A row
targets its own window. **Open in New Window** creates a comparison window.
Check All runs the monitoring pass for all monitored papers in every view.
Each window keeps its own filters and reading position. Ordinary sidebar clicks select another paper in the same
window and retain the sidebar filter. The native title bar always
shows the fixed localized product name (**Zotero Craft**);
paper identity appears only in the window content.
Switching invalidates the previous detail read. The sidebar context
menu's **Open in New Window** opens an independent session with the current
sidebar filter; merely opening that menu does not change the source selection.

Each window keeps one pending destination. The latest entry, row or filter wins,
including during startup or a destination question. A check belongs to its
paper across switches. During Check All, individual requests wait once per
paper until the batch ends. Read-only lists can load throughout the batch.
Citations shows the selected paper's running check, its progress and Cancel,
also on return, and reports a failure there. Unread sets both filters. A
request for the filters already shown preserves the page and reading position.
Ordinary navigation restores the reading state.
Only the current load owns refresh-progress cleanup. Closing a window invalidates
its selection and pending destination, and late callbacks do not update its UI.
A paper that Check All has already fetched is still recorded.
Teardown registration is independent of the ready bridge: `CenterCleanup`
receives each acquired resource immediately and retains the established
subscription/layout/sidebar/References/Map release order. Partial initialization
failure releases every acquired resource, and one cleanup error cannot skip
later releases. Closing cancels the reads and checks. The Map removes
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

For opening size see [the main window](MAIN_WINDOW_DESIGN.md#11-narrow-windows).
Every window saves the shared split ratio. Reading positions and filters live
in the window until it closes, for the 50 papers seen last.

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
the toolbar, the rows of the citing works and shared button
descriptions; `resultRow.ts` owns the build of a row in both lists, `workCard.ts` that of the card of a work
and `paperInfoCard.ts` where and how the open work's card opens; `referencePane.ts` owns the Reference List's rendering; and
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

## Zotero Craft layout

### Native typography

Owned Center hosts and destination dialogs register once with Zotero's
`UIProperties.registerRoot` when available. Native platform styles supply the
family; there is no bundled font or plugin font preference. Hosts without this
capability retain the native stylesheet default. Registration is weakly held by
Zotero; plugin observers and pending timers are disposed by their existing owners.
Settings keep their host-owned typography; the menus of our windows follow the
same registration.

The roles `--ct-type-*` derive from `--zotero-font-size` with a 1rem fallback.
The ratios use the inspected 13px native default: 13px controls, 14px titles
in a list, 18px for the title of the open work, 12px metadata, paths and badges, 20px for the large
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
The inset of a pane (`--cc-pane-inset`) is 12px in the list, its head and footer included, and 16px
in the right pane. The rows of both panes reach the edges; those of the right pane are as wide as the pane, whether or not
a scrollbar lies over their end, so that neither an overflow nor a change of the view moves a column. The Map takes the whole pane below the toolbar, without an
inset, a frame or a ground of its own. The
heads of both panes are 48px high and their rules one line. Sidebar titles retain rich visual formatting and their
two-line limit; hovering the title reveals the full plain title, and accessible
row labels use plain titles while retaining location and unread information.
Results and the papers of the list are rows with a rule below each. The buttons of the window clear Zotero's native background images
so that the teal tint and stripe of a selection and the pointer cues are visible. Sidebar text density,
selection/read semantics and keyboard behavior remain distinct from result actions.
The list keeps at least 320px and the detail 480px, so the layout minimum is
808px including the divider; the list gives way first, to its floor. The rail stands beside the layout and takes its 64px, more with
enlarged type, from the window and never from these two.
Since 2026-09-23 no feature window imposes a native minimum size
(so Windows snap layouts can tile them on any screen; the earlier root CSS
minimum that constrained the native window is removed): a window narrower
than the layout scrolls horizontally in the host to reach the full layout.
The divider answers drag, arrow keys, Home/End and double-click reset and
stores one ratio for every Center window. Temporary clamping never overwrites
the preferred ratio. The former 520px
sidebar cap is removed for user splits; double-click restores the adaptive
default and clears both ratio and legacy pixel preferences. Old pixel widths
migrate once using the loaded layout width excluding the divider. The
toolbar goes on to further lines group by group and is never cut (user decision 2026-12-26, which
replaces the one that clipped it; [a narrow toolbar](MAIN_WINDOW_DESIGN.md#9-content)). Native
window tests verify the shrink/scroll behaviour and the floor directly;
occluded test windows receive
explicit resize events to exercise ratio restoration and reset behavior.

Pane footers intentionally overlay rows, including persistent reminders.
The user reaffirmed this priority on 2026-09-27: appearing or disappearing
must not move cards, add dynamic trailing scroll space or automatically scroll
the list. Since the new main window every list has a constant room after its last row
([rule 6](MAIN_WINDOW_DESIGN.md#6-what-lies-over-other-content)); possible temporary coverage beyond it is an accepted presentation tradeoff.
Their ground is the [Mica](MAIN_WINDOW_DESIGN.md#6-what-lies-over-other-content) of all that lies over other
content. Without the window material, with reduced transparency and in forced
colours it is opaque. There is no
animation or change to footer timing, card geometry or scrolling space.

## Dropdown selection feedback

Filter, year and level use the same native XUL menulist helper with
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
28px floor. The head of the list and the first line of the toolbar share the control height plus identical padding,
so that their dividers are one line while each has one. Native selector selection/popup
behavior remains intact; its outer skin shares HTML button background, border,
radius, padding, hover and focus rules instead of host gradient layers.
HTML buttons use Zotero's --color-button base where available, retaining the
previous translucent-gray fallback. The pointer mixes 8% and pressing 14% of black
or white into that base. The read button (Refresh) is the one filled teal button.

A row of the list is never dimmed: its weight and its number say what is unread. The focus ring
is 2px teal with a gap of 2px; in a row of the list, which reaches the edges, it stands inside.

The toolbar height follows Zotero font scaling, not a fixed screen-pixel height.
Selected/primary/disabled states remain distinct.

Sidebar selection reveal uses native scrollIntoView.

Passive sidebar redraws do not request selection scrolling. Explicit opening/
navigation requests and a choice of a part reveal at the top. Empty results consume the request. Secondary action buttons use
normal weight/full opacity; opacity reduction is reserved for disabled actions
(the separate read-card dimming remains unchanged).

Attention controls retain their amber when hovered/pressed; the same 8% and 14%
supply feedback without replacing the persistent state color.
Disabled controls do not receive this pointer feedback.

Button selected/attention states change colors, not font weight or border
width. Stable typography prevents state-only changes from moving neighbors.
Persistent primary-action emphasis remains independent of interaction state.

The controls over a graph have signs of Fluent UI System Icons at 16px in the colour of
their text ([signs](MAIN_WINDOW_DESIGN.md#13-signs)). Fullscreen and its way back
describe expansion within the window; the operating-system title bar is unchanged.
Fit View and Fullscreen are 28px square, and the menus before them are as high. Their
signs ignore pointer events and are hidden from accessibility.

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
