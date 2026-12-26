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
build now has. Where this document speaks of generations, canonical v2, snapshots or
**Sync Data**, it describes versions up to 0.21.0
([CROSS_DEVICE_SYNC_DESIGN.md](CROSS_DEVICE_SYNC_DESIGN.md)).
Focus behaviour has [CITATION_WINDOW_FOCUS_DESIGN.md](CITATION_WINDOW_FOCUS_DESIGN.md).

## Runtime lifecycle and startup boundaries

Process-owned services follow one restartable lifecycle contract: they may be
started, stopped, and started again in the same plugin sandbox. Runtime stop is
joinable and waits for generation-owned work; hosted transactions use the same
process guard for manual and automatic entry points and stop before any later
local apply or hosted write once their runtime is invalidated. Per-main-window
status UI attaches atomically after Zotero's native trees are ready, rolls back
partial attachment, and remains eligible for an explicit retry. Menu
registration likewise rolls back partial registration, and process-owned
dialogs are closed during shutdown.

Local-state startup registers its cleanup before awaiting acquisition. Shutdown
joins that acquisition (including failure) and then closes the service before
releasing the plugin. A generation checkpoint prevents subsequent service startup
after cancellation; retry/recovery prompts and further attempts are suppressed
once the runtime is inactive. Cleanup joins the acquisition promise, not the
outer startup failure handler that itself awaits runtime shutdown, avoiding a
circular wait. The isolated hooks regression is
`node scripts/test-startup-shutdown.mjs`; native host scheduling remains a separate
acceptance boundary.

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

The reference list is the **Reference List** of the Citation Tracker
window since the 2026-09-23 merge (the plan and its stages are recorded in
[the merge record](../archive/CENTER_MERGE_PLAN.md)). The
[paper entry points](../../src/modules/referenceCenter.ts) — the item context
menu's four Open in … entries and a References card's four More… entries — open that one
window on the named view through `openCitationCenterReferences`: in the
originating Center window while it is open, else through the Center's
registry (a local paper's own window, the overview window for a remote work,
a new window when asked). The
[pane](../../src/modules/referencePane.ts) renders one model entry into the view's
own scroller — the window's paper block, then the reference cards — and
reports the read, filter and location state to the window's fixed button
row; the window's controller owns the model, the imports service and the
local library index. Since the
2026-09-22 request for one consistent default size, both feature windows open
centered at one shared computed geometry (screen-ratio defaults with a
small-screen floor) carried in their opening window features; window-size and
position memory were removed the same day, so nothing is persisted, and the
user chose identically stacked windows rather than a cascade.
Runtime cleanup owns windows before menus are exposed and closes them before the
relationship service. Late local-index/session callbacks cannot update closed views.

The [window-local model](../../src/modules/referenceCenterModel.ts) retains
lightweight handles for the papers whose references the window has opened.
The Center's left list is the one merged viewing history in
[recentPapers.ts](../../src/modules/recentPapers.ts) (the `centerRecentPapers`
preference: every paper selected in any Center window, local or remote, newest
first, bounded by `recentPapersLimit` and `recentPapersDays`; the two
pre-merge history preferences are read once and merged into it on first use);
every selection records itself. Each selected target owns its membership filter; the
reference list is fixed newest-first by publication date with unresolved
placeholders last, and the 2026-09-22 user decision removed the navigator and
reference search boxes and the sort selector from this window. The window
retains per-target reading positions and render limits (100 rows per
Show More gesture, with no network continuation). Missing
metadata remains a placeholder; an unavailable index or missing/invalid DOI yields
Unresolved membership. While a load or refresh is running, unresolved IDs stay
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

A References card's More menu carries its own subject: its four entries open that work
on a named view of the same window (a remote work's citations as a read-only
list). A non-owning originating Center key is a routing hint: an eligible
live origin is preferred without interrupting unrelated reads/checks, and
the fallback is the standard paper-entry registry. No route injects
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
status vocabulary is: native green numbers for unread citations, neutral
standalone check for current results, blue rotating open arrow while checking,
neutral dash before the first check, hover-only circle slash when source coverage
is unavailable, and restrained orange standalone exclamation only for a
real failed attempt. Patents are excluded by the current OpenAlex source;
missing/invalid DOIs and DOI records not currently found by OpenAlex are
unavailable rather than failed. DOI misses receive a 30-day automatic recheck
deadline; only the explicit **Recheck Citation Availability** action bypasses
that delay. Thesis/dissertation
and Chinese-journal items are not excluded categorically: a valid DOI is still
resolved through OpenAlex.

