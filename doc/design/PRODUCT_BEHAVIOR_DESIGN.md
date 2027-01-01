# Product behaviour design

How the current repository implementation behaves, and why. The
[document index](../README.md) explains how current implementation differs from
published release scope. The [handoff](../../CODEX_HANDOFF.md) owns the current item and
delivery status, the [roadmap](../../ROADMAP.md) what remains. This overview owns cross-cutting behavior; extracted Map, Center
and local-state sections link to their authoritative specialist documents.

- [Map design](CITATION_MAP_DESIGN.md)
- [Center design](CITATION_CENTER_DESIGN.md)
- [Local state design](LOCAL_STATE_DESIGN.md)

Import and PDF retrieval have their own document,
[CITATION_DISCOVERY_AND_IMPORT_DESIGN.md](CITATION_DISCOVERY_AND_IMPORT_DESIGN.md).
The state and its synchronization have
[the plan of the tracker store](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#design), which every
build now has.
Focus behaviour has [CITATION_WINDOW_FOCUS_DESIGN.md](CITATION_WINDOW_FOCUS_DESIGN.md).

## Runtime lifecycle and startup boundaries

Process-owned services follow one restartable lifecycle contract: they may be
started, stopped, and started again in the same plugin sandbox. Runtime stop is
joinable and waits for generation-owned work. Per-main-window
status UI attaches atomically after Zotero's native trees are ready, rolls back
partial attachment, and remains eligible for an explicit retry. Menu
registration likewise rolls back partial registration, and process-owned
dialogs are closed during shutdown.
Store startup registers cleanup before opening the database. Shutdown waits for the opening to finish, cancels a pending recovery choice and closes the store before releasing the plugin. See the [startup rules](ONE_STATE_DESIGN.md).

Cold startup explicitly bulk-loads monitored items' `itemData` and
`collections` data types before DOI-dependent observers and native collection-
tree reminders inspect those items. Merely resolving identified item objects
with `Items.getAsync()` is not a sufficient startup boundary in Zotero 10.
Local OpenAlex result-cache paths are joined through Zotero's `PathUtils`, so
Windows profiles never receive a mixed backslash/forward-slash cache path.
The process-wide Citation Status column is registered once after sequential
collection-tree and item-tree `waitForLoad()` boundaries. Collection-tree load
must finish initial selection before the item wait: Zotero 10 can resolve the
item view's first load while only a placeholder is mounted. Each wait checks
cancellation, closed windows and view identity before proceeding. Startup attaches every current main
window, as required by Zotero's plugin lifecycle, and `onMainWindowLoad`
attaches windows opened later. The implementation does not inspect Zotero's
private React `tree`, poll the DOM, or use a delay.

## Feature surface

The additive [relationship reader](../../src/modules/openAlexRelationships.ts)
provides singleton, bounded metadata/reference batch and one-page citing reads
for the Center's References and Map views. It reuses OpenAlex authentication,
retry and caller-owned cancellation without changing monitoring's complete-fetch
API. [Source facts](../../src/modules/relationshipData.ts) are immutable; reference
availability distinguishes not-requested, unavailable and an explicitly complete
ID list (including empty). Missing batch metadata is reported by ID, not removed
from a known neighborhood. Revisions are reader-local, not sync versions.
`RelationshipService` is created per plugin lifetime and cleaned up through the
existing runtime lifecycle. It owns a FIFO page/batch queue, completed-fact cache
and shared retained-session budget. Requests are independent, not coalesced across
caller-owned cancellation. An aborted active request holds its queue slot until
the underlying transport settles; shutdown joins that work. The Reference
List's selected paper starts a session; startup and unselected papers do not
start reads.
Queue and Reference/paper/collection session abort controllers use the existing
Zotero runtime constructor adapter. Reference render batching uses its owned
chrome window's microtask scheduler. Neither relies on browser globals being
present in the production bootstrap sandbox; a test-page global does not prove
that runtime boundary.

`ReferenceReadSession` retains one paper's facts, pending/missing metadata IDs and
filter/search/sort/reading anchor. Each Center window owns its reference sessions and calls
`suspend()` when switching away: returning to a retained partial result does not
restart loading. Initial loads hydrate automatically within the batch budget;
Continue handles pending IDs and omitted metadata.
The embedded References owner's hide/reset boundary suspends the selected
session even when the next view is Citations or a Map; suspension also marks it
inactive for capacity eviction. Confirmed import operations remain independent.
Refresh retains the old source
snapshot until a complete replacement ID list arrives, then hydrates independently.
Refreshing an unavailable reference field keeps the older usable result. Failed
refresh retries reload the source, not just the remaining old metadata.

Identity invalidation cancels the old generation, retains its labelled facts and
requires explicit source refresh. Late responses cannot replace the new operation
or clear its progress. State observers run after commits to avoid reentrant
operation ownership. Shared cache changes do not overwrite retained session facts.
Inactive sessions can release result payloads under pressure, preserving identity
and reading state with an eviction marker. Active results are not silently evicted.

Initial internal bounds are 64 waiting reads, 500 cached fact entries, 2,000,000
serialized UTF-16 units for cached facts and 4,000,000 across retained sessions;
one load gesture admits at most four metadata batches of 100 IDs. These are
conservative starting guards, not measured heap-byte or responsiveness guarantees.
Each view accounts for its retained facts even when another view shares them.
Transport responses and temporary parsing allocations are outside this retained
payload estimate. Native sizing and full window-lifecycle acceptance remain part
of the [implementation plan](../plans/RELATIONSHIP_IMPLEMENTATION_PLAN.md).

OpenAlex transport now shares per-key admission cooldown between browsing and
monitoring reads. HTTP 429 uses Retry-After or a 60-second fallback; a zero-credit
response with a known reset also defers work reads. A blocked read fails promptly
with the existing rate-limit error, without a second retry loop or health-observer
notification pretending another HTTP request occurred. Explicit quota/connection
probes remain available; a confirmed positive balance clears that key's cooldown
only if no newer cooldown observation arrived while that probe was in flight.
API-key fingerprints isolate cooldowns, and runtime cleanup clears them. Existing
complete-result monitoring transactions and unread writes remain unchanged.

The reference list is the **Reference List** of the Zotero Craft
window since the 2026-09-23 merge (the plan and its stages are recorded in
[the merge record](../archive/CENTER_MERGE_PLAN.md)). The
[paper entry points](../../src/modules/referenceCenter.ts) — the item context
menu's four Open in … entries and the four in the menu **Open in** of a result in the Reference List — open that one
window on the named view through `openCitationCenterReferences`: in the
originating window while open, otherwise the last active one (user, 2026-12-27).
A sidebar comparison opens another window. The
[pane](../../src/modules/referencePane.ts) renders one model entry into the view's
own scroller and
reports the read and filter state to the window's
toolbar; the window's controller owns the model, the imports service and the
local library index. The [Window setting](MAIN_WINDOW_DESIGN.md#11-narrow-windows)
sets the size of new Tracker windows on this computer.
Runtime cleanup owns windows before menus are exposed and closes them before the
relationship service. Late local-index/session callbacks cannot update closed views.

The [window-local model](../../src/modules/referenceCenterModel.ts) retains
lightweight handles for the papers whose references the window has opened.
The window keeps no history of the works that were opened (user decision
2026-12-26). Each selected target owns its membership filter; the
reference list is fixed newest-first by publication date with unresolved
placeholders last, and the 2026-09-22 user decision removed the navigator and
reference search boxes and the sort selector from this window. The window
retains per-target reading positions and render limits (100 rows per
Show More gesture, with no network continuation). Missing
metadata remains a placeholder. A read work without a usable DOI has a line neither
for the DOI nor for a place. The **Unresolved** filter counts it along with pending works and those
whose library membership cannot yet be checked. While a load or refresh is running, unresolved IDs stay
hidden and cards stream in as metadata resolves; ID placeholders render only
once loading stops, where the single Refresh action can act on them. Exact DOI matches span accessible libraries and reuse the
existing local navigation service for duplicate copies and all actual locations.
Local-change events refresh that overlay without fetching relationships. Index
failures expose a local-status retry; DOI changes retain the old labelled source
until explicit reload. Deleted or DOI-less local origins remain readable but do
not admit further remote reads. Remote Reference targets have explicit ID/DOI
identities and no invented local handles; confirmed IDs remain valid when a later
entry lacks previously enriched DOI metadata. Their local membership is a live
overlay, not a change of scientific identity or automatic enrollment.

Reference cards adapt the existing explicit destination/import service through
[ReferenceImports](../../src/modules/referenceImports.ts). Capability checks require
a usable DOI, a resolved index and an editable library without a known copy.
Confirmation rechecks permissions and duplicates; a copy already visible in that
destination yields navigation feedback instead of a collection-filing action.
The shared importer still owns its final duplicate/save/filing guards, including
concurrent saves after the UI check. A confirmed operation survives view closure;
only unconfirmed choices and view subscriptions are abandoned. One work-specific
outcome remains in the originating window after a card disappears under filtering,
including actual navigation after partial filing failure. Closing the window
discards presentation, not accepted saved items or created collections.

The menu **Open in** of a result in the Reference List is about its own subject: four entries open that work
on a named view of the same window (a remote work's citations as a read-only
list). A non-owning originating Center key is a routing hint: an eligible
live origin is preferred. If it closed, the last active window takes the request.
No route injects
reference facts, starts a check, changes unread state or enrolls a paper;
the former read-only `reveal` intent and its neighbor notices were removed
with the Map window (2026-09-23).

Core features include DOI/OpenAlex lookup, cursor pagination, newest-first
results, independent temporal/local-library citation classification,
direct-paper and recursive-collection monitoring, citation baselines and unread state, the sortable
Citation Status column, native collection-tree citation reminders,
destination-aware DOI
import with Zotero's own attachment saving disabled, OpenAlex direct-PDF
retrieval as the only PDF source,
cancellation, in-flight request/import deduplication, notifications, bounded
OpenAlex retry/recovery, and English/Simplified Chinese localization.

## Citation graph model

See [Citation Map design](CITATION_MAP_DESIGN.md#citation-graph-model).

### Collection maps (withdrawn)

See [Citation Map design](CITATION_MAP_DESIGN.md#collection-maps-withdrawn).

### Map views and reads

See [Citation Map design](CITATION_MAP_DESIGN.md#map-views-and-reads).

## Citation status and source coverage

Citation-source coverage is separate from request diagnostics. The shared
status vocabulary is: a green bell with the number of unread citations, a neutral
outline bell for current results, two blue turning arrows while checking,
a neutral bell with a z before the first check, hover-only the mark of OpenAlex with a question mark when source coverage
is unavailable, and a restrained orange exclamation in a circle only for a
real failed attempt. Patents are excluded by the current OpenAlex source;
missing/invalid DOIs and DOI records not currently found by OpenAlex are
unavailable rather than failed. DOI misses receive a 30-day automatic recheck
deadline; only the explicit **Recheck Citation Availability** action bypasses
that delay. Thesis/dissertation
and Chinese-journal items are not excluded categorically: a valid DOI is still
resolved through OpenAlex.

Stable coverage records are keyed by portable Zotero paper path, bound to the
normalized DOI and synchronized with the tracker store. Request errors, retry counts and OpenAlex health stay on the computer.

`getCitationAvailability()` is the sole product-level availability selector.
It derives immediate metadata boundaries, validates a DOI-bound coverage row,
and never consults request diagnostics. A normal citation check reuses a known
OpenAlex work ID; only DOI identity resolution may create a not-found coverage
record. Errors from the later citing-works request remain request failures.
Unchanged successful identity resolution is idempotent and does not publish a
new state change. A lookup for the present DOI records its result even when its
work differs from the saved list, except when coverage already confirms that
DOI for the saved list's work. In that case, a lookup after a citing-works 404
or a manual recheck that finds a different record reports a failure and keeps
the coverage and visible list. A lookup overtaken by a different DOI is
discarded. Both conditions use the item's DOI and the stored coverage when
the write is admitted. If coverage of the present DOI names a different work,
the check, the Center and the column report that reason. An automatic pass
skips the paper, an in-flight result is refused at write admission, and the
new-citation notice omits the paper. A recheck from the item menu looks up the
DOI once. Restoring the
earlier DOI and confirming the saved work brings back its list and reminders.
For a list of the new work, use Zotero's **Duplicate Item** command and monitor
the copy.

The native status-column hot path is indexed: citation state, coverage state,
and bounded local diagnostics are parsed only when their exact preference text
changes. `getCitationStatusForItem()` resolves through the cached item index;
do not reintroduce per-row full preference parsing or seed scans.
Native status tooltips stay native rather than installing a custom tree popup;
`formatCitationStatusTooltip()` adds sentence-level visual line breaks to the
HTML `title`, while `aria-label` retains the original continuous localized
message.

## Checks and their invalidation

Active citation checks are process-memory state and therefore cannot survive a
crash as a false permanent “checking” indicator. Completed success and
cancellation entries are removed; only bounded genuine failure diagnostics are
persisted locally. Complete check transactions are serialized by portable
Zotero paper identity across automatic and Citations Center entry points, while
checks for unrelated papers remain independent.

Automatic checks are silent when they complete without changes. Newly found
citing works are aggregated into a progress notification hosted by the Zotero main
window. Before it is shown, the finds are compared with the user's library and looked up again: it
names only what is still unread, so nothing that the user has saved or that is
[old](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#what-can-be-news), unless the user has set it to
unread. A change of the store or the library meanwhile leads to one more look, and a comparison that
is under way is waited for, however long it takes. When the user's own library cannot be read there
is no notification; the bell stays. A group that Zotero cannot load does not matter here. One line gives the counts of works and of affected papers; a work
that cites two of them counts once. A click closes it and
opens the first of its papers on its unread citations
([rules](CITATION_WINDOW_FOCUS_DESIGN.md#background-notifications-and-deliberate-navigation));
it marks nothing read, and without a click nothing opens. Only the check of all
watched papers gives this notification, by its timer or by **Check Now**. What a synchronization brings into the tracker store is
announced to the views as a change of the monitoring or of the citations: the
status column, the collection reminders and the Center follow it, without a
notification. The item context submenu reads the same
canonical unread state and a machine-local exact-result action index: a selected
paper with unread citations can open its Unread view directly, and its most
recent cached unread citing work exposes safe Official Page and OpenAlex links.
Opening either link does not mark the citation read, and opening a menu never
performs disk or network I/O. Local citation-state invalidations update only the
affected in-memory unread/action entries. Exact cached-result resolution is
serialized and limited to affected papers after result-cache or read-state
changes.

Successful fetched checks coalesce citation-state and exact-cache readiness
into one targeted `citation-results` invalidation. The final `check-status`
event repaints only affected Citation Status rows; `citation-results` updates
unread context actions, Citations Center consumers, and collection unread
aggregation without repainting those rows again. Citations Center suppresses
its own in-flight result invalidation and performs one final sidebar/detail
render. Local single/all read actions likewise rely on the shared targeted
`view-status` event instead of performing a second manual render.

## Discovery versus coverage verification

The paper context menu separates citation discovery from source-coverage
verification. A normal check opens or focuses the reusable Citations Center,
selects the exact paper, and starts its selected-paper refresh. An OpenAlex DOI
miss instead exposes **Recheck Citation Availability**, which performs only the
DOI-to-OpenAlex identity lookup in Zotero's main window. A successful lookup
records supported coverage and offers native **Check Now** and **Not Now**
buttons; only Check Now enters the center and requests citing works. A confirmed
miss remains unavailable, while transport/API failures remain failed attempts.

## Monitoring rules and collection reminders

Starting direct or collection monitoring queues an automatic citation check
only for newly effective paper targets. Papers added later to a monitored
collection, and covered papers that later gain or change a DOI, use the same
targeted path. The collection-monitoring observer filters unrelated Zotero
item, collection-member, and collection events before rebuilding recursive
membership, and it retries pending rules when group libraries load. A
permanently deleted explicitly monitored collection writes a canonical
tombstone; a collection merely moved to Zotero's trash stays pending so its
rule can resume if restored. Targets added within the short scheduling window
are coalesced, targets added during an active pass run in one subsequent
targeted pass, and this path does not advance the completed full-pass timestamp.
Preference changes and explicit manual checks retain their intentional full-pass
behavior. Monitoring UI invalidation is emitted with paper targets only after
the in-memory monitoring cache has been replaced; Zotero item refresh events
then repaint only the affected Citation Status rows.

Native collection-tree reminders maintain an effective-monitored-paper
contribution cache for
the library row, direct collections, and every valid ancestor. Targeted
monitoring, citation-result, and view-status changes subtract the previous
contribution and add only the affected paper's current contribution, then
decorate only affected visible rows. A full rebuild materializes citation state
once for all monitored papers. Collection hierarchy changes or
an incremental resolution failure use the safe full-rebuild path. Zotero item
`refresh` events used by the custom status column are ignored by the collection
observer to prevent a duplicate rebuild.

With the tracker store there is no such cache: at each redraw a row is counted from
the store's summaries, a collection over the papers that the library index puts in it, each once.
A change of single items (new, edited, filed, in the bin or deleted) is taken into the
library index at once, with the result that a scan of the libraries would give, so no
mark is withdrawn for it: the rows are drawn once with the new numbers. An open
Zotero Craft list changes only at the works whose local copies changed, and the Map
keeps its highlights. When the unread works of a paper that has just come into the Map
cannot be read, only that work is named as unavailable, in the footer and in its hover
text, and the total of unread works has no number. A scan, with faint icons in the collection tree
while it runs, is left for collections that are moved, renamed or deleted, for groups
that come or go, and for an item that cannot be read.
Changes of the marks themselves cause no redraw.

## Zotero Craft

See [Citation Center design](CITATION_CENTER_DESIGN.md#zotero-craft).

### Titles and their markup

See [Citation Center design](CITATION_CENTER_DESIGN.md#titles-and-their-markup).

## Machine-local result cache

See [Local state design](LOCAL_STATE_DESIGN.md#machine-local-result-cache).

### Source-owned MCP read interface

See [Local state design](LOCAL_STATE_DESIGN.md#source-owned-mcp-read-interface).

## Check modes and bulk monitoring

Citation checks have exactly one mode:

- manual mode exposes **Check Now**;
- automatic mode exposes a 6/12/24/72/168-hour frequency;
- overdue work is checked safely after startup without a separate user option;
- failed automatic checks use persistent machine-local bounded recovery.

Multiple selected papers or collections can be added to or removed from
monitoring in one store transaction. Automatic checking
uses the deduplicated union of direct papers and recursively covered collection
members.

## Synchronization in settings

[Supabase Connection](../PREFERENCES_UI_GUIDE.md) offers sign-in and a separate choice to link the computer. A saved session alone does not link the computer. The [setup guide](../guides/SUPABASE_SYNC_SETUP.md) describes linking and the two modes.

## Paper context menu

The paper context menu (user decision 2026-09-23) has four groups: opening
(**Open in Citation List**, **Open in Reference List** — the one Center on
the named view, a read-only list for a paper without recorded results — then **Open
in Citation Map** and **Open in Reference Map**, enabled by a valid DOI; all four need exactly one
selected paper, when the menu shows and when the command runs, and say Select one paper
with several);
unread (**View n Unread Citations** and the most recent unread citation's links,
only while unread citations exist); the immediate check/refresh and
source-aware monitoring actions; and the global **Open Zotero
Craft**. The collection menu offers the global entry and the monitoring
actions (its Map entry was withdrawn 2026-09-23). Menu visibility is derived only from
synchronous runtime caches.

and must not be mixed into this migration. Paper context-menu semantics are
now settled independently: an unmonitored paper offers Check and Monitor; every
effectively monitored paper offers Refresh; collection-only monitoring exposes
an explicit Monitor Independently command; direct monitoring exposes Stop; and
combined direct/collection monitoring exposes Stop Independently. Adding that
direct rule does not schedule another new-target check because the paper was
already effectively monitored. These commands do not add monitoring controls
to Citations Center.

## Item citation identity and migration

See [Local state design](LOCAL_STATE_DESIGN.md#item-citation-identity-and-migration).

## Local state storage runtime

See [Local state design](LOCAL_STATE_DESIGN.md#local-state-storage-runtime).

## Destination chooser

The destination chooser uses its own native XUL dialog with Zotero's custom-
element initialization, native library/collection menus, and command-driven
collection rebuilding. Confirmation validates the current editable library and
collection membership; invalid choices stay open. The originating import button
is disabled while choosing, and plugin shutdown cancels owned chooser windows.
Real-window tests cover popup opening, collection selection/rebuilding, invalid
submission, acceptance, and cancellation. Theme/scaling and multi-library manual
checks remain in `doc/validation/CITATION_CENTER_TEST_CHECKLIST.md`.

## Citation Status rendering

The head of the column is an eye without a word (the user, 2026-12-28), Zotero's `view.svg` in the color of the paper
clip beside it. Zotero needs a name too, **Monitor** (the user, 2026-12-28), which it shows only under the pointer and in its menu of
columns, and draws no arrow of the sort order beside a sign. These documents call it the Status column.
A citing work that was set aside stays in the list without a reminder. An old one says when it was published
and first found in place of Unread. A saved one is Read; when no item of any library has it or one of its versions any more,
its place says "Once in library, but deleted later" (the user's words, 2026-12-29). Mark as Unread brings either back.
Unread citations have a filled bell with their number raised beside it (the user, 2026-12-28).
The bell stands in the middle of the column like every other status icon, on one line with the
title. The number is native HTML text in the row's family, 0.8em, weight 600, no wrapping, left-to-right.
It starts at the edge of the bell and grows away from it. The bell moves aside where the number needs more than half of the column, and gets smaller where both have no room, so that no digit is cut. The bell keeps at least 10px. Only where the user puts the column first can the number be cut, in a narrow column with enlarged text, because Zotero's own signs take 44px there: a wider column shows it, and pointing at it the whole number. No Canvas measurements,
font caches or per-window font observers. Labels above 99 remain 99+; accessible names and
hover descriptions retain the full count. The status icons use a 1.15em square SVG viewport on a
20-unit grid with rounded strokes. Bells stand for a result: current is the same bell as an
outline, not filled. Checking is two arrows that turn clockwise. Before the first
check the outline bell sleeps, with a z where the number stands. It sleeps too for a paper whose stored citations belong to the work of a former DOI, and says so on
pointing. The window does not list such a paper, so its unread citations count nowhere: not in the column, the collection tree or the menu. Failed is a circle with an
exclamation, unavailable the mark of OpenAlex, its shape unaltered and in the color of the row's text, with a question mark where the number of a bell stands, hover-only as before (the user, 2026-12-28). Checking rotates its inner group about the canvas
center every 1.4 seconds using CSS; reduced motion makes it static. Only checking
state matches the animation selector, so replacement or state changes stop it.
A cell that the list draws again during a check goes on turning where the old one
was, because the start of the animation comes from the clock. Only a paper being checked
has it; Check All records each paper before it asks for the next, and only an automatic
check beside it, on another paper, can bring a second arrow. While the tracker store writes, the other papers and the collection
reminders keep their values without a mark, and only an unread state that cannot be
read at all has one, in both the circle with the slash; a paper being checked keeps its arrow
then too.
No JavaScript animation timers, DPR multipliers or per-row measurements are used. Column identity, widths and sorting remain
unchanged. Native font changes reflow existing numbers through CSS inheritance.
Selected rows inherit native row text at full opacity, including inactive
selection; status colors are not mixed into the foreground. Forced-colors mode
uses system text colors. The marks in the collection tree: [next section](#icons-in-the-collection-tree).
Isolated Zotero tests verify live font inheritance, centered text, no wrapping,
58px-column clearance for the sampled sizes and native selected foregrounds. Full theme/scaling
and system high-contrast visual acceptance remains manual.

## Icons in the collection tree

The mark of a row is the icon at its left, in the place of Zotero's own (the user, 2026-12-28). It answers two
questions at a glance: the **base** says what is monitored, the **sign** at its lower left what is happening there,
with the same signs and colors as the Status column. Discussed by Claude Opus,
Codex Sol and Codex Astra, 2026-12-28; all agree but on one order: Sol would put the bell before the arrows, so that a
long run does not hide it.

**Base.** A folder: the collection is monitored as a whole, by its own rule or by that of a collection above it, also
while it is empty; this follows from the rules and the parents, never from the papers present. A document: only papers
inside are monitored. My Library and the groups have no mark (the user, 2026-12-28): there is
only one My Library, a group is hardly ever monitored as a whole, and a building with a sign did not look good. Every other row, and every
collection that is neither covered by a rule nor has monitored papers, keeps the icon of Zotero untouched: a set of our own for the whole tree would
have to follow each change of Zotero and says nothing more.

**Sign.** One at a time, the first that holds:

| Order | Sign                         | When                                                                                    | Color, light / dark      |
| ----- | ---------------------------- | --------------------------------------------------------------------------------------- | ------------------------ |
| 1     | Slashed circle               | The unread state cannot be read, and the collection is known to be monitored as a whole | gray #6e6e6e / #a0a0a0   |
| 2     | Two turning arrows           | A monitored paper inside is being checked                                               | blue #3874d3 / #4c8bf5   |
| 3     | Filled bell                  | Unread citations                                                                        | green #208755 / #2ea66a  |
| 4     | Exclamation mark in a circle | The last check of a monitored paper inside failed: new citations may be missing         | orange #b16a17 / #d28a34 |
| 5     | Eye                          | None of these                                                                           | Zotero's own: #4072e5    |

- The arrows take the place of the bell only while a paper of that row is checked, and half a second longer. The bell goes before the exclamation
  mark: one paper that fails each day would otherwise hide the news of all others. The description on pointing names
  every fact that holds, with its count, and says when the monitoring comes from a collection above.
- Where it is not known whether a row is monitored at all (the start, a read that failed), the icon of Zotero stands
  at 40% with "Monitoring status unavailable". The monitored papers and their counts come from one read:
  when it fails, only the rules may still be known. While the store writes, a row keeps what the last read gave it.
- That a paper waits for its first check or is not at OpenAlex stays in the list: the first passes by itself, the other
  would mark its collections for ever. The kind of a failure and the number of citations stay there too.
- A failed check counts until the next one of that paper ends, or until 256 later failures of others push it out of
  what is kept. Only papers monitored now count, each once in a row.
- A row keeps its arrows for half a second after the check of a paper inside ended, each paper for itself, so that a
  run does not blink between two papers and another check elsewhere does not hold them. They turn once in 1.4 seconds,
  by the clock, also in a row that Zotero draws anew, and stand still under reduced motion.
- In the selected row of the focused pane and in forced colors the icon follows the text, as Zotero's own do there: the
  shapes alone tell the signs apart, and only the faint icon differs by its strength, also in forced colors. The colors are the ones of the Status column, one place for both; on white they
  are darker than on dark, for the raised number and thin lines.

**Drawing.** 16 px like Zotero's icons, lines of 1 px. A sign has a square of 10 px at the lower left (0, 5.5) and a
gap of about 1 px round it, a circle of radius 5.8 at (5, 10.5) in both bases; the eye keeps the place and gap
of Zotero's `preview-show.svg`, which is the document with the eye.

**Loading and leaving.** Per window a style sheet of ours and attributes on the icon elements Zotero has made; no
function, file or cache of Zotero is changed.

- The marks come after the trees of a window have loaded, in every open and later window, and again whenever Zotero
  draws rows or puts a new tree in the place of the old.
- Only the icon of a collection is marked. A row that cannot be read keeps Zotero's
  icon and does not hold up the others. If the inputs cannot be read, every collection says so. The Status column and these
  icons do not depend on each other.
- Leaving (disabling, removing, updating the plugin, closing a window, or a start that failed half-way) takes away the
  style sheet, the observer and the timer and puts back what the elements had before, at once and without a redraw, also
  during a check. One window that fails does not keep the others.

## Zotero Craft layout

See [Citation Center design](CITATION_CENTER_DESIGN.md#zotero-craft-layout).

### Native typography

See [Citation Center design](CITATION_CENTER_DESIGN.md#native-typography).

### Pane geometry

See [Citation Center design](CITATION_CENTER_DESIGN.md#pane-geometry).

## Help for a file of Zotero's own language

Four labels of the buttons of a browser window are defined in Zotero's
`browser/browser.ftl`, which `zoteroPane.xhtml` loads neither in Zotero 10 nor
in 11.0 (measured on Windows). Registering the languages of a plugin has the
window translated again, and the missing labels end in an uncaught error
without a text.

`addon/bootstrap.js` adds the link to that file with
`MozXULElement.insertFTLIfNeeded`, while it is loaded (before the languages of
the plugin are registered) and for each new main window. It does so on Windows
only, only in a main window that has these buttons, and only where the link is
missing. The link stays until the window closes, also when the plugin is
switched off: taking it out would bring the error back.

## Display terminology

The formal displayed product name is **Zotero Craft** in both locales.
English view names are **Citation List**, **Citation Map**, **Reference List**
and **Reference Map**; standalone result sets retain plural Citations/References.
Chinese uses 引用 consistently for citations and 参考文献 for references, including
参考文献关系图. Unread actions, filters and Map legends say Unread/未读;
New/新增 is reserved for newly discovered results in check summaries and notifications.
The item-menu unread count uses English singular/plural selection. Localization
keys and credential/storage identifiers are unchanged by wording corrections.