Stable coverage records are keyed by portable Zotero paper path, bound to the
normalized DOI, and merged in canonical v2 with their own Lamport stamps.
Request errors, retry counters, and OpenAlex health remain machine-local. This
means shared snapshots now include normalized DOI coverage identifiers; they
still exclude titles, collection names, API credentials, local paths, and
request diagnostics.

`getCitationAvailability()` is the sole product-level availability selector.
It derives immediate metadata boundaries, validates a DOI-bound coverage row,
and never consults request diagnostics. A normal citation check reuses a known
OpenAlex work ID; only DOI identity resolution may create a not-found coverage
record. Errors from the later citing-works request remain request failures.
Unchanged successful identity resolution is idempotent and does not publish a
new local or hosted state mutation.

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
citations are aggregated into a progress notification hosted by the Zotero main
window. One line gives the citation and affected-paper counts. A click closes it and
opens the first of its papers on its unread citations
([rules](CITATION_WINDOW_FOCUS_DESIGN.md#background-notifications-and-deliberate-navigation));
it marks nothing read, and without a click nothing opens. Only the automatic check
gives this notification. What a synchronization brings into the tracker store is
announced to the views as a change of the monitoring or of the citations: the
status column, the collection reminders and the Center follow it, without a
notification. (The diff of unread IDs after a `hosted-state` change belongs to the
state without the store.) The item context submenu reads the same
canonical unread state and a machine-local exact-result action index: a selected
paper with unread citations can open its Unread view directly, and its most
recent cached unread citing work exposes safe Official Page and OpenAlex links.
Opening either link does not mark the citation read, and opening a menu never
performs disk or network I/O. Local citation-state invalidations update only the
affected in-memory unread/action entries. Exact cached-result resolution is
serialized and limited to affected papers after result-cache or read-state
changes; a hosted-state apply performs one bounded full rebuild because that
event does not carry paper-level targets.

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
once for all monitored papers. Hosted state, collection hierarchy changes, or
an incremental resolution failure use the safe full-rebuild path. Zotero item
`refresh` events used by the custom status column are ignored by the collection
observer to prevent a duplicate rebuild.

With the tracker store there is no such cache: at each redraw a row is counted from
the store's summaries, a collection over the papers that the library index puts in it,
a library over the set of monitored papers, each once and also those in no collection.
The row of a library does not wait for the library index, so a group whose data does
not load takes no number from My Library.
A change of single items (new, edited, filed, in the bin or deleted) is taken into the
library index at once, with the result that a scan of the libraries would give, so no
mark is withdrawn for it: the rows are drawn once with the new numbers. An open
Citation Tracker list changes only at the works whose local copies changed, and the Map
keeps its highlights. When the unread works of a paper that has just come into the Map
cannot be read, only that work is named as unavailable, in the footer and in its hover
text, and the total of unread works has no number. A scan, with the circle with the slash in the collection tree
while it runs, is left for collections that are moved, renamed or deleted, for groups
that come or go, and for an item that cannot be read.
Changes of the marks themselves cause no redraw.

## Citation Tracker

See [Citation Center design](CITATION_CENTER_DESIGN.md#citation-tracker).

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
monitoring through one verified local/canonical transaction. Automatic checking
uses the deduplicated union of direct papers and recursively covered collection
members.

## Sync Data in settings

Current Sync Data is one feature divided into Local Data and Cloud Data. Local
Data always shows citation records, the estimated next device snapshot size
and its capacity status. Cloud Data always shows the hosted
payload estimate, active/retired snapshot counts, and cleanup availability;
signed-out, loading, empty, and unavailable states remain explicit rather than
hiding the rows. Background automatic and Realtime syncs skip optional storage
diagnostics. Optional summary or maintenance RPCs never determine core
readiness. Developer snapshot controls remain implemented but hidden from the
ordinary settings pane.

The hosted account action is stateful: it is an enabled **Sign In** command
while signed out and a disabled **Signed In** indicator after authentication.
It stays disabled while a protected session is being restored.

## Settings controllers and the local overview

The strict-v2 growth policy retains complete citation baselines and forbids
automatic age/count pruning. The local overview is deferred and cached by
canonical-state SHA-256; explicit large-fixture budgets guard detailed
measurement regressions. The settings and Supabase client controllers are now
split by responsibility while preserving their existing public behavior.

## Paper context menu

The paper context menu (user decision 2026-09-23) has four groups: opening
(**Open in Citation List**, **Open in Reference List** — the one Center on
the named view, every selected paper joining the Recent list and the first
opening, a read-only list for a paper without recorded results — then **Open
in Citation Map** and **Open in Reference Map**, enabled by a valid DOI);
unread (**View n Unread Citations** and the most recent unread citation's links,
only while unread citations exist); the immediate check/refresh and
source-aware monitoring actions; and the global **Open Citation
Tracker**. The collection menu offers the global entry and the monitoring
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

Unread counts render as native HTML text, inheriting the item row's family and
size with weight 600, no wrapping and left-to-right numeric direction. The column
centers the text without a fixed icon viewport, Canvas measurements, font caches
or per-window font observers. Labels above 99 remain 99+; accessible names and
hover descriptions retain the full count. Other status icons use a 1em square SVG viewport on a
20-unit grid with 2-unit rounded strokes. Recentered artwork enlarges the check
relative to the former small inner path. Current is a standalone check, checking
an open clockwise rotating arrow, failed an exclamation, and not-checked a dash.
Unavailable is a circle with a rising slash, the user-selected exception to ring
removal; it remains hover-only. Checking rotates its inner group about the canvas
center every 1.4 seconds using CSS; reduced motion makes it static. Only checking
state matches the animation selector, so replacement or state changes stop it.
A cell that the list draws again during a check goes on turning where the old one
was, because the start of the animation comes from the clock. Only a paper being checked
has it; Check All records each paper before it asks for the next, and only an automatic
check beside it, on another paper, can bring a second arrow. While the tracker store writes, the other papers and the collection
reminders keep their values without a mark, and only an unread state that cannot be
read at all has one, the circle with the slash; a paper being checked keeps its arrow
then too.
No JavaScript animation timers, DPR multipliers or per-row measurements are used. Column identity, widths and sorting remain
unchanged. Native font changes reflow existing numbers through CSS inheritance.
Selected rows inherit native row text at full opacity, including inactive
selection; status colors are not mixed into the foreground. Forced-colors mode
uses system text colors. Collection-tree reminders use a solid 6px inner mark
for both unread and no-unread states, retaining
the separate outer ring for directly monitored collections. Ordinary unread
marks remain green; selected and forced-color marks follow row text and retain
the same solid shape. Selected and forced-color dots intentionally do not
distinguish unread/current visually; localized hover and accessible names retain
the state. A 3px border fills the 6px mark, avoiding reliance on background fills.
Reminders reserve the same label space and expose native hover descriptions.
Isolated Zotero tests verify live font inheritance, centered text, no wrapping,
58px-column clearance for the sampled sizes and native selected foregrounds. Full theme/scaling
and system high-contrast visual acceptance remains manual.

## Citation Tracker layout

See [Citation Center design](CITATION_CENTER_DESIGN.md#citation-tracker-layout).

### Native typography

See [Citation Center design](CITATION_CENTER_DESIGN.md#native-typography).

### Pane geometry

See [Citation Center design](CITATION_CENTER_DESIGN.md#pane-geometry).

## Zotero 10 native locale workaround

Four native browser-window button translations are defined in Zotero's
`browser/browser.ftl`, which `zoteroPane.xhtml` does not load. Their absence
surfaced as an uncaught undefined rejection during locale registration.

The Windows Zotero 10 compatibility workaround now
adds the native browser/browser.ftl document link through
MozXULElement.insertFTLIfNeeded during bootstrap scope loading (before automatic
plugin locale registration) and onMainWindowLoad. It only targets the main
window with the affected native controls and no existing resource link. The
native dependency stays until document closure, including plugin disable, to
avoid recreating missing translations when plugin locales are unregistered.

The investigation that found this is in
`artifacts/undefined-startup/DOM_ROOT_CAUSE.md`.

## Display terminology

The formal displayed product name is **Zotero Citation Tracker** in both locales.
English view names are **Citation List**, **Citation Map**, **Reference List**
and **Reference Map**; standalone result sets retain plural Citations/References.
Chinese uses 引用 consistently for citations and 参考文献 for references, including
参考文献关系图. Unread actions, filters and Map legends say Unread/未读;
New/新增 is reserved for newly discovered results in check summaries and notifications.
The item-menu unread count uses English singular/plural selection. Localization
keys and credential/storage identifiers are unchanged by wording corrections.
