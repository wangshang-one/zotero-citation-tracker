# Handoff archive

> **Record, not instruction.** Nothing here describes current behaviour.
> Where it disagrees with the source, the source is right. For what is true
> now, read [../CODEX_HANDOFF.md](../../CODEX_HANDOFF.md).
> **Withdrawal, 2026-11-10:** the `RuntimeSession` migration proposed below is
> withdrawn, not deferred. Source review did not establish a need for the broad
> refactor; the demonstrated startup/shutdown gap received a scoped fix. Its old
> roadmap section and staged instructions no longer apply. Follow the current
> [lifecycle design](../design/PRODUCT_BEHAVIOR_DESIGN.md#runtime-lifecycle-and-startup-boundaries).

Session records and the running validation narrative, removed from
[../CODEX_HANDOFF.md](../../CODEX_HANDOFF.md) on 2026-09-18 and kept in the order
they were written, newest first.

Read this as history. Nothing here describes current behaviour and nothing here
is an instruction. Where it disagrees with the source, the source is right and
this is a record of a moment. The current state, the rules that bind the next
change, and the next actions live in the handoff.

It is kept because it holds the evidence under decisions that still stand, and
it is kept out of the handoff because that file is mandatory reading and had
grown to 1932 lines, which is another way of saying it was not being read.

## Handoff snapshot before consolidation (2026-10-26)

This is the superseded handoff at commit `7e6b35b`, retained for decision
context. Its chronological local/pushed/published statements describe different
revisions and are not current status. The current checkpoint and outstanding
acceptance are in [the handoff](../../CODEX_HANDOFF.md); dated test and release
evidence remains in [the changelog](../../CHANGELOG.md). Internal fragment links
below retain the old handoff's spelling as historical references.

### Project identity and entry points

Citation Tracker is a TypeScript plugin for Zotero 7, currently built against a
`strict_max_version` of `10.0.*`. It monitors
selected papers and uses OpenAlex to discover citing works.
Product name: **Citation Tracker**. Permanent add-on ID:
**`zotero-citation-tracker@wangshang-one`**; do not change it after public release.
Read [AGENTS.md](../../AGENTS.md) for safety, native UI, context-menu, validation and
local XPI delivery rules. Settings work additionally follows the
[preferences UI guide](../PREFERENCES_UI_GUIDE.md).

### Handover checkpoint — 2026-09-23

The user handed this work to Claude. Continue through [CLAUDE.md](../../CLAUDE.md)
and the shared rules, not a new model-specific plan. References Center, paper and
collection Citations & References Maps, Center handoffs and the Map redesign were
pushed to `origin/main` through `10ab10b` (hosted CI passed) and, at the user's
request, published as release `0.19.0` (the user chose 0.19.0 over 0.18.3
because the release adds new behaviour). Release evidence and untested scope
are in [0.19.0](../../CHANGELOG.md#0190---2026-09-23); the stage details are in the
archive named below and remain applicable. New work goes under `Unreleased`; do not touch the published
version or its tag.

**Where this stands and what comes next.** The 2026-09-24 and 2026-09-25
work is pushed: 32 commits, `b3b65d7..4a3ad2f` on `origin/main`, hosted CI
passing on that push (run 36095616846). No version is prepared — the work
sits under `Unreleased` and `0.19.0` remains the published version — and
`npm run check:records -- --base b3b65d7` passes over the whole range.

One change is newer than that push and is not committed yet: the Map's
unread alert. The user reviewed the window on 2026-09-25 and could not see
the red ring system at all, so it is gone and a new, unread citation is now
a breathing body inside a gold corona. The design and the reasons are in
the [product design](../design/CITATION_MAP_DESIGN.md#map-views-and-reads);
what the user decided along the way, in order: the corona replaces the ring
rather than joining it; gold after coral read as too dim and a whiter gold
and a wider band read as unbalanced; the hard rim that first separated the
atmosphere from the corona is a gradient shoulder now, because it drew a
black ring louder than either light. The user confirmed on the desktop that
the breath runs and that an arrowhead ending at the body inside the corona
is correct, the glow being an annotation and the body the node.

That desktop review came back clean on 2026-09-25: the user reviewed the
window as it stands since 0.19.0 — the Map's sphere model and citation
colour scale, the straight-then-bowed edges, the popup card on a
right-click, the window's own name, one menu order for the four views,
titles rendered with their markup, the corrected colour bar, one
detail-panel width, and the new alert — and reported no problems. The
review is therefore no longer the pending action, and the condition the
user attached to decomposing `openCitationCenterDialog` is met.

Steps 0 through 5 of the
[decomposition plan](../plans/CENTER_DECOMPOSITION_PLAN.md) are done and not yet
pushed. The remaining detail/loading/navigation code is still in the window.
The window's geometry, its library index, its References view, its Map views,
its left pane and its request queue are six modules with their own hosts
and their own `dispose()`, each named in one teardown list. Seventeen
`let name = () => {}` placeholders became one optional bridge at the window
boundary; the September 27 cleanup follow-up leaves five inside it, for
steps 6 and 7. Every original step is one commit, `npm test` 781/781 and
`npm run test:relationships` 45/45 after each.

**The next action is the user's**: a desktop pass over what steps 1 and 4
moved, which the plan marks as needing one — the divider's drag, its
double-click reset, its arrow keys, the sidebar collapse, Map fullscreen in
and out, the window maximized and restored, the three sidebar filters, and a
row's right-click menu. The original extraction aimed to preserve behaviour;
the authorized September 27 interaction changes below have their own desktop
acceptance, alongside those remaining checks.

The desktop pass found a layout defect on 2026-09-27: the divider moves
right but cannot move left, and double-click cannot restore the default.
The filter group grows into spare header space (`flex: 1`), so its
`scrollWidth`, used as the header's minimum, follows the current pane width.
The local fix keeps that group at its content width. The resize regression
now checks shrinking after widening and the actual width after reset;
validation and delivery belong to [Unreleased](../../CHANGELOG.md#unreleased).
The user then reported overall window lag. The local responsiveness fix
updates a dragged node and its incident edges in place, reuses an unchanged
graph for selection and popup gestures, formats repeated evidence times
once per redraw, avoids sidebar rebuilds for check-status events, and reads
divider geometry before writing it. The layout observer now disconnects,
and a suspended renderer releases its old edge DOM references. Scoped
validation and native synthetic timings belong to the same Unreleased
section; they establish no real-profile frame-rate claim.
The continuation also reuses unchanged sidebar rows and rendered titles,
keeps their actions on current paper objects, and leaves unchanged citation
cards in place. Detail rendering constructs normalized new/unread lookups
and list entries once per render instead of scanning the stored ID arrays
per work and constructing an unused second list. This continues the same
responsiveness task; it introduces no new view or stored format.
The divider now separates the header-fitting adaptive default from manual
splits (2026-09-27 user clarification): the header sets the default opening
and reset width only; a chosen ratio has no fixed expanded minimum and is
not inflated on subsequent header renders or relayout. Dragging previews
folding at 60px, cancels the preview at 84px, and commits on release; the
36px strip retains its divider for dragging right to expand. Preview now uses
the strip and expand toggle with one highlighted divider line; the duplicate
sidebar-edge highlight is removed following the user's desktop feedback.
Retained pointer focus no longer latches the line's highlight; keyboard focus
uses a separate focus-visible outline. The user reports the divider is better.
Folding keeps
the pre-drag expanded ratio and is window-local. Escape restores the pre-drag
layout. Move bursts update once per animation frame with the grab offset
retained and one preference save on release. Gesture cleanup
handles lost capture, missing buttons, cancellation, capture failure and
disposal. Native synthetic regression validation and delivery belong to
[Unreleased](../../CHANGELOG.md#unreleased). Next install the updated local export,
restart Zotero and review the single-line preview, narrow widths, fold-preview thresholds, dragging
the strip open, reset, interrupted dragging and responsiveness, then finish the other desktop checks
above. The user authorized fixes for [the September 27 review](CENTER_DECOMPOSITION_REVIEW_20260927.md).
Independent `CenterCleanup` registration now handles partial initialization in
the established release order; all six owners have disposal, and disposed owners
reject late work. Map identity changes/removal release both directions' old
sessions; empty lists fit their default header. The Map Escape listener is
removed and live-document disposal exits fullscreen; References source matching
hides its registry, and step 5's progress
record now names the actual completed module. Final validation belongs to
[Unreleased](../../CHANGELOG.md#unreleased). Next review the updated local export on
desktop, including DOI edit/refresh and empty default headers; steps 6 and 7
remain deferred. These fixes are uncommitted and unpublished.
The user also authorized the review continuation's A6–A8 fixes. Map return now
resumes only reads interrupted while loading by navigation; already stopped
reads retain explicit Continue. Map teardown isolates fullscreen/layout,
listener, session and renderer release failures. Nested Map/References callbacks
honour owner disposal, and References hides and resets its region. Regression
and delivery evidence belong to Unreleased. Next review the updated local
export on desktop, including interrupted Map return and the earlier outstanding
acceptance. No further extraction, commit or publication is authorized here.
The user authorized the third snapshot's A9–A11 fixes. References now suspends
its selected session on hiding/reset and marks it inactive for capacity eviction;
returning requires Continue while confirmed imports remain independent. Map
progress has Pause for the active base or expansion with stale/hidden/disposed
action guards. MapPane final disposal releases its own ResizeObserver, local
Escape handler and retained renderers; queued callbacks reject disposal before
geometry reads. Validation and delivery belong to Unreleased. Next install the
updated local export and review these interactions alongside earlier outstanding
desktop checks. These fixes are uncommitted and unpublished; steps 6 and 7 remain
deferred.

The user authorized the fourth snapshot's A12–A13 fixes. References reset now
clears visible selection before suspending its read, retaining accepted data
and the session for explicit reopening and Continue. Sidebar native popup
commands guard owner disposal and host closure at execution. Regression and
delivery evidence belong to Unreleased. Next install the updated local export
and review these interactions alongside the outstanding desktop acceptance
above. These fixes remain uncommitted and unpublished.

The user authorized the fifth snapshot's A14–A15 fixes and the multi-window
failure investigation. Each retained Map now reconciles its own last valid
surface size through one show/observer path; hidden zeros and repeated sizes
cannot drift zoom. Card redraws restore the same session/node/action/direction
focus only in the foreground, with a card fallback for disabled/removed actions.
Card caching remains deferred. Window diagnostics identified Zotero's native
progress window in the unfiltered observer count; the regression now counts the
owned Center document and retains identities after closure, with a controlled
real progress window proving isolation while independent-window/reopen checks
remain. Validation and delivery belong to Unreleased. Next review these fixes on
desktop alongside earlier acceptance. The work remains uncommitted/unpublished.

The user reviewed the wider insets and requested a more compact layout:
both sides now share a 14px base inset with symmetric native thin scrollbar
gutters for header/content
alignment through overflow. Default header fitting includes those gutters;
folded and fullscreen layouts retain compact spacing. Sidebar and result
cards now share an 8px gap. Validation belongs to Unreleased; desktop visual
review is the next action. This remains local.

The subsequent source review found unequal trailing list clearance (A16) and
sidebar rich-title labels without plain-text normalization/title tooltips (A17).
The user accepted footer coverage as intentional (A18): reminders take priority
while visible; footer display must not move cards or adjust scrolling space.
Details are in the sixth snapshot of the
[review record](CENTER_DECOMPOSITION_REVIEW_20260927.md#sixth-snapshot-compact-spacing-and-sidebar-details).
The user authorized A16-A17: list bottom padding is now 14px without a final
card margin, and sidebar titles have plain-text tooltips/accessible labels
while retaining rich visual formatting. Validation belongs to Unreleased.
A18 is withdrawn from planned fixes. The user authorized a trial glass footer:
16px blur, 150% saturation, 75% theme-background tint; opaque fallback when
unsupported or reduced transparency is requested. No geometry or notification
timing changes. Validation belongs to Unreleased; next desktop-review light/dark
readability and scrolling/Map smoothness. This remains local and unpublished.

The user provisionally accepted the glass effect, then reported grey fill on
all sidebar cards. A19 in the
[review record](CENTER_DECOMPOSITION_REVIEW_20260927.md#seventh-snapshot-native-sidebar-button-backgrounds)
identifies native Windows button background-image layers that the paper-row
background-color rules leave intact. The user authorized matching result cards:
paper rows now clear native background images and use transparent idle fill,
the same thin border and 8px corners. Selection/hover/focus and actions remain.
Validation belongs to Unreleased; next desktop-review the new card appearance.

The user authorized implementing the consolidated Map repairs. T1-T6 and E1-E3
are now implemented locally: native-window CSS materials drive canvas/defs,
state contours sit above shading, state opacity is separated from body dimming,
node names include monitored/unread text, disputed edges have localized tooltip
wording and shared badge fills are darker. Native manual-theme switching uses
inherited CSS/media rules, with no added listener or render path. Existing
filter/selection, scope-based motion cutoff, count mapping and geometry remain.
The [product design](../design/CITATION_MAP_DESIGN.md#map-views-and-reads) describes
runtime; [the repair plan](../plans/MAP_THEME_PLAN.md) retains rationale/acceptance.
Final validation belongs to Unreleased; full and focused native regressions,
lint, production build and local export pass. The trial is exported under
`.scaffold/build/` for user installation/review. Desktop visual/forced-colour/
OS-switch/screen-reader, composed dimmed-text and other-platform review remain
open. The user accepted the dark appearance and requested light-only monitoring
halo/unread colour tuning. The local revision softens air to blue-grey, reduces
its strength and changes unread amber to gold-orange with a pale warm shoulder;
dark values, mark geometry and animation remain unchanged. Next review the
revised light combined states and dense graphs. A subsequent authorized trial
addresses edges showing through faded spheres: light deep/unrelated bodies
stay opaque under a canvas-coloured wash and unrelated edges use lower opacity.
Dark dimming and unread/monitoring marks are retained. Next review ordinary and
selected light appearance in the new trial. The user rejected its selected
layering: incident edges must be above foreground selected/neighbour bodies;
unrelated nodes/edges must be behind and blurred. Review found fixed edge-before-
node order, class-only selection updates, an unrelated-root exemption and depth
dimming of related nodes. The active Map plan records these findings and the
source-end geometry/pointer/focus continuity risks, duplicated selection policy,
short-edge/zoom guards, bounded blur and missing crossing-edge test coverage.
The user authorized the repair: the local renderer now applies one selection
policy, moves existing elements into background/foreground paint order, trims
both edge ends and retains separate evidence-hover paths below bodies. Gentle
background blur leaves foreground/deep-neighbour cues clear. Native focus,
graph-order Tab traversal and shared breathing phase are handled across moves.
Final scoped evidence belongs to Unreleased: native full 820/820 on repeat,
focused 85/85. Theme-timeout investigation added per-phase timing/visibility
diagnostics and four-window repeats. Windows occlusion A/B confirms hidden
windows delay CSS-material updates about one second; the visible isolated
comparison updates in 0-41ms. The original 4-second spike remains unreproduced
and its generic old log cannot identify the phase. Evidence belongs to
Unreleased; no runtime change or user preference change was made. A launcher
failure left the isolated test profile locked; only verified test processes
and descendants were terminated to continue. Diagnostic full 823/823 precedes
the occlusion-control test addition; final focused scope passes 88/88. The
unchanged product runtime was re-exported as
`.scaffold/build/citation-tracker_09280003.xpi` after diagnostic tests cleared
the previous export. Next
desktop-review the new selected-state layering and blur; acceptance is still
open. A 2026-09-28 follow-up review in the Map plan found a measurable
selection-cost regression in the large native fixture (old 1.53-2.64ms,
layered 27.76-55.76ms), a document-wide Tab/focus-redirect risk, and
unverified physical crossing-hit, dense blur and pan/zoom behavior. Prioritize
scoped layer updates before further visual polish. The user authorized that
optimization: the local renderer now keeps fixed hit/background/foreground
layers, moves only changed relations, blurs the background edge layer once,
and skips unchanged blur-size writes on pan. The first full native run passed
823/823; its 200-node/2000-edge selection samples fell to 1.25-3.18ms from
the preceding 27.76-55.76ms. A proposed Tab-origin guard and scripted entry
test failed in the unfocused SVG fixture because it did not dispatch the
expected focus event; both were withdrawn, leaving previously tested keyboard
handling intact. Physical Tab entry/restoration, crossing gestures, dense
paint frame rate, pan/zoom and selected-state light/dark review remain open.
No commit, publication or version change.

The user reports no immediately noticeable problem with that trial and has
shifted the current work to a multi-hop Citations/References Map redesign. The
[roadmap](../../ROADMAP.md#multi-hop-map-redesign-implementation-underway)
summarizes the agreed direction; the
[graph/loading plan](../plans/CITATION_MAP_PLAN.md#multi-hop-year-map-redesign)
and [UI/layout plan](../plans/CITATION_MAP_UI_PLAN.md#multi-hop-controls-and-layout)
now give implementation stages and acceptance. One set of publication-year
rings remains centred on First Core. Level N requests every same-direction
frontier through N hops, while a Second/Third Core is a continuous local
A -> B -> C promotion path; a promotion at Level 1 requests only its own
branch, and repeated reads are reused. The plan also addresses shared works,
source-level completeness, year-filter context, retained-session behavior,
ring reflow and current capacity guards. The first local implementation round
now adds Year and Level dropdowns, sequential same-direction frontier reads,
Second/Third Core promotion, ring-radius reflow, source progress and a labelled
bounded overview. The native regression result is recorded under Unreleased
in [CHANGELOG.md](../../CHANGELOG.md#unreleased). This work remains local and
uncommitted; the next action is desktop review of sparse/dense Level 2-3 Maps,
the lobe geometry, paused/failed reads (including a Second Core with more than
one page), and light/dark Year context, followed
by measured capacity and interaction refinement before release.
The Map footer now shows per-stage counts when known and clears on completion:
its former endless animation after Second Core came from displaying a retained
last-active branch even after the session became ready. Native synthetic
coverage passes; the user's real OpenAlex case still needs desktop acceptance.
The bounded overview now reserves its 2,000-line budget for the selected work's
incident edges first and reports shown/total relationships. Refresh after a
manual Pause begins a new read while Pause during that refresh still applies;
navigation cancellation prevents its late continuation from starting hidden
branch reads. The selected card offers Show in Map for a work hidden by Year or
graph Filter.
Level/progress rerenders now reuse the existing full projection and index
branch statuses. These follow-up changes remain local pending desktop review.
Measure native Level 2-3 latency and memory before claiming the drawing cap
bounds responsiveness. No commit or release was made.
First, Second and Third Core now share one four-tick reticle and a 1/2/3
label instead of mixing the centre reticle with promoted circular outlines.
The reticle now uses one crisp set of theme-aware cool-coloured ticks that
gently expands and fades on the unread corona's 2.4-second rhythm. The rank
stays still. The dark-theme ticks are brighter and 3px wide, with a shallower
brightness dip. Reduced motion keeps the static marker; forced colours use the
system Highlight without animation. The focused native
relationship suite passes 89/89, including renderer geometry and theme
colour checks. Real dense-map acceptance of spacing and pulse strength remains
open.
The user reports this reticle appearance is acceptable. The subsequent Map
logic pass separates accepted layout scope from the bounded drawing: Level and
overview changes retain hidden-node positions and loaded-scope year rings;
card relationship figures use the drawn projection; future-dated cores outside
a recent-Year range are muted context; and Refresh snapshots eligible source
IDs once. Native relationship regressions pass 90/90, including a bounded
layout case and a real popup-scroll rerender case. The scroll position stayed
stable in the native host, so it needed no code change. Production build,
lint/documentation and the strict record check pass. The updated local XPI is
`.scaffold/build/citation-tracker_09281724.xpi`. Physical desktop checks of a
large Level 2-3 graph and refreshed core reads remain open. This validation
preceded feature commit `cf91289`.
For the requested next minor release, the current source and tests pass the
complete native suite 831/831 on Windows Zotero 10.0.3. Refresh source
eligibility excludes the First Core's separately read base job. The theme
regression now keeps its test window visible during four manual-theme cycles;
hidden-window CSS updates can be delayed by Windows occlusion scheduling.
Version `v0.20.0` is published from preparation commit `93446cb`; feature
snapshot `cf91289` and release-note safeguard `8ee4942` preceded it. Main CI
and tag workflow passed. The downloaded GitHub XPI manifest and published
update manifest match version, add-on ID, URL, compatibility and SHA-512 hash.
The publication acceptance is in `CHANGELOG.md`. Manual clean install and
upgrade over 0.19.0 on a real Zotero profile remain open.
After publication, the English Map Year filter labels were changed locally to
title case to match the adjacent controls. The 2026-09-30 production build,
lint/documentation checks and native Map regressions (90/90) passed; desktop
review of these labels remains open. This change is unpublished.
The current local installation export is
`.scaffold/build/citation-tracker_09301739.xpi`.
The user then found that clicking unrelated Map nodes hid the First Core's 1.
Core role markers now use a pointer-transparent top overlay, with positions
kept alongside their bodies during drag and zoom. Native selection/drag checks
pass; the full relationship run passed 88/90 twice, with two diagnostic windows
becoming hidden before the pre-existing theme-material timeout. Final desktop
review is pending; the production local export includes this fix.
The subsequent local fix expires recent-year drawing caches at the local New
Year, retains the bounded overview and parent anchors on unchanged renders,
and samples its remaining nodes across years and expansion parents. Year-ring
layout still uses all accepted nodes, so native 200+ node paint, fit and memory
measurements remain open before changing that behavior or the provisional
limits. The automatic Level frontier still has no aggregate request cap beyond
per-source and shared retained-data guards; choose a measured, visible capacity
policy before changing the agreed automatic exploration semantics. The selected
card's drawn-line count is correct, but dense-overview acceptance should check
whether shown/total per node needs clearer wording. A foreground-only theme
regression no longer mixes in Windows hidden-window CSS scheduling; hidden-window
resume remains a separate acceptance boundary. These changes are unpublished.
The full native suite passed 833/833 before the final no-session timer guard;
native relationships passed 90/90 afterward. Production export/typecheck,
lint/documentation and strict record checks passed.
Desktop review of the combined export remains open.
The 2026-09-30 follow-up fixed the overview's orphaned second-hop samples:
visible parent chains and their lines are retained within the drawing budget.
A selected hub's neighbors now receive balanced sampling across years and
parents instead of filling the quota in edge source order. Per-step frontier
scheduling indexes neighborhood/branch states, and leaving a Map cancels its
recent-year calendar timer. Native relationship tests passed 91/91 after these
changes; production build/typecheck, lint/documentation checks and refreshed
local export passed. The strict range record check passed. Desktop large-graph
paint/memory review remains open.
The unchanged-render path still recomputes monitoring marks twice when a card
is open; measure that cost before a broader render refactor.

The 2026-09-30 shared-citation read change is committed on `main` and pushed
to `origin/main`; it has not been published as a release. Mark as Read clears
a citing work's currently known alerts across item records in the active
Zotero profile in one serialized local/canonical transaction. It preserves item
baselines and permits a later
newly discovered relationship to alert. The button keeps a fixed label and
explains its cross-item scope in a tooltip. A stale action from an item where
that citation is no longer unread is a no-op, preserving alerts discovered
later for other items. Native shared-seed, cross-library, future-relationship,
stale-action, canonical read-stamp and multi-window regressions pass; the full
native suite and production build/typecheck pass. Desktop review and two real-
device synchronization remain untested. Lint, documentation checks and local
export pass; that change's installable file was
`.scaffold/build/citation-tracker_09302304.xpi`. See Unreleased for validation.
The definition of active alerts for historical unmonitored/deleted item records
remains a product decision: monitoring removal preserves citation history, and
the mutation currently traverses all persisted item records.

The 2026-10-01 unread-list fix is local and uncommitted over `a6f22a6`.
It preserves read-card retention across current-detail rebuilds, exposes missing
unread metadata as an actionable placeholder, and prunes obsolete unread IDs only
after a complete successful citation check. The selected read row still stays
until navigation or a filter choice, as designed. Native regressions, build,
lint and documentation checks passed; validation belongs to
[Unreleased](../../CHANGELOG.md#unreleased). Its local installation file was
`.scaffold/build/citation-tracker_10011307.xpi`, later superseded below.
Next is desktop acceptance of the reported post-Zotero-update sequence; its exact
cause in the user's profile is not established. This fix is not committed,
pushed or published.

The user next reported slow Citations List scrolling and paper switching with
776 cached works / 8 unread visible (2026-10-01). Static inspection confirms
selection uses the eight-paper memory cache, then the disk cache, and restores
known-work metadata over the network only when the current cache is unavailable.
Rendering still sorts and classifies all works before filtering. Each selection
also rebuilds candidate projections and the detail DOM; broad local-library
notifications invalidate the shared DOI index and can rerender the selected list.
No list scroll/wheel reload handler was found. The user clarified that opening
Citation Center makes the entire Zotero UI slow. The local, uncommitted fix now
yields during full-library DOI-index scans, skips collection paths for non-DOI
items, and coalesces item-change bursts before rebuilding the index. The final
840-test native suite, build/typecheck, lint and local export passed; see
[Unreleased](../../CHANGELOG.md#unreleased). That installed local file was
`.scaffold/build/citation-tracker_10011307.xpi`. The user installed that exact
export (installed/exported SHA-256 matched) and reports Zotero is much smoother
with the window open. This is qualitative acceptance, not a measured cold/warm,
scroll, paper-switch or sustained-sync result. The unread fix remains in this
uncommitted, unpushed tree. The follow-up 2026-10-01 plugin fix now asks Zotero
for IDs first and fetches item objects in yielding batches of 128. The quiet
notification period has a 750 ms maximum; when a scan is overtaken after that
wait, its current caller can show it provisionally, while the result stays out
of the shared cache and schedules a corrective refresh. Native regressions
cover real adapter batching, continuous notifications and an overtaken scan.
The prior `10011307` XPI does not contain this follow-up; its local
export was `.scaffold/build/citation-tracker_10011344.xpi`. The full native
suite passed 843/843, and production build/typecheck, lint and export passed.
Unrelated item
notifications still invalidate the same process index. Paper selection still
sorts and classifies all cached works before applying the 50-card display limit,
and UI state snapshots copy full seen-work baselines. These remaining paths are
not measured regressions in the user's profile. Next install the refreshed XPI
and obtain cold/warm, scroll and paper-switch timings plus a sustained-sync
trace on a disposable large library before changing notification scope or the
citation list further. This work remains uncommitted, unpushed and unpublished.

The user then reported missing journal and DOI details on citing-work cards.
Read-only comparison of the affected paper's older and newer exact-result
caches found shared works kept their DOI and primary-source fields; several
newly listed works have a DOI but no primary source. The card renderer had
never shown a citing work's DOI text. The local follow-up now shows that DOI
and labels an available best open-access source as Source when the primary
source is absent, without inventing a journal. The full native suite passed
844/844, and production build/typecheck, lint and local export passed. The
export from that step was `.scaffold/build/citation-tracker_10011404.xpi`. No Zotero item metadata or
profile cache was changed. This work remains uncommitted and unpublished.

The current user follow-up removes More… from citing-work cards and turns
the retained read card's action into Mark as Unread. The inverse transaction
restores only the item alerts cleared by that read, so unrelated previously
read relationships remain read; existing UI change delivery updates counts,
sidebar and Map. References cards keep their separate More… menu. The full
native suite passed 845/845, including the actual reverse button click;
production build/typecheck, lint and documentation checks passed. Its local
export was `.scaffold/build/citation-tracker_10011436.xpi`.
This change is local, uncommitted and unpublished.

The latest local sidebar change selects the next unread paper before closing
the departing read row from bottom to top over 300 ms. One clipping wrapper
animates height around a fixed-size card, so text and padding no longer
relayout each frame. Rows below follow while rows above stay still; a sidebar
rerender preserves the fold and reduced-motion settings omit it. A Zotero paper's
View n New Citations entry now selects Unread on both panes in fresh and reused
paper windows. Monitored citing cards retain an explicit green Unread or gray
Read badge, with matching green Mark as Read and gray Mark as Unread actions.
In-library badges are blue with their paths, while Not in Library is gray;
read-only cards have no recorded read state. The full native suite passed
847/847; production build/typecheck, lint and documentation checks passed.
The fixes are committed as `3bc9469`; preparation `525211b` and tag
`v0.20.1` are pushed, and 0.20.1 is published. Main CI and the tagged release
workflow passed. The downloaded published XPI and moving update feed agree on
version, add-on ID, URL, compatibility and hash; see
[0.20.1 acceptance](../../CHANGELOG.md#0201---2026-10-01). The published XPI and
feed are retained under `.scaffold/baselines/v0.20.1/` as verification
evidence, separate from the local installation-export directory. The next
action is desktop motion and appearance review plus manual clean install and
upgrade acceptance on the user's Zotero profile. Two-device sync remains
untested.

Step 5 moved only the request queue. `applyOpenRequest` reaches the
selection and the detail pane, so it joins step 7 rather than taking a
thirteen-member interface that steps 6 and 7 would rewrite.

The Map feature direction this makes room for: expanding more levels from
a core paper, or several sub-core papers at once. Those changes land in the
graph, layout and session modules, not in the closure — the decomposition
buys maintainability, not a shorter path to that feature. The one thing it
did do for them is keep the Map's session registry behind methods, so
replacing one visible root with several stays inside `centerMapView.ts`.

The export to review is
built after the last validation — `.scaffold/build/` is cleared by both
`npm run build` and `npm test`, so any name written here stops resolving;
`npm run export:local` takes seconds and the newest file in that directory
is the one to install.

The alert's cost was reviewed on 2026-09-25 at the user's request, so a
later pass need not start over. What is bounded: a render admits at most
200 nodes and 2,000 edges, and `FLARE_LIMIT` stops the breath entirely past
30 alerting bodies, so the worst case is thirty subtrees scaling inside a
1.9-radius corona. What was measured: the map host computes to
`display: none` while the window shows another view, so nothing animates
behind the user's back — checked with a temporary probe on the real window,
since an id rule sets its `display` and only the computed value settles it.
What was not measured: frame timing in the native window, which needs a
harness this repository does not have. `FLARE_LIMIT` therefore stands at
the number chosen for the retired ring's opacity animation; it is not a
measured capacity for this one, and jank with many unread bodies is the
first place to look. The review also found and fixed a real defect: at that
time every render rebuilt the nodes, so each click restarted every animation and
flashed the coronas back to full brightness. The period and phase are the
renderer's now, taken from one clock, so a redrawn body resumes where the
one it replaced was.

The rounds that produced this state — the 2026-09-22 window-architecture
unification, the two 2026-09-23 merges with their desktop-review rounds, the
2026-09-24 Map rebuild, and the chain of local exports they produced — are
recorded in [the handoff archive](HANDOFF_ARCHIVE.md#center-and-map-rounds-2026-09-22-to-2026-09-25),
moved there on 2026-09-25 when this file reached its 1,200-line limit. That
record opens with the twelve class and attribute names those rounds quote
that the code no longer answers to.

A convergence and cleanup pass followed on 2026-09-24 and 2026-09-25, at the user's
request to stop adding features and clear what the recent work left
behind. It changed no feature: thirteen exports nothing called are gone
(including two string parsers from the retired folder transport), an
upgrade now clears the seven preferences the plugin stopped writing
(`pluginPdfDiscovery` and the six window size/maximized keys), four
localization strings nothing displays are gone from both locales, the
Center controller's three repeated blocks are one each (the detail pane's
message panel, now `.cc-detail-message` and one width instead of two, the
Refresh All progress label and the window's `AbortController`), and the
canonical-UTC and key-sorting rules live once in `syncPrimitives.ts`
instead of seven and three copies. The product design's claim that the
center remembers its window dimensions, contradicted two hundred lines
below, is gone too.

The exports only their own tests called were then judged one at a time at
the user's decision (2026-09-25): twenty are gone — singular wrappers over
the plural entry production uses, remains of withdrawn work (both bulk
mark-read operations, the Map's node-text truncation, the pre-merge
references route, the post-apply notifier the projection layer replaced,
the cached canonical storage overview), two aliases, and two parallel
statements of a live rule. Five remain on purpose, each with a comment
saying why: `getUnreadCitationGroups`, `getCitationUiError` and
`applySyncImportPreviewV2ToStoreForTest` are how their suites observe
private state, and two carry findings rather than dead code —
`removeMonitoredPaperRef` is the pruning a missing observer would need (a
permanently deleted monitored collection is tombstoned; a permanently
deleted monitored paper's reference is not), and `graphLocalId` builds an
identity nothing builds today, which leaves the `local:` guards in
`mapPane` and `paperMapSession` inert. Neither is a decision this pass
took.

The pass also found and fixed one real defect: the Map's colour bar was
drawn from the citation scale's raw stops while the bodies start a third of
the way up it, so the bar opened on a near-black no node can take. A
fixture now pins its first stop to the colour the least cited body gets.

A second round (2026-09-25) carried the same pass into the rest of the
tree. Removed: the plugin template's `zoteroPane.css`, which nothing has
ever loaded, and a type the first round orphaned. Converged: the Open
Citation Tracker menu entry (written twice), the hosted write's two result
objects, the XHTML-namespace element helper (three copies, now
`windowDom.ts`), the stale-index item check (two copies, now
`indexedItem()` in `citationLibrary.ts`), and the "does this error carry a
message" reader (three copies, now `errorMessage()`). `richTitle.ts` held
literal NUL, 0x1f and 0x7f bytes in a character class, which made the file
binary to `grep` and to any tool that normalizes text; they are escapes
now, with a fixture pinning what the class strips.

The documents were checked against the code the same way. Every class,
data attribute, module and function name quoted in the current designs
exists; twelve quoted in the handoff's own rounds did not, and the
checkpoint above now lists them. The Zotero 10 audit credited the import
destination with a helper it never used. The README, roadmap, product
design and Center checklist called the views "Citations View" and
"References View" where the window says List, and named the window by its
pre-2026-09-24 name.

A third round (2026-09-25) checked what a search cannot see. Every Fluent
id the code assembles at runtime was expanded and looked up: all exist, and
`reference-center-pause` turned out to be reached from the pane footer, not
from the read button as this checkpoint and the Unreleased bullet both
claimed — the Center merge moved that control and left the prose behind.
Both records are corrected; the product design and README already had it
right. `src` now holds no `as any`: the two that reached Gecko's shutdown
barrier were never needed, and the third hid the shape the local state
worker needs from its window. The item menu's open route lost a parameter
nothing supplied.

Checked and found clean, so a later pass need not repeat them: every
stylesheet class and element id in `addon/content`, every npm script named
in a document, every SQL file under `supabase/`, every dev dependency, both
locales (no unused entry, no untranslated one beyond a placeholder and the
product name), and the CI workflows. Test fixtures repeat a bundle
envelope, a preference seed and a window-opening `before` block across a few
files; that was left alone deliberately — each copy builds different data,
and sharing them would couple suites that have no other relation.

At the user's instruction the untracked scratch under `.scaffold/` was then
cleared: 393 MB in 6,926 files, leaving 43 MB. Everything a tracked document
cites by filename was kept, as was all of `baselines/` (the rollback
evidence) and every top-level probe or runner script. What went was
regenerable: ten isolated profiles under `production-lifecycle/` (302 MB,
keeping the one `results.json` a document cites), the scaffold's own test
profile (71 MB, rebuilt by the next `npm test`), older audit profiles and
the session logs no document names.

One fact about local exports came out of that, and it is worth knowing
before promising anyone a file: `.scaffold/build/` is cleared by both
`npm run build` and `npm test`, which a marker file placed there confirms.
The dated exports this checkpoint used to list were therefore removed by
this session's own validations, not by the cleanup, and an export survives
only until the next build or test run. It is not durable evidence — the
changelog and these records are — and it has to be produced after the last
validation, not before. `npm run export:local` takes seconds.

A fourth round (2026-09-25) looked for defects rather than residue, and
found the code in good order. Every preference key the code reads or writes
is declared. Three defaults are declared twice — `recentPapersLimit`,
`recentPapersDays` and `automaticSyncIntervalMinutes` live in `prefs.js`
and again as a code fallback, which nothing can link because `prefs.js` is
static — so a fixture now reads Zotero's default branch and compares; it
fails when the declared value is changed. `restartAutomaticCitationChecks`
voided a chain with nothing attached, and a synchronous throw inside its
`then` would have left automatic checking off with no record; it logs now.

Checked and clean: no empty or silent `catch` (all fifty isolate a failure
and say why), no Fluent placeholder that its call site fails to supply
(checked with a parser that follows shorthand and spread arguments), both
locales complete for the preference pane, and no layout constant duplicated
between TypeScript and CSS. One suspected defect did not survive
investigation: `ReferenceCenterModel.resume()` has no `catch` where its
sibling `refresh()` has one, but `ReferenceReadSession.run()` commits a
failure as a phase and never rejects, and `refresh`'s `catch` guards its own
session setup, which `resume` does not do. The guard written for it could
never fire and was reverted rather than left as decoration.

A fifth round (2026-09-25) came at the code from angles the earlier ones did
not use, and found one defect: every dropdown button told assistive
technology its menu was permanently closed, because the native `menupopup`
it opens lives in the window's popupset and nothing updated
`aria-expanded`. Fixed, with the popup now carrying its button's marker so
the document says which popup belongs to which control.

The other angles came back clean, and the reasons are worth keeping so they
are not re-audited. Credentials: the OpenAlex key travels in an
`Authorization` header, never a URL, request caches key on its hash, both
stores use the platform login manager, and no log call names a credential.
Resource lifetime: every subsystem registers its cleanup with
`runtimeLifecycle` before or immediately after starting, the preference
pane removes its focus listener and clears its interval on unload, and the
collection-tree observer is disconnected with its badges removed. Locale:
identifiers use `toLowerCase`, which is locale-independent in JavaScript;
the only two `toLocaleLowerCase` calls are the reference search box, where
both sides are folded the same way and locale-awareness is the point.
Parsing: no `parseInt` without a radix, and every `Number()` on stored or
hosted data sits inside a `Number.isSafeInteger` guard. Foreign DOM: the
three element ids the code queries but does not create belong to Zotero
(`collection-tree`, and `name` / `create-in` in its new-collection dialog),
and each is checked with an explicit failure rather than a silent null. The
four load-bearing test entry mappings — script name, config branch and
`artifacts/` directory — still agree.

Still not started: the 3,175-line `openCitationCenterDialog` closure in
`resultsDialog.ts`. The user chose (2026-09-25) to decompose it only after
the desktop review, since it would rewrite the very window under review.

For regressions, use `npm run test:relationships -- --exit-on-finish` with its
disposable `.scaffold/test/` profile. Run native suites sequentially and restore a
production build/export afterward. The committed manual production probe accepts
an optional exact XPI path; its usage and isolation boundaries are in
[artifacts](../../artifacts/README.md). Do not install probes in the user's profile.

### Documentation ownership

This file is the single source of truth for current engineering status, the
stage of work in progress, and the immediate next actions. It states what is
true now; the record of how each conclusion was reached is in
[doc/archive/HANDOFF_ARCHIVE.md](HANDOFF_ARCHIVE.md), which is history and never an instruction.

[Documentation rules](../DOCUMENTATION_RULES.md) define ownership and format;
[the index](../README.md) distinguishes current documents from historical ones.
Release validation belongs to [CHANGELOG.md](../../CHANGELOG.md), future direction to
[ROADMAP.md](../../ROADMAP.md), and provisioning to the
[Supabase setup guide](../guides/SUPABASE_SYNC_SETUP.md). Missing database migrations
are determined by `supabase/tests/v2_upgrade_readiness.sql`, not a copied list.
Keep this handoff focused on current conclusions and next actions.

Cross-session recording follows the
[change recording workflow](../CHANGE_RECORDING_WORKFLOW.md). Hook setup and
commit/release checks are defined there rather than repeated in this checkpoint.
Documentation governance, sidebar navigation and hierarchical destination changes
through `2b1634c` are pushed to `origin/main` and published in
`0.18.2`. The checker
now covers merge-introduced changes and version
regressions, prepared-version records, tag-relative history checks and incomplete
scoped release records. Their validation
belongs to [0.18.2](../../CHANGELOG.md#0182---2026-09-19). Required branch protection is
not verified by local checks. Check the latest remote CI result before resuming
development; a successful earlier run applies only to its recorded revision.

The documentation cleanup also separates published-version evidence from
local tags, aligns manual sync checks with available actions and sender-first
uploads, and routes schema cutover observations to the existing archive.
The compatibility audit now includes active collection-monitoring menus;
storage growth byte expectations remain solely in their regression fixture.
Rules now distinguish integrity boundaries, recoverable failures, timing
observations and lightweight recording. Sync acceptance follows the phase of
failure, preserves verified local commits and allows the existing token-refresh
and write-confirmation paths. These are documentation corrections, not relaxed
runtime validation or new device evidence. These changes are published in `0.18.2`;
their validation is recorded in [0.18.2](../../CHANGELOG.md#0182---2026-09-19).

The current sidebar navigation fix keeps ordinary clicks in the same window
and reserves independent-window creation for the sidebar context menu. It is
on remote `main` and published in `0.18.2`; validation is in [0.18.2](../../CHANGELOG.md#0182---2026-09-19).
Next acceptance: in the user's library, mark a paper's last unread citation read,
click another remaining unread paper, and confirm the window and Unread filter
stay in place. Check the explicit Open in New Window action separately.
The follow-up review also guards queued navigation, explicit Unread restoration,
refresh-progress ownership, late cache reads and callbacks after window close.
Synthetic unread fixtures allow regression testing without unread user items.

### Hierarchical import destination

The implementation published in `0.18.2` uses Zotero's hierarchical menu inside the
owned XUL chooser, with explicit destination IDs and a visible full path.
**New Collection…** opens Zotero's official dialog as an owned child, validates
its result and saves through Zotero's collection API. The new target is selected;
Add still confirms import separately. Cancellation preserves completed creation,
and a menu-refresh failure cannot repeat its save. No destination memory or
main-window selection inference is added. The bounded HTML-hosted location
menus, DOI/PDF import, synchronization and package version are unchanged.

The UI follow-up constrains root/nested menus to the screen work area,
moves New Collection to the native bottom-left auxiliary button, places Add to
the right of Cancel and aligns the
fields/path. The user's earlier screenshot exposed taskbar overlap, so previous
functional passes do not establish this geometry correction's desktop acceptance.

The keyboard/error follow-up routes parent-menu commands through the same
validated selection path as pointer clicks, ignores descendant commands at
ancestor menus, and rebinds the native top-level selection after rebuilding.
Add checks that displayed and explicit destination tokens agree. Save errors
use the shared cross-realm message reader. Native hover timing and the existing
creation/import transaction boundaries are preserved; review and fix evidence
belongs to [0.18.2](../../CHANGELOG.md#0182---2026-09-19).

The New Collection child adaptation forwards parent keyboard commands to
the native submenu entry for that same parent and tracks root/parent/leaf choices
without modifying Zotero's private controller. Returned parent identity must
match the observed choice before saving. Pointer selection, cancellation, native
hover timing and separate Add confirmation remain unchanged. Validation is in
[0.18.2](../../CHANGELOG.md#0182---2026-09-19).

The post-fix review found no additional reproducible defect in opened nested
menus, child-menu rebuilding or recovery after deleting the selected parent.
The `0.18.2` release is published; the next acceptance work is the actual desktop
matrix below, not additional
restrictions on ordinary selection or cancellation.

Linux CI could not provide an open native widget for the real popup geometry
fixture. That test is explicitly Windows-only; library/root and two submenu
constraint levels are checked on every host. Popup-opening waits now reject
before the suite timeout so the fixture restores its overridden menu builder.
The DOM-only geometry fallback was removed because it could not establish real
popup visibility. The correction is pushed through `deadf1c`; its hosted build,
lint and test jobs passed. Evidence and remaining desktop coverage limits belong
to [0.18.2](../../CHANGELOG.md#0182---2026-09-19).

The [focus design](../design/CITATION_WINDOW_FOCUS_DESIGN.md#import-destination-and-feedback)
owns behavior, recovery and compatibility fallbacks. Native fixtures live in
[test/citationDestination.test.ts](../../test/citationDestination.test.ts); validation
belongs to [0.18.2](../../CHANGELOG.md#0182---2026-09-19). Desktop acceptance still needs
large-menu scrolling, keyboard navigation, nested-window foreground behavior,
languages/themes/scaling and multiple editable libraries in the
[center checklist](../validation/CITATION_CENTER_TEST_CHECKLIST.md). Other Zotero versions
and platforms are not established by the installed Windows host's tests.

### Withdrawn PDF retrieval expansion

Removed from the development plan at the user's request on 2026-09-21, not kept
as a paused backlog item. Do not initiate probes or implementation unless the
user raises it again. The [source audit](../design/CITATION_DISCOVERY_AND_IMPORT_DESIGN.md#native-retrieval-capabilities-and-research-boundary)
is retained for reference only; current PDF behavior remains unchanged.

### Citation map exploration

Since 2026-09-23 the Map is a view of the Citation Tracker
([merge record](MAP_MERGE_PLAN.md)): no Map window, registry, Back
history, Locate / Return handoff, reveal request or collection map exists,
and the statements below about those parts record how the stages were
reached, not current behaviour. The graph model, `PaperMapSession`, the
renderer and the expansion / collapse / refresh rules are unchanged and
current.

The user requested a [References Center proposal](../plans/REFERENCE_CENTER_PLAN.md)
alongside the then-independent Citations Map. References Center owns the direct-
reference list, UI, local navigation and explicit import integration. The
[Map plan](../plans/CITATION_MAP_PLAN.md) owns graph semantics and the shared relationship
data/cache contracts; its separate [UI plan](../plans/CITATION_MAP_UI_PLAN.md) owns
graph presentation. The user has authorized staged implementation under the
[implementation plan](../plans/RELATIONSHIP_IMPLEMENTATION_PLAN.md).

An [interactive detail mockup](../../artifacts/citation-map/reference-map-details.html)
now illustrates synthetic list/import and paper-Map interactions. It is a design
review aid, not a native integration test. The mockup establishes no acceptance
of collection loading, multi-window behavior or graph performance.

The relationship foundation now includes immutable source reads, a plugin-owned
queue/cache, shared retained-session accounting and `ReferenceReadSession` for
progressive loading, staged refresh, identity invalidation and independent reading
state. Runtime startup/cleanup owns `addon.data.relationships`; the selected
References Center target now starts reads. Transport admission shares rate-limit
cooldowns with monitoring.
[Validation](../../CHANGELOG.md#unreleased) separates isolated fixtures from native-host
acceptance. Internal memory/batch guards are provisional, not scale guarantees.
Stage 3 now has a real XUL window, item-menu entry, opened-paper navigator,
independent searches, library-status filters, progressive reference cards and
native local-location menus. Ordinary switching retains per-paper view state;
explicit new windows stay independent. Local-index changes do not fetch reference
facts. DOI changes require explicit reload; deleted sources retain readable facts.
Map entry buttons are now connected to the initial Paper Map window. Native and
production startup have separate fixtures described below. Check English/Chinese
themes, keyboard interaction, native menus, reading-position
restoration and budget responsiveness in Zotero before calling Stage 3 accepted.
Stage 4 now adapts the existing service-owned import transaction, with explicit
destinations, confirmation-time duplicate/permission checks and a work-specific
outcome retained after filtering removes the card. Accepted imports outlive the
window. External ID/DOI targets can open References Center from Citation cards;
reverse routes require an exact covered local item, explicitly resolve copies,
prefer an eligible originating Center and preserve its filters through a read-only
reveal intent. Synthetic native Center-return fixtures now pass. Native Reference
fixtures confirm save/filing after owner closure and metadata retention when the
destination disappears. Translator discovery is stubbed; real DOI translation,
PDF/network completion and the broader manual acceptance matrix remain pending.
Confirmed preflight requests now retain their import-service lifetime across
awaits, so a stop/restart cannot revive an old confirmation. Initial progress
publication and late callbacks obey the same lifetime boundary.
Stage 5 now provides the pure graph scope/evidence model, with separate expansion
ownership, directed observations, staged refresh and immutable history snapshots.
Collapse preserves supported shared branches and in-scope evidence; filters only
affect projection. The
[product design](../design/CITATION_MAP_DESIGN.md#citation-graph-model) owns these
implemented contracts. Stage 6 now has bounded Paper Map read sessions, an
independent native-chrome graph/list/detail window, per-direction state and Center
entry/selected-work and root-relative neighbor return routes. SVG is provisional; the synthetic browser probe
does not establish native visual or pointer acceptance. The separate
[native window suite](../../artifacts/relationship-native/REPORT.md) now exercises both
Centers, real Reference/Map windows and SVG DOM. It exposed and verified fixes for
initial blank-document unload, closed-handle reuse and superseded Map reveals.
Stage 7 now connects explicit one-hop expansion and collapse to the session and
native window. Per-branch progress, shared-node retention, late-reply rejection,
base-first bounded refresh and queued-branch removal have regression coverage;
the current validation belongs to [Unreleased](../../CHANGELOG.md#unreleased).
Use as center / Back now preserves both direction sessions and reading views,
original graph facts, branch progress, selection, layout/camera and list position.
Root registry identity and Center routing hints follow the current/restored target.
Bounded history and inactive-direction eviction disclose released views; tests
cover shared-cache changes, late hydration, stale actions and capacity pressure.
Collection seed capture and read sessions now preserve frozen local membership,
unresolved identities and within-scope edges, with staged explicit scope refresh.
Collection window/menu entry now reuses the graph/list/detail surface, with explicit
scope refresh, local overlays/change notices, identity/view migration and retained
collection-to-paper Back history. Native fixtures cover descendants, moves,
deletion, DOI changes and failed replacements. Collection expansion/collapse now
reuses the shared branch reader, preserving shared nodes, paused base progress,
bounded base-first refresh and expanded collection Back history. Admission refusal
retains a consistent base/branch snapshot. Pending collection openings now belong
to Map teardown; delayed library loading cannot reopen a disposed module. Final
view disposal releases rendering/layout state while Back suspension retains it.
[Scoped lifecycle and sizing evidence](../../artifacts/relationship-native/ACCEPTANCE_20260922.md)
covers fresh-service reopening, late responses, large-list fallback and bounded
native SVG timings. Actual add-on disable/enable in the isolated test host now
checks relationship-owner disposal, fresh-service creation and repeated-enable
stability alongside native localization. The separate
[production-XPI probe](../../artifacts/relationship-native/PRODUCTION_20260922.md)
now covers persistent installation, process cold restart, same-version replacement
and another restart in a fresh isolated profile. Production storage checksums,
synthetic records/settings and native Reference/collection Map entry survive all
phases. It exposed missing bootstrap globals; render batching now uses the owned
window and read cancellation uses the shared Zotero constructor adapter.
The user reports the item context menu works again after disabling Inciteful and
restarting; Inciteful-specific resource warnings and repeated undefined rejections
are absent from the later screenshot. This establishes an association, not the
root cause or a proven two-plugin conflict. The isolated production probe opens
the complete native item menu for synthetic papers with and without DOI.
The item menu now also routes **Open in Citations Map** to the existing References
Map, resolving a valid DOI without requiring monitoring. Pending openings are
deduplicated, canceled at teardown and reject changed/deleted local identities.
Missing/invalid DOI leaves this direct entry disabled; DOI-less collection seeds
remain supported through the collection Map.
Map gestures now track their initiating pointer and end on capture loss,
cancellation, hidden/removed nodes or view suspension. Detail actions restore
keyboard focus by node/action identity after updates, with search as the fallback
for unavailable actions; background view updates do not reclaim focus. Synthetic
event coverage does not replace actual desktop pointer acceptance.
Next verify populated-profile/version upgrades, live-service reads,
representative-library interaction and manual pointer/theme/scaling behavior
rather than adding another graph mode. Current
drawing limits remain provisional; sustained-scale acceptance remains open.
Neighbor returns preserve filters, distinguish
missing from hidden membership, and reject stale local contexts or superseded
navigation. Citation sidebar/detail notices remain separate; validation is in the changelog.
Do not call Stage 6 complete or the integrated UI accepted
until the native checks above and Stage 4's acceptance matrix have run.
The plans own button capabilities, direct Center routes, Map entry/reveal rules,
local-identity invalidation and shared cache/request ownership; do not substitute
Citations Center's target-library policy for the new Reference controller.

Refresh stages relationship membership separately from the displayed snapshot;
retained Map history owns its fact revisions. Renderer failure falls back to the
same-scope list. Reference navigator search does not change its reading target.
Reference/Map reads and graph fact restoration have isolated fixtures. Window
history and collection identity reconciliation now have synthetic native coverage.
SVG DOM
and synthetic native Map integration fixtures have run in Zotero. Screenshot capture
in the earlier browser probe was unavailable; sustained graph performance, manual
interaction and comparative coverage remain unvalidated.

### Dependency queue (last recorded 2026-09-18)

The last recorded dependency queue is below. Recheck PR state and branch
currency before working on it. These are development tools, not bundled runtime
dependencies; upgrades still need independent build and test validation.
For `0.x` packages, review minor upgrades for breaking changes even when
Dependabot labels the group "all-non-major".

| PR  | Package                | Note                                                                        |
| --- | ---------------------- | --------------------------------------------------------------------------- |
| #6  | `@types/node` 24 to 26 | two majors, types only; the smallest blast radius                           |
| #7  | `mocha` 11 to 12       | major                                                                       |
| #8  | `eslint` 9 to 10       | major; `@zotero-plugin/eslint-config` is `^0.6.7` and may not accept it yet |
| #2  | `typescript` 5 to 7    | a native rewrite; `zotero-types` and the scaffold may not have followed     |

Take them one at a time and never batched: batched, a broken build does not say
which of the four broke it. Lowest risk first is #6, #7, #8, #2. Update a branch
that is behind `main` before relying on its checks.

If an upgrade is blocked because an upstream peer has not caught up, close the
pull request with the reason and the condition for reopening it, rather than
bending this repository's configuration to accept it. None of them is urgent,
and none of them ships.

### Current release and validation boundaries

- The verified published version is `0.20.0`, tagged at `93446cb`
  (2026-09-28). Main CI, the release workflow, XPI manifest, live update
  manifest and SHA-512 were checked; see the acceptance in
  [0.20.0](../../CHANGELOG.md#0200---2026-09-28). Clean install and upgrade over
  0.19.0 on a real Zotero profile, plus native dense-Map acceptance, remain
  open. Distribution is private and installs are manual.
- Windows focus acceptance covers import focus retention and silent background
  checks. Evidence and the remaining multi-monitor geometry and large-tree
  keyboard/menu checks are in the
  [focus design](../design/CITATION_WINDOW_FOCUS_DESIGN.md).
- Hosted synchronization remains an unvalidated, opt-in preview. It ships
  unconfigured and does not gate releases. The remaining disposable SQL,
  real-service and device checks are described in the
  [lifecycle matrix](../validation/SYNC_STORAGE_LIFECYCLE_TEST_MATRIX.md) and
  [cross-device checklist](../validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md).

### Product behaviour: where it is described

How the plugin behaves is in [doc/design/PRODUCT_BEHAVIOR_DESIGN.md](../design/PRODUCT_BEHAVIOR_DESIGN.md): the runtime
lifecycle and startup boundaries, citation status and source coverage, checks
and their invalidation, monitoring rules, the Citations Center, and the
machine-local result cache. Import and PDF retrieval are in
[doc/design/CITATION_DISCOVERY_AND_IMPORT_DESIGN.md](../design/CITATION_DISCOVERY_AND_IMPORT_DESIGN.md).

### Synchronization: where it is described

Use these authoritative references:

- [doc/design/CROSS_DEVICE_SYNC_DESIGN.md](../design/CROSS_DEVICE_SYNC_DESIGN.md): the transport, the single transaction, the
  settings surface and device registry, the configuration check, the hosted
  transaction's state token, the stored modes, and the schema prohibitions.
- [doc/design/SYNC_SCHEMA_V2_DESIGN.md](../design/SYNC_SCHEMA_V2_DESIGN.md): document, chunk, size and database invariants.
- [doc/design/SYNC_STORAGE_GROWTH_POLICY.md](../design/SYNC_STORAGE_GROWTH_POLICY.md): what may be removed, and when.
- [doc/guides/SUPABASE_SYNC_SETUP.md](../guides/SUPABASE_SYNC_SETUP.md): provisioning.

The `RuntimeSession` ownership consolidation is deferred. Do not add more
module-level reset flags or mix it into storage work. Its target and staged
migration order are in [ROADMAP.md](../../ROADMAP.md#planned-lifecycle-consolidation).

### Important modules

- `automaticCheck.ts`, `automaticCheckRecovery.ts`: citation scheduler/recovery
- `citationLibrary.ts`, `citationResultList.ts`: process-owned exact-DOI index
  and shared filtered/incremental citation-result model
- `citationWorkActions.ts`, `addToZotero.ts`: local action selection, safe item
  focus, destination import, the stateful Add button, and OpenAlex-only PDF
  retrieval. A collection-filing failure keeps the item and reports it; there is
  no retry path
- `trackingColumn.ts`, `collectionTreeCitationBadges.ts`: Zotero-native paper
  status and fail-closed collection-tree citation reminders
- `preferenceScript.ts`: compact settings entry point and citation-check wiring
- `openAlexConnectionState.ts`: machine-local, key-fingerprint-bound OpenAlex
  connection result and freshness policy; it is never part of portable v2 sync
- `openAlexCredentialStore.ts`, `openAlexHealth.ts`: protected API-key
  migration/storage plus process-wide request-driven health, low-frequency idle
  probing, bounded recovery, quota reset handling, and deduplicated alerts
- `preferenceDeveloperToolsController.ts`: Developer Tools export, preview,
  confirmation, and apply lifecycle
- `preferenceHostedSyncController.ts`: hosted account/configuration, device
  registry, Sync Data, maintenance, and manual/automatic sync settings
- `syncDocumentV2.ts`, `syncBundleV2.ts`, `syncMergeV2.ts`: active portable
  manifest/chunk model and Lamport merge
- `syncCanonicalStateV2.ts`, `syncApplyV2.ts`: active canonical mutations and
  local application/rollback
- `syncStateTransaction.ts`: verified local/canonical mutation commit boundary
- `citationUiInvalidation.ts`: process-wide Citation Status and collection-tree
  invalidation after local or hosted state changes
- `syncUuid.ts`, `syncIdentity.ts`: shared UUID rules and machine-local identity
- `syncMetricsV2.ts`, `syncLogicalClock.ts`: active v2 size and logical-clock
  state
- `syncDeviceSnapshotV2.ts`, `syncHostedBundleV2.ts`: strict hosted envelope,
  lineage retargeting, and manifest/chunk assembly
- `supabaseSyncClient.ts`: stable compatibility facade for hosted-sync callers
- `supabaseSyncTransport.ts`, `supabaseSyncTypes.ts`, `supabaseSyncRows.ts`:
  centralized HTTP/error classification, public contracts, and strict v2 row
  validation
- `supabaseAccountClient.ts`, `supabaseDeviceClient.ts`,
  `supabaseStorageClient.ts`, `supabaseStateClient.ts`: scoped authenticated
  account/contract, device, optional storage, and canonical state operations
- `supabaseSession.ts`, `supabaseCredentialStore.ts`: session lifecycle and
  protected refresh-token storage
- `supabaseRuntime.ts`: configured hosted connection lifecycle
- `supabaseSyncTransactionV2.ts`: active hosted merge/apply/write transaction
- `syncOperation.ts`: process-wide manual/automatic exclusion
- `syncAutomatic.ts`, `syncRecovery.ts`: automatic hosted sync and recovery
- `syncRealtime.ts`, `syncInvalidation.ts`: authenticated remote invalidation
  and immediate local-change upload requests
- `syncExportV2.ts`, `syncImportV2.ts`: Developer Tools snapshots
- `preferenceSyncPresentation.ts`: snapshot size, conversion diagnostics, and
  Developer Tools result presentation; keep transport/state work out of this
  UI-only module

The removed folder bootstrap, discovery, transaction, writer, v1 writer, and
conflict resolver must not be restored. There are no active `syncManual.ts`,
`syncConflictResolution.ts`, `syncDeviceBootstrap.ts`,
`syncDeviceDiscovery.ts`, `syncDeviceTransaction.ts`, or `syncDeviceWrite.ts`
modules.

### Current development handoff

- Current focus is the [References Center and Map implementation](#citation-map-exploration), with
  technical/UI contracts and delivery stages recorded separately from shipped behavior.
  Since 2026-09-23 both are views of the one Citation Tracker
  (the Center and Map merge records); the window and collection statements
  in this list are historical.
  Reference imports and direct Center routes are implemented locally; native
  acceptance remains pending. Stage 5 graph semantics is implemented locally;
  Stage 6 has an initial Paper Map surface and root-relative neighbor return routes.
  Stage 7 expansion/collapse, base-first refresh and Use as center / Back with
  bounded history are now connected. Synthetic native Center-return/window/SVG
  fixtures pass. Collection seed capture and bounded read sessions are implemented
  locally and connected to window/menu entry, local overlays, identity/view migration
  and Back. Collection branch expansion/collapse and scope refresh/history are
  connected and covered by synthetic fixtures. Next address remaining lifecycle,
  representative-scale and manual pointer/visual acceptance. The latest queried hosted CI failed at `8bed4f2` in the Mocha
  dependency PR's change-record check (build/test passed); it does not validate
  this uncommitted work. Recheck the relevant revision before a push/release claim.
  Documentation maintenance and the dependency
  queue above remain separate follow-up work.
- The [document index](../README.md#find-documents-by-task) now routes tasks and
  classifies operational guides separately. The beta.8 multi-item plan is frozen;
  current identity/migration rules belong to the
  [product design](../design/LOCAL_STATE_DESIGN.md#item-citation-identity-and-migration).
  Its outstanding real-device and failure acceptance remains in the
  [cross-device checklist](../validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md#shared-work-item-isolation),
  with local regression entry points in the lifecycle matrix. Archiving it does
  not establish a new validation result. This architecture cleanup is pushed to `origin/main`.
  Current checklists now separate older sync observations from candidate checks;
  migration acceptance is not an extra release gate. Historical storage reports
  retain their measurements and point to current owners; their test entries
  remain active.
- Sync optimization stages 3–6 are not complete as a group: hosted apply still
  uses content tokens and full-attempt retries; merge has an all-manifests fast
  path; scheduling retains a single follow-up flag; merge workers are disposable.
  [The sync design](../design/CROSS_DEVICE_SYNC_DESIGN.md#local-state-capture-and-conflict-retries)
  owns implementation and evidence details. The
  [implementation plan](../plans/SYNC_IMPLEMENTATION_PLAN.md) retains the incremental
  goals and acceptance criteria; worker reuse remains a measurement-led choice.
- Local business-state storage migration
  ([doc/plans/LOCAL_STATE_STORAGE_MIGRATION_PLAN.md](../plans/LOCAL_STATE_STORAGE_MIGRATION_PLAN.md)): stages A through C are
  implemented, and production startup owns the file-backed runtime before
  business services start. macOS migration and the Supabase two-device matrix
  have not been run and gate nothing. How it works is in [doc/design/PRODUCT_BEHAVIOR_DESIGN.md](../design/PRODUCT_BEHAVIOR_DESIGN.md);
  the measurements are in [artifacts/local-state-stage-a/REPORT.md](../../artifacts/local-state-stage-a/REPORT.md) and
  [artifacts/local-state-worker/REPORT.md](../../artifacts/local-state-worker/REPORT.md).
- The overview and one window per paper coexist. Current behaviour belongs to
  the [product design](../design/CITATION_CENTER_DESIGN.md#citation-tracker). The
  [window plan](CITATION_WINDOW_IMPLEMENTATION_PLAN.md) is historical;
  its filing-retry and import-notification requirements remain withdrawn.
- Completed discovery, Sync Data and readiness rounds are preserved in the
  [development archive](NEXT_DEVELOPMENT_PLAN.md), not an active backlog.

These constrain the next change rather than describing the last one:

- Never silently prune citation baselines, and never restore a v1 or folder
  transport.
- Do not mix the deferred `RuntimeSession` consolidation into the storage
  migration.
- Do not reopen the deferred status-digit centering issue during unrelated work,
  or claim its strict criteria were met. The user accepted the current
  appearance. Its audit is archived outside the default test directory and runs
  only on request with `npm run test:status-centering -- --exit-on-finish`;
  thresholds and historical measurements are in
  [artifacts/status-centering/REPORT.md](../../artifacts/status-centering/REPORT.md). Normal status rendering regressions
  stay enabled.
- Do not add monitoring controls to the Citations Center.

The storage probes, when they are needed:
`npm run test:local-state-storage -- --exit-on-finish` and
`npm run test:local-state-worker -- --exit-on-finish`. Collect evidence before
the scaffold clears its test profile, then restore the production build.

### Capacity, and what a successful migration does not prove

The local transaction safeguard is a safety ceiling, not a capacity target.
Full-state operations and duplicate representations still limit growth. Do not
raise the ceiling or prune citation history without evidence. Measurements and
acceptance criteria are in the
[capacity follow-up](../plans/LOCAL_STATE_CAPACITY_FOLLOWUP.md); the
[roadmap](../../ROADMAP.md#deferred-capacity-expansion-for-long-term-monitoring) keeps
incremental storage and lossless compaction deferred.

## Center and Map rounds (2026-09-22 to 2026-09-25)

Moved from `CODEX_HANDOFF.md` on 2026-09-25, when that file reached its
1,200-line limit. These rounds are why the current window looks as it does;
they are not a description of it. Each was current when written and several
were replaced by a later round in the same week.

What the rounds below name but the code no longer has (verified 2026-09-25;
each round is kept as the record of why a decision was made, not as a
description of the current code):

- The References Center's own window with its `#reference-center` scroll
  host and `.reference-layout` grid, its navigator toggle and its
  Recent / Opened chips (`data-nav-collapsed`, `data-reference-nav-toggle`,
  `data-reference-nav-filter`). The merged Center's one sidebar, its
  `.cc-sidebar-filters` and the shared `.cc-pane-toggle` replaced them.
- The Center list's `.cc-list-toolbar`, `.cc-list-actions` and
  `.cc-chip-group`. The right pane's `.cc-detail-toolbar` and the sidebar's
  filter row are the rows that clip now.
- The Map's vertical control column (`.map-toolbar`,
  `data-map-toolbar-toggle`, `focusControls()`), its Back with history, and
  its More Information panel (`.map-info-panel`, `paperMap.css`,
  `select()` / `toggleInfo()`). The 2026-09-24 rebuild leaves the corner
  cluster (Fit View, Fullscreen), the popup card over the graph, and Set as
  Core Paper. The pending item to move that column back to a top row is
  therefore moot: there is no column.
- The feedback slots and the fixed window strip (`data-feedback-slot`,
  `.cc-feedback`). A message now goes to the pane footer of its anchoring
  `[data-feedback-scope]`, titled with the card's heading and carrying a
  Show action that reveals the card.

Post-release work (2026-09-23), committed as `f47b461` ("feat: merge the
Centers into one Citations & References Center") and, for the Map merge
that followed it, `6053431` ("feat: merge the Map into the Citations &
References Center as two views"), both pushed to `origin/main`; hosted CI
for the later push had not reported at the time of writing. A new session
starts from the Map merge record and the remaining desktop review named
below. It began when the user noticed References Center loads with no progress feedback
and asked for the designed footer progress. The References Center plan's
"progress plus Stop Loading in the result footer" had never been
implemented, and the 2026-09-22 quieting removed even the phase text. Now
implemented: each split pane of both Centers has its own bottom progress
footer (shared `.cc-pane-progress` in `sharedWindow.css`, hidden when idle and
taking no space) — References Center's right pane shows an indeterminate bar
during the list read/refresh and resolved/total during metadata hydration,
its navigator shows the local library index scan, and Citations Center's
first restore of saved details uses the same footer as a refresh. The
References Center read button is state-driven again by the user's decision
(Refresh References / Continue / Retry / Reload Source, via
`data-reference-read`), the one control that stops a running read is the
pane footer's Pause beside its progress (`ReferenceCenterModel.pause()`
wraps the session cancel; the merge moved it off the button), and the status
line explains a paused or partial read with its pending/missing count. The user
then reported a large bottom bar during debugging; an inventory of every
bottom-anchored region found only the fixed cross-window feedback strip
(`.cc-feedback`, never auto-dismissed, no height cap) and the Map's
sub-700px bottom-drawer detail card as candidates (nothing in the plugin has
tabs or a dropdown at the bottom). The user decided (2026-09-23) that
feedback must appear at the place it concerns and that windows must not
shrink into a drawer layout: `citationWindowFeedback.ts` now places a
message inside the anchoring card, else in the pane's declared slot
(`data-feedback-scope`/`data-feedback-slot`; Citations Center has a sidebar
slot under the filters and a detail slot above the selected paper), with the
fixed strip only as a slot-less fallback; every Citations Center caller
passes an anchor. The Map drawer media query is removed. The user then
worked through window minimums: a shared 948×560 minimum was briefly
implemented, then rejected because Windows snap layouts (half/quarter
tiling) cannot fit such a floor on 1080p or scaled laptop screens, and
finally **no plugin-imposed minimum at all** was chosen (2026-09-23),
including dropping Citations Center's earlier 948px native minimum
(`citationCenterMinimumOuterWidth` and `featureWindowGeometry`'s minimum
helpers are deleted). Narrowness is handled in each layout instead:
Citations Center's host scrolls sideways to its 948px layout (existing
`overflow-x` rule, now reachable), References Center gained a scroll host
(`#reference-center`) around a `.reference-layout` grid with a 720px
minimum, the Map's floating cards are capped at the surface width minus
insets, and — per the user's "左侧工具栏折叠" decision — every window's
left column collapses to a `.cc-pane-toggle` strip for the window's
session: Citations Center's sidebar (`citation-center-sidebar-toggle`,
`data-sidebar-collapsed` on the layout, 36px collapsed column, divider
hidden, split ratio kept), References Center's navigator
(`data-reference-nav-toggle`, `data-nav-collapsed`), and the Map's controls,
which moved from a toolbar row into a vertical `.map-toolbar` column
(`data-map-toolbar-toggle`; Back and its history chevron share a row;
`focusControls()` falls back to the toggle while collapsed). No collapse
state is remembered. The user's desktop review of that export then asked
for one toggle placement: both Centers now put the toggle at the right end
of the sidebar header row (Citations Center after its filter buttons,
References Center beside its Opened Papers heading). The user also said the
Map's controls do not suit a left column and should return to a top toolbar
row without a collapse (with the row scrolling sideways rather than
clipping), but chose to keep the column for now and revisit later — that
revert is the next Map UI item, not done. The user then reported the
Reference progress footer appearing high in the pane on initial open; a
diagnostic native fixture measured every footer at its pane bottom in a
fresh profile, so treat that sighting as the cached same-version stylesheet
(`.cc-pane` is absent from 0.19.0's `sharedWindow.css`, which would leave
the footer directly under short content). The same review screenshot did
show a real defect, now fixed: the Reference filter/read toolbar row was
squeezed to zero height by the column flexbox once the list overflowed
(`#reference-center main > * { flex-shrink: 0 }`, with a fixture). The
audit also made Reference feedback dismissible and source-scoped, clears
the Citations Center detail slot on paper change, and keeps a Map action
error until the next action. The user's next review round (2026-09-23)
then decided: Refresh All returns to paper windows; a Recent filter (viewing
history, 50 papers / 90 days, default when non-empty, All otherwise) leads
the Citations Center sidebar, implemented in `recentPapers.ts` over the new
`citationCenterRecentPapers` / `referenceCenterRecentPapers` /
`recentPapersLimit` / `recentPapersDays` preferences (no settings-pane UI
yet; limit 0 disables, which the Citations Center native fixtures use so
windows open on All); References Center's navigator is that persisted history
(heading "Recent Papers"), a navigator Refresh was deferred with no agreed
meaning; and References Center gained the Citations Center's divider, default
width formula and shared `citationCenterSidebarRatio`. All sorting under All
stays unread-first/last-checked; a publication-date or collection sort is an
open question the user wants to revisit. The user then renamed the
product surfaces to plural forms — Citations Center, References Center,
Citations Map, References Map, Citations & References Map — applied to
every English string and every current document (frozen records and
published changelog sections untouched; identifiers such as element IDs,
`citationtracker:citation-center` window types, preference keys and file
names deliberately unchanged; Chinese labels have no plural). The Map
dropdowns then got their chevron at the button's right edge
(now the shared `.cc-dropdown-label` / `.cc-dropdown-chevron` spans), mode choices
"References Map" / "Citations Map" (`map-mode-*` strings), a mode-following
"All References" / "All Citations" filter choice (`MapDropdown.setOptionLabel`
called from render) and "Graph View" / "List View". The References Center
navigator header then took the Citations Center sidebar layout: Recent and
Opened chips (`data-reference-nav-filter`; Opened = this window's
`sessionKeys`) with counts, toggle at the right. The user then decided
(2026-09-23) to merge the two Centers into one **Citations & References
Center**; the decided design (unified Recent / Monitored / Unread list,
view-switching right pane with view-following filter, Map and Refresh
buttons, Mark All as Read removed, read-only Citations View for unmonitored
papers, both entry points kept, and one footer contract per pane for all
transient information with the stop control in the progress row — which
will supersede today's in-place feedback when implemented) is recorded in
[the merge plan](../doc/archive/CENTER_MERGE_PLAN.md) with five stages. The user
then asked (2026-09-23) for the plan to be executed stage by stage without
further review, each stage gated on green suites, with a systematic review
at the end. Done so far: stage 1 (`centerEntries.ts`, one merged
`centerRecentPapers` history migrated from the two old keys, the Monitored
chip), stage 2 (`referencePane.ts` hosts the References Center right pane
behind `ReferencePaneHost`), and stage 3a (`paneFooter.ts` footers in
every pane of all three windows with the stop control in the progress row,
feedback routed into footers, `windowDropdown.ts` ready) and stage 3b
(the fixed detail button row with the View and Filter dropdowns, the Map
and Refresh buttons, Mark All as Read removed, the highlighted paper block
with Show in Collection leading the scrolling detail) and stage 3c (the
sidebar lists unmonitored and remote papers from the merged history under
Recent; an unmonitored paper gets a read-only Citations View through the
relationship service with nothing recorded) and stage 3d (the References
pane hosted as the Citations Center's References View with per-paper view
memory and a view parameter on `showCitationCenter` and open requests)
and stage 4 (`openReferenceCenter`, `openWorkReferences` and
`revealReferenceNeighbor` routed into the merged window through
`openCitationCenterReferences`; of those only
`openCitationCenterReferences` remains, reached through `openCenterPapers`
and `openWorkView`, which name the view they open; the References Center window and registry
are deleted; the window was then titled Citations & References Center,
renamed Citation Tracker on 2026-09-24), stage 5
(the old window's document and stylesheet, the in-place feedback placement,
dead helpers and strings retired; README, product design, roadmap,
checklist, plans and the document index updated; the merge plan frozen) and
the closing review (notification coverage tied to the visible Citations
View, the sidebar's new-window action and every Citations entry point now
name their view, an activate request shows a listed-nowhere paper, and the
References View resets when a paper has no source). The user's first desktop
review then moved Show in Collection into the button row before Refresh and
made the paper block one shared `CitationCenterPaperBlock` identical in both
views (monitoring dates only for a monitored paper), which also fixed the
filter dropdown keeping "All References" after a switch back. The second
review turned the footers into passing reminders (`PaneFooter.announce`:
five-second keyed notices, sticky for failures) with the lasting reminder on
the controls (`data-attention` orange on the read button and Refresh Map,
an Unresolved choice in the References filter), then aligned every pane's
header row, content and footer rows on one inset (`--cc-pane-inset`) and
added the "date · venue" line to the paper block, then reduced every card's
More… menu to the work's two views and two Maps, and regrouped the
main-window item and collection menus around the merged window (Open in
Citations View / References View, both Map directions, unread, monitoring,
the global entry), stacked the block's monitoring dates and gave both views
one vertical rhythm and one top inset with the sidebar. The
merge is complete;
further desktop review is the remaining acceptance, and the two pre-merge
history preferences stay declared for the one-time merge. Toolbar rows do not wrap (`.cc-list-toolbar` is a
clipped two-column grid with the truncation status line on a second row;
`.cc-list-actions`, `.cc-chip-group`, `.cc-sidebar-filters` clip with
single-line labels) while navigator/sidebar rows, card actions and the Map
expansion strip still wrap. Validation is in
[Unreleased](../CHANGELOG.md#unreleased); desktop review of the footers, the
relabelling button, the inline feedback placement, the free shrinking with
horizontal scroll, snap-layout tiling, the three collapse toggles and the
Map's vertical controls column is the remaining acceptance, from a fresh
`npm run export:local`.

The current work is the user's requested detail-optimization round on this
framework. The first pass is implemented locally: all three windows show fixed
localized title-bar names (Citations Center / References Center / Citations Map)
instead of paper-specific titles, the remaining Chinese 图谱 wording is unified
on 关系图, and References Center now mirrors Citations Center's card/badge/chip
visual language through `referenceCenter.css` and restructured cards. Reference
cards intentionally drop author lists and DOI URLs to match Citations Center's
card content; restore them only if the user asks. Citations Map's controls now
follow the same constants through `paperMap.css`, with pressed-chip mode and
Graph/List toggles and highlighted list selection. Validation is in
[Unreleased](../CHANGELOG.md#unreleased). The restyled windows have no desktop
visual acceptance yet; the user reviews them from a fresh local export.

The user's first desktop review found navigator rows overflowing their native
fixed-height buttons and an inner-list-only scroll. Both are corrected: window
buttons draw their own background and grow with wrapped labels, and the
References Center right pane scrolls as one surface with reading anchors moved
to that scroller. The user then withdrew References Center's navigator search,
reference search and sort selector (2026-09-22, recorded in the
[References Center plan](../doc/plans/REFERENCE_CENTER_PLAN.md)); opened papers list
most-recently-opened first and references keep the fixed newest-first order.
The Reference model fixtures now also run inside the native relationship suite.
References Center's routine status/counts lines are quieted to exceptional
conditions and truncation. The user's desktop screenshots after same-version
reinstalls still showed the pre-redesign stylesheet under current scripts
(plain badges, fixed-height navigator rows); a new native fixture proves the
shipped CSS loads and navigator rows grow in a fresh profile, so treat that
desktop state as a cached same-version chrome stylesheet: fully quitting and
restarting Zotero after installing the export (or a clean
uninstall/reinstall) should clear it, and this remains unconfirmed on the
user's profile. The user reported a whole-page flash when opening References Center. Two causes
are fixed: the list rebuilt every card on each progressive-loading render
(cards are now reused through content signatures), and the raw-ID placeholder
page rendered before metadata hydration replaced it (unresolved IDs now stay
hidden while a load runs and stream in as they resolve; placeholders appear
only once loading stops).

The user then decided (2026-09-22) to unify the window architecture before
further detail polish. The
[migration plan](../doc/archive/CITATION_CENTER_MIGRATION_PLAN.md) owns the stages;
Stage A is implemented locally: Citations Center opens the owned
`citationCenter.xhtml` chrome window through `citationCenterHost.ts`, its
popups sit in a real `popupset` with native machinery (the HTML-hosted
anonymous-content path remains only as a fallback), and the feedback/location
helpers handle body-less chrome documents. All builders, IDs and inline styles
are unchanged. The user confirmed Stage A visually; Stage C then extracted the
inline styles into `citationCenter.css` (selection/pressed states are now
stylesheet contracts on `aria-current`/`aria-pressed`; only runtime-computed
values stay inline). Validation is in [Unreleased](../CHANGELOG.md#unreleased);
desktop visual parity of the extracted stylesheet is pending the user's
review. Stage D then moved the shared constants into `sharedWindow.css`,
loaded by all three windows; References Center adopted the shared `cc-` class
vocabulary and Citations Center's buttons became self-drawn like the other
windows. The migration plan's stages are all delivered (the Stage B popup
work landed with Stage A; the plan records why no merged card-builder module
was created). An eight-angle review of the migration range then ran; its
confirmed defects are fixed and validated in
[Unreleased](../CHANGELOG.md#unreleased). Review items deliberately deferred, none
of them defects: extracting one shared feature-window opener for the three
windows plus the destination chooser, one shared HTML element factory
replacing the per-module `createElementNS` helpers, stylesheet tint/opacity
variables in `sharedWindow.css`, muted/ellipsis utility classes, and deleting
the uncalled `refreshCitationLibraryPresentation` with its card attributes.
The user then compared the two Centers and approved an alignment round, now
implemented: a shared `cc-primary` main-action emphasis (collecting the
work-action inline styles Stage C had missed in `citationWorkActions.ts`),
one merged chips+actions toolbar row in References Center with the Citations
Center action order, the `DOI:` line format, and a quiet OpenAlex card button
replacing the More…-menu duplicate. A further user review then simplified the toolbars: the In Library filter
relabel, No DOI chip removal (DOI-less works stay under All with their badge),
one unified **Open Citations Map** label for every Map entry, References
Center's single state-driven read button replacing Refresh/Pause/Continue,
and placeholder cards matching the resolved card structure. The user then
specified a two-row toolbar for both Centers, now implemented: row one holds
filter chips plus the paper's own actions (including a new Citations Center
Show in Collection button), row two the three-window navigation (Open
Citations Map / the other Center / Open References Map — the two Map directions
carry distinct names again at the user's request). The Unresolved chip and
both header More… menus are withdrawn, and References Center's read button is
always Refresh/Reload with a running read disabling it. The user then
redesigned the Map into one **Citations & References Map** window per root, now
implemented: entry from either Map button reuses the root's window and
switches its References/Citing mode in place (direction left the reuse key in
`reusablePaperMap`; only Open in New Window duplicates), all controls sit in
one toolbar row (highlighted mode toggle first, search, filter, a Graph/List
dropdown, Fit View, one Refresh Map button, Back with a Back to… history
dropdown, New Window, More Information), the header Pause/Continue controls
are withdrawn with the expansion strip always offering an interrupted base
read's Continue entry, the bottom status bar's phase/counts/legend moved into
the floating More Information panel with only exceptional notices remaining,
and the detail panel floats over the graph only while a paper is selected.
The user's desktop review of that round then replaced the References/Citing
buttons with one dropdown (`[data-map-mode]`), withdrew the Map's loaded-work
search box entirely (match highlighting and search-result buttons went with
it; the focus fallback is now the filter dropdown) and, after the user
rejected the radio-dot column that chrome-document HTML select popups draw
(unstylable from the window) and XUL menulists then doubled their option
text on the desktop, rebuilt all three Map dropdowns as self-drawn buttons
opening native menupopups from the window popupset — the proven
Back-history/location-menu pattern (`dropdown()` helper; select-style
`value` property; command event; same data attributes, so fixtures only
switched from change to command). Do not return these controls to HTML
selects or menulists in this window. The same review hid the Back-to…
chevron until history exists and gave both floating panels (detail, More
Information) a sticky corner ✕ (`.map-panel-close`); Escape closes the
info panel before clearing the detail selection, and the info button shows
aria-pressed while its panel is open. Both panels share one rounded
floating-card geometry (user-requested, then user-tuned: taller cards whose
top reaches the toolbar's underside, 16px right inset, the original 12px
bottom inset, identical size for detail and info),
defined once in `paperMap.css` for aside and `.map-info-panel`; the info
content is grouped under Status / Counts / Legend headings. The next review
moved the cards to a 32px right inset, renamed the Citing mode label to
Citations (`map-citing`, so expansion-strip labels follow), dropped the
Unresolved choice from the Map filter (the `unknown` membership value still
exists internally and remains visible under All; References Center's own
`reference-center-filter-unknown` badge is unchanged) and removed the Map's
Open in New Window button (the `independent` routing option stays for
internal/test use; no Map UI path opens a comparison window now). The
shared geometry exposed a slot bug the user reported (More Information stayed
on top of the detail card); detail and info now share one slot through
`select()` and `toggleInfo()`, latest action wins, and every selection path
(renderer callback, list row, pending reveal) must go through `select()`. The user twice reported mismatched default window sizes: the first
static 1100×760 alignment was insufficient because Citations Center computed
its geometry from prefs/screen and old persisted width/height survived, so
`featureWindowGeometry.ts` now applies one shared computed geometry (90%/88%
of the available screen, 980×720 floor) to Map and References Center on load
and their xhtml width/height persist entries are removed. The user then
asked to delete size memory entirely: the `citationCenterWindow*` and
legacy `citationPaperWindow*` prefs are removed, no window saves dimensions
or maximized state, and every window opens at the computed default; the
sidebar split ratio remains the one remembered layout preference. The
review of that geometry found Map/Reference resized after load, growing
from the top-left corner (off-center, could pass the screen edge), so all
three windows now carry the computed size in their opening features
(`sharedWindowFeatures`) and `centerscreen` centers the final geometry;
screen-position persistence is removed too, and the user explicitly chose
identical stacking over a cascade offset (2026-09-22, option C). Desktop review of the merged Center and its
hosted Map views was the remaining acceptance; the handoff owns where that
stands now. The export these rounds were reviewed from,
`citation-tracker_09242112.xpi`, no longer exists — a build clears
`.scaffold/build/` — and it carried the whole
of 2026-09-24: the Map's sphere model and its citation colour scale, the
straight-then-bowed edge geometry, the popup card on a right-click, the
window's rename to Citation Tracker, one menu order for the four views,
and titles rendered with their markup. One change from that day was built
and then reverted: stacking a year's label under its ring's line rather
than beside it, so the line crosses the digits. The user's "below" named
the drawing layer, which was already right, so the label sits beside its
ring's line as before. It is not pending work.

This export makes
the Map's node card a popup over the graph and retires the stream, on top
of `.scaffold/build/citation-tracker_09241152.xpi`, which adds
the Map's marks (halo, star, legend, Unread Citations
filter), on top of `.scaffold/build/citation-tracker_09241132.xpi`, which centres
small Maps, counts citations without the core paper, renames the right
filter Unread Citations, keeps the marked card and row through Mark as
Read and tells selection, pressed filter and main action apart, on top of
`.scaffold/build/citation-tracker_09241105.xpi`, which withdraws
the frame grip, on top of `.scaffold/build/citation-tracker_09241054.xpi`, which adds the
bare corner symbols, the whole-ring fit and coloured arrowheads, the
frame grip (since withdrawn) and the date angles, the
layout size observer, the
corner icons, the full-height frame and the overlay footers, the
Map stream with the left pane restored, the
Map cards in the left pane, the
block-free Map views, the
ring-bound node drag, the
root-drag pan, the
first information design of the Map (year rings, unlabelled sized nodes), the
switchable Map layouts with the readability rules, the
header-row floor for the left pane, the
ring layout, the
Map region with its corner buttons and fullscreen, the
unpinned paper window, the
Monitoring switch behaviour, the
publication-date order, Check All, the Monitoring
and Unread sidebar filters, the View
dropdown back in the right pane's button row and the complete Map
merge (the four views, the hosted graph, the node card, the retired Map
window and collection maps) on top of
`.scaffold/build/citation-tracker_09231634.xpi`, which added the complete
Center merge, the shared paper block, the button-row location action, the
transient footer notices, the shared pane insets and the paper block's
date · venue line, the four-entry card menu and the regrouped main-window menus and the shared spacing rhythm (merged Recent history, the References pane component, the
pane footers, the detail button row, the read-only Citations View, the
hosted References View, the routing of every References entry point into
the one window, the retirement of the old window and the review fixes) and, from the earlier `citation-tracker_09231157.xpi`, the pane
progress footers, the state-driven Reference read button, inline feedback
placement, free window shrinking with horizontal scroll, the collapsible
left columns and the Map controls column on top of the published 0.19.0; the earlier
`.scaffold/build/citation-tracker_09222347.xpi` includes the merged
Map window, the mode-dropdown/search-withdrawal follow-up with the
button+menupopup dropdowns, the shared opening geometry (pure window features, no
load-time resizeTo, no size or position persistence) and the removal of
window-size memory; the prior export
`.scaffold/build/citation-tracker_09221747.xpi` predates the Map merge.
Exports and disposable test profiles are ignored local files, not Git artifacts;
recreate an installer with `npm run export:local` if absent.

The earlier 64 whole-suite `npm test` failures on this Windows host are
diagnosed and fixed: the production bootstrap fix in `ad6b072` made
`createZoteroAbortController` resolve unconditionally through the `ztoolkit`
global, which privileged test scopes do not define. The adapter now prefers the
scope's own `AbortController` and falls back to `ztoolkit` only when the
sandbox lacks it. `npm test` passes 772/772 and the native relationship suite
passes 37/37 (current counts after the Map merge's stage 5); the manual
production-XPI probe has not been re-run since this adapter change.

Next, the user decided (2026-09-23) that the Map becomes a view of the
Center: a global View dropdown first in the left pane (Citations List,
Citations Map, References List, References Map), both panes following the
view, the graph hosted in the right pane with a redesigned node card, and
the Map window, its history and every cross-window handoff withdrawn,
collection maps included. The decided design and five stages are in
[the Map merge plan](../doc/archive/MAP_MERGE_PLAN.md). The user approved the plan and
asked for stage-by-stage execution with green suites as the gate. All five
stages are done and the plan is frozen: stage 1 (the global View dropdown
with the four names — first in the left pane's header row at the time,
moved back to the first position of the right pane's button row after the
merge at the user's 2026-09-23 decision — both panes following the view,
the sidebar Unread filter and the per-paper view memory withdrawn), stages
2–4 together (`mapPane.ts` built from the surviving parts of the Map window
and hosted by the Center with one session per paper and direction, the node
card written to the decided design) and stage 5 (`paperMapWindow.ts`,
`paperMapRouting.ts`, `relationshipReveal.ts`, the collection map modules,
`paperMap.xhtml`, `paperMap.css`, their fixtures and locale strings deleted;
the `reveal` open intent, the neighbor / reference reveal machinery,
`revealCitationCenter`, the `citationWindowKey` source hint and the
collection menu's Map entry removed; the item menu's Map DOI gate kept as a
local helper in `hooks.ts`; README, product design, roadmap, checklist, the
Map plans' window sections and the document index updated). The native
relationship suite now counts 37 fixtures (the Map-window fixtures went
with the window; the Center-hosted Map fixtures remain).
From the user's first desktop look (2026-09-23) the left pane's second
filter is Monitoring (it read "All (n)") and Unread is back after it, with
Refresh All last; the user asked for a review of what Refresh All refreshes
under the current design (a full citation check of every monitored paper
with available coverage, whichever filter or view is shown, the same check
the automatic pass and Settings > Check Now run, committing baselines and
unread state) and accepted the recommendation to keep that meaning and name
it **Check All**; routing it through the automatic-check runner so the two
entries share timestamps, recovery retries and the summary notification was
offered, not done. The user then chose the Monitoring list's order:
publication date, newest first (undated last, ties by title); the
per-window order snapshot went with it. Switching to Monitoring or Unread
scrolls the selected row to the top (no reorder) and, for a selected paper
the list does not hold, shows the full list with a not-monitored notice in
the left footer instead of the former appended row. The user's desktop
check then found the paper window still pinned its paper first; the focused
paper now keeps its place in the order and is scrolled into view at the top
when the window opens or an entry selects it. Next, the user asked for the
hosted graph's next form and a design first: a bounded Map region under
the paper block, the block kept and following Set as Current Paper, the
region following the left pane's collapse, corner symbol buttons
(fullscreen, exit, back to the paper) and a layout that shows citation
levels. The proposal — with concentric rings by exploration depth instead
of a sphere, in-window fullscreen and Fit View moved into the corner — is
[the Map region plan](../doc/archive/MAP_REGION_PLAN.md); the user accepted it with
the proposed answers to its open questions. Stage 1 is done (the block
above a framed region, the region following the layout with the camera
kept, the corner cluster with Center on Paper, Fit View and in-window
Fullscreen / Exit with Escape, Fit View withdrawn from the button row).
Stage 2 is done too (the ring layout by exploration depth in
`citationGraphLayout.ts`, ring guides and labels in the renderer, the
parent map from the graph's neighbourhoods in `mapPane.ts`); the plan is a
record. From the user's first desktop look (2026-09-23): the left pane's header row
was clipped at the default width — fixed by making the row's measured
natural width the pane's floor. The user also found the ring layout makes a
50-citation graph unreadably small (labels under nodes force a 200-unit
arc per node; Fit shrinks everything; root spokes plus cross-links form a
hairball) and asked for a redesign; the user chose to keep both layouts switchable
(rings by level, or the earlier compact grid) and accepted the readability
rules — radial labels in the rings, membership as node fill, screen-pixel
node and label sizes, faint cross-links and fainter root spokes — now built
(the corner cluster's Layout button; `placeGraphNodes` takes a mode). The
user's next look judged the form fine and the information too thin: the Map
is now version 1 of an information design — no node labels, rings of
publication years, node size by OpenAlex citation count (`cited_by_count`
added to the relationship reads), a green dot for library copies, upstream /
downstream colouring on selection, hover text with the details; the grid
and the layout switch are withdrawn again; the user's first look found the
root could be dragged off the rings' centre, so dragging the root now pans
the canvas, and other nodes off their year ring, so a drag now slides a
node along its ring; the paper block above the region was then withdrawn
(it repeated the list), the region starting level with the left list; then
the Map views' left pane became the core paper's card and the node card in
the list's place — reversed the next day (2026-09-24): the left pane is the
primary sidebar and stays the paper list; the Map's pane is a scrolling
stream (the frame filling the pane, the node card while a
node is selected, the graph card with summary and branches), the wheel
zooming inside the frame and scrolling outside it or with Shift, no
floating card in fullscreen either. The corner cluster is now Fit to View and Fullscreen / Exit as drawn
icons, and every pane footer overlays its pane's bottom instead of taking
a row (user review 2026-09-24). An opening maximized by default was tried
and withdrawn the same day (not the macOS convention); the layout now
observes its own size, the one finding kept from it. Both remaining items were done: the frame's grip
(drag, arrow keys, double-click reset, session only) and date angles on
sparse year rings; the next look settled bare corner symbols, a fit that
includes the rings (the bottom ring had been cut off) and arrowheads in
their edge's colour. The user's desktop look at that version then found
the grip did nothing visible (the frame already fills the pane, so only
an upward drag could act, and the desktop drag itself had never been
checked) and withdrew it (2026-09-24): the frame has no handle, the cards
are reached by scrolling. The user's next look, at a paper with new
citations, found a one-ring Map off-centre (the camera's 400×300 floor
grew from the corner, now around the graph's centre — the entries were
never inconsistent, the graph's size was the difference), the Map's All
count including the core paper (fixed), and the state chain around Mark
as Read wanting: the right filter is now **Unread Citations**, Mark as
Read keeps the card and the paper's sidebar row in place until the user
navigates (retained entries in the list model, a retained key in the
controller), a card's main action takes an accent border instead of the
selection fill, and the Filter dropdown looks pressed while narrowing.
The user then asked for the Map to show unread and monitoring state like
the other surfaces and, after a design round, decided (2026-09-24): white
ring sized by citations, white centre dot for a library copy, a thin outer
halo for a monitored paper (chosen over a green or blue dot so every
colour keeps one meaning; tightened to 3px outside the node's ring and
withdrawn from an unmonitored core paper after the user asked why half the
graph carried a second ring — where nearly every library copy is
monitored, the halo and the dot mark the same nodes, and the user chose to
keep it as the node's own edge over dropping it), a red five-pointed star as the whole node for
an unread citation of a monitored paper in the map (through the map's
edges, `mapNodeStates.ts`), and the core paper as the one filled node in
the paper block's colours; with the
Monitored / New Citation words in the hover text and node card, an Unread
Citations choice in the Citations Map's filter, and a re-draw on read or
monitoring changes. A drawn key of the marks, and the graph's summary
line beside it, were tried inside the frame and withdrawn the same day at
the user's request (both crowded the graph), so a legend stays parked. The
user then retired the Map stream itself (2026-09-24, citing Inciteful):
the pane is the frame alone, nothing scrolls, the wheel zooms everywhere
in it, nothing is drawn over the graph but the corner buttons, and a
edges run from the citing work's centre to a screen-measured gap outside
the referenced work, with an 8px arrowhead whose tip lands there, both
recomputed when the zoom changes the scale (the old graph-unit trims made
the gap grow with the zoom and with the scale a graph fitted at, floated
arrows in open space on a small graph and reversed edges shorter than 41
units). They bow by 12% of the chord, capped at 40px (so up to 20px off the
chord, enough to pass outside a node the year rings put on it — same
month, different year means the same angle): the bow was dropped
first on the ground that a citation graph has no reciprocal pair to part,
and restored when the user asked about three collinear works — the ring
layout makes that routine, and straight edges then overlap, with the far
line appearing to stop at the opaque node it passes under. Node radii are
raised to 6-18px with the dot at 3, the star at 9 and the core paper at 10,
and a node is a **sphere** since the 2026-09-24 rebuild of the whole
symbol vocabulary: body size and body colour are the citation count on a
black-body ramp, the atmosphere is what the work is to you in three
ordered steps (absent, faint for a library copy, bright for monitored), a
red breathing ring system is an unread citation, the core paper is named by
a reticle of four ticks (left unmarked first, then marked because a
crowded centre hid it), a selection repaints nothing but its own edges and the
selected body's contour, and the frame is a fixed dark sky in either
theme. The ring, the centre dot, the monitoring halo and the red star are
all retired. The citation scale starts a third of the way along
its ramp, a measured floor: inferno's own black reads 1.13 against the
Map's sky and the stop above it 1.04, the worst point on the ramp. Titles are rendered rather than printed, through Zotero's own
`renderItemTitle` behind a guard, and a work you hold shows your own
copy's title, which keeps markup OpenAlex has flattened. The
year labels are drawn behind the bodies and sit close beside their own
ring's line at a smaller size; clearing the bodies by distance instead
put them nearly half way to the next ring, where they read as floating; a month dial was declined because a ring's angle is the date's own
only while the ring is sparse. The labels keep an outline of the sky,
since a body at the January angle sat where its ring's year is written.
The body's colour is a sample of matplotlib's inferno by the
same citation count its radius reads (`graphCitationFraction` feeds both,
`graphCitationColor` interpolates `GRAPH_CITATION_COLORS`). The scale's
top is the graph's own highest known count, named on the colour bar, and
its curve is logarithmic; a fixed 0-to-1000 ceiling was tried first and
wasted the range on any graph that did not reach it (user question
2026-09-24). The top comes from the whole scope, so a filter cannot move
it, and a graph with no known count has no scale and no bar. A single
violet wash was tried first and covered too little range; inferno runs
black to bright yellow, and being perceptually uniform it crosses the
selection's orange and blue, which are strokes, and the unread star's
red, which is a star. The core paper, an unread star and a work whose
count is unknown take no scale fill. A colour bar in the frame's
bottom-left shows the scale from 0 to 1000+.
The core paper's own edges are drawn like any other since 2026-09-24,
reversing the earlier call to fade them to 0.08 as repeating a node's
membership: that hid the relation each map is named for, and a References
Map drew none of its thirty-one references. The arrow follows the
citation forward in time since 2026-09-24, leaving the work that was
cited and pointing at the work that cites it, so a Citations Map's arrows
spread out of the core paper and a References Map's flow inward to it;
the edge record keeps its citing-to-referenced orientation and only the
drawing is reversed (`applyEdgeGeometry` passes the referenced point
first). A
right-clicked node opens a **popup card** over the graph behind a scrim
while an ordinary click only selects the node and colours its relations
(user decision 2026-09-24: the map is the point and the card is
secondary, so the details gesture is the right-click, or the context-menu
key, which Gecko delivers as the same event). The
card closes on ×, Escape or a click outside it, that outside click is
consumed by the scrim, and closing keeps the node selected so its
colouring stays readable — both chosen by the user over the pass-through
and clear-on-close alternatives. The graph card is gone: progress is the
footer's progress row, an interrupted root read a footer status with
Continue, and stopped branches a footer count whose controls live on the
owning nodes' cards.
Next: the user's desktop look at
this version, then the remaining ideas (year ticks were folded into the
rings; a statistics strip and hover design are parked). Next: stage 3, the user's desktop acceptance on a real graph (the
region under the block, collapse and divider following, fullscreen and
exit, Center on Paper, Fit View, the rings with a two-hop expansion, a
node dragged off its ring). Desktop review of the merged Center (both entry points,
view switching, the
footer notices' fade, the regrouped main-window menus) stays open alongside
the hosted Map's manual items: the item menu's Map entries' DOI resolution,
switching between the four views, expansion / collapse / Continue in the
strip, dragging, zoom, Fit View, keyboard focus and the node card's Set as
Current Paper on a real graph. Keep
live-network, populated-profile upgrades, theme/scaling and sustained-scale
acceptance open. Do not mark the staged implementation fully accepted from the
synthetic tests. The user's item menu recovered after disabling Inciteful and
restarting; keep its cause unconfirmed and avoid speculative compatibility patches.
PDF retrieval expansion remains withdrawn, and hosted sync remains unvalidated
on two real devices. Neither is part of the next relationship-UI task.

## Scaffold 0.9 release-path verification (2026-09-18)

Record moved from `CODEX_HANDOFF.md` during documentation consolidation; this
preserves the earlier report and is not a new verification run.

#5 is merged and the question it raised is answered. `@supabase/realtime-js`
2.116.0 and `zotero-plugin-scaffold` 0.9.2 are in, and `0.18.1` was published
for the specific purpose of exercising the release path under scaffold 0.9: the
`release.changelog` hook still cuts the notes from `CHANGELOG.md`, and the
published XPI's SHA-512 matches `update.json`. Scaffold 0.9 did not change that
contract.

## Focus acceptance: both gates passed (2026-09-18)

Both acceptance gates in `doc/design/CITATION_WINDOW_FOCUS_DESIGN.md` have passed on
real Windows. Adding a citing work no longer sends the Citation Center behind
the Zotero main window, and a background check no longer raises anything.

Closing the first gate took two attempts. The chooser was fixed early, but the
Center still lost focus after an import finished. The cause was the outcome
notification, the only one of the plugin's four that named no host window.
`Zotero.ProgressWindow` is a window in its own right and an unhosted one can
claim activation. Two instrumented runs showed the Center blurring about 120ms
after that notification appeared and regaining focus almost exactly its 5000ms
lifetime later, bracketing its whole life. It was removed rather than hosted:
import progress now lives on the Add button.

Three earlier diagnoses were wrong, all for one reason: a probe written in an
isolated Zotero test instance was trusted over measurement on the real machine.
That probe reported an unhosted notification never takes focus. The real-machine
timings said otherwise, and they were right. Probe the shipped window or do not
probe at all.

The fix is not the one that document originally proposed. Replacing the
destination dialog with a native anchored menu was implemented and then
reverted: a XUL popup rendered inside the Citation Center's HTML document never
receives Zotero's native popup machinery, so it cannot scroll and a large
collection tree became unreachable. The constraint is now recorded in
`src/modules/nativePopupMenu.ts` and `AGENTS.md`. Removing a window is not a
general remedy; giving a window a real owner is.

What actually fixed it was declaring the chooser `dependent=yes`. Its previous
features, chrome, dialog, centerscreen and resizable, establish no native
ownership, leaving the opener as a JavaScript reference only. This also
confirms the root-cause diagnosis was correct.

Consequence for the deeper question: there is no longer evidence to start
rebuilding the Citation Center window's ownership. Its lack of a native owner
does not cause a problem on this path. Multi-monitor geometry remains untouched
for the same reason.

The second gate is still open. Trigger an automatic check while another
application is focused and confirm that nothing is raised. Until that passes,
the focus problem is not fully resolved.

## Citation Center focus redesign (2026-09-18)

Implements `doc/design/CITATION_WINDOW_FOCUS_DESIGN.md`. The three focus problems were
one design error: the plugin opened a top-level window both for a one-off choice
and for a background event, and the toolkit cannot give either a native parent.
Both windows are removed rather than having their focus steered.

The import destination is chosen through the native anchored menu already used
for Show in Collection, which the audit confirmed is correctly scoped to the
clicking document. A single editable library lists its root and collections
directly; several list the libraries first and open collections on the next
tick, because the first menu is still hiding when the command fires. Selection
re-checks the destination exactly as the confirm button did. The dialog
document, its lifecycle, the chooser registry, its shutdown cleanup and the
dropdown string parsing are removed. The dialog preselected the collection
selected in Zotero; a menu has no preselection.

The new-citations notification is a Zotero progress notification, which does not
activate a window, and names its host window. Aggregation, debounce and viewport
suppression are unchanged. One-click navigation is dropped because the progress
row API has no click action; unread state remains reachable through the Citation
Status column, the collection tree and the paper context menu. The other three
progress notifications also name their host window now. README and CHANGELOG are
updated rather than preserving the old promise, at the user's direction.

Multi-monitor geometry is still measured from the main window's screen. That is
consistent with where the window actually opens, so it is deliberately left
until the ownership question is decided.

Ownership of the Citation Center window itself is unchanged and still has no
native parent. The design sequences measurement before any decision to stop
using the toolkit dialog helper, because the reported symptom is expected to
disappear now that the chooser window is gone.

Validation: 626 Zotero tests passed, up from 609 at the start of this work, plus
lint, typecheck, production build and bundle audit. Real Windows acceptance is
still required and no focus claim is made: confirm the Citation Center stays in
front when adding, and that an automatic check raises nothing while another
application is focused.

## Citation Center feedback and display repairs (2026-09-18)

A systematic review of the reported focus defect found sixteen issues. Thirteen
are fixed and validated; three concern window focus and are deliberately not.

Fixed: Refresh All reported no failures at all; an import outcome was discarded
when its window closed; dismissing an outcome removed it from every window;
failed import records were never pruned and resurfaced indefinitely; an
unresolved load failure was erased by an unrelated background update; a failed
navigation from the sidebar was silent while the same action on a card explained
itself; ordinary interface states were recorded as faults in the Zotero error
console; the library filters never partitioned the list because works without a
usable DOI matched none of them and had no actions; the filter labelled
In Library also matched other local libraries, using the same words as a badge
that means only the target library; settings failures raised a modal on the
Zotero main window; and the import panel moved focus from an asynchronous
progress update without checking that its window held focus.

Not fixed, by design of this round. The Citation Center window has no native
owner other than the Zotero main window, which is now confirmed in code rather
than suspected: the toolkit dialog helper resolves `openDialog` through the
main window and its feature set has no `modal`, `parent` or `dependent` option
at all. Two consequences follow: the new-citations dialog opens from a
background timer with no user interaction, and new-window geometry is measured
from the main window's screen. Options and their costs are recorded in
`doc/archive/CITATION_WINDOW_IMPLEMENTATION_PLAN.md`. Per that document, no focus fix
may be claimed before real Windows reproduction, so none was attempted.

One product decision is open. A citing work's temporal badge depends on how the
view was populated: a live check carries the real check result, while reopening
a window reconstructs it with no baseline flag and no new-work ids. The same
work therefore shows a Baseline badge right after the first check and none after
reopening, and a New Citation badge right after a later check but Unread after
reopening. Making this consistent requires either persisting new-work ids or
dropping the transient badges, which is a product choice, not a defect fix.

Validation: 624 Zotero tests passed, up from 609, plus lint, typecheck,
production build and bundle audit. No sync protocol, storage format or
monitoring semantics changed.

## Test type checking and workflow alignment (2026-09-17)

`test/tsconfig.json` previously declared only `extends`, so it inherited the
root `include` of `src` and `typings`. TypeScript resolves an inherited relative
path against the config that declared it, so `tsc -p test` checked source files
and no test files, and no build or CI step ran `tsc` over `test/` at all. All
102 test files and 17,608 lines were unverified. A deliberate type error
appended to a test file passed both `tsc --noEmit` and `tsc --noEmit -p test`
before the fix and fails after it.

The test project now declares its own `include`, mirroring
`artifacts/local-state-worker/tsconfig.json`. A new `typecheck` script covers
`src` and `test` and replaces the bare `tsc --noEmit` in `build` and
`export:local`. The 46 errors this exposed across 20 files were repaired as
test-side typing defects; no product module changed. `test/pluginInstance.ts` is
the single typed accessor for the running plugin instance and is not collected
by the runner's `**/*.{spec,test}.[jt]s` glob.

Test script names in `package.json` are load-bearing. `zotero-plugin.config.ts`
selects test entry directories from `npm_lifecycle_event`, so
`test:status-centering`, `test:local-state-storage` and `test:local-state-worker`
run different suites despite identical command strings. Renaming one silently
falls back to the default `test` entries instead of failing.

The CI test job ran `npm run test`, which leaves the runner in watch mode: the
generated test page keeps its `Zotero.Utilities.Internal.quit(0)` call behind a
false guard, so Zotero never exits and the job cannot report success. It now
runs `npm test -- --exit-on-finish`, identical to the Release workflow, and sets
the same `GITHUB_TOKEN` as the other jobs. The actual GitHub run history for
that job was not inspected in this round.

The workspace also pins Prettier as the default formatter for every language
covered by `prettier --check .`, fixes `files.eol` to LF, and disables
format-on-save for Fluent and SQL, which Prettier cannot parse and lint:check
therefore cannot guard.

Validation: 609 Zotero tests passed, matching the previously recorded total,
plus lint, typecheck, production build and bundle audit. No product behavior,
sync protocol, storage format or localization string changed.

## Statistics recovery follow-up (2026-09-16)

The local beta.12 candidate now recreates the statistics worker on the next
explicit refresh after transport failure or timeout; validation rejections keep
that worker. Settings subscribe separately to runtime lifecycle and monitoring
projection changes. Runtime replacement clears local/disk values and timestamps,
releases the worker and discards late results. Monitoring changes mark count
results stale, including changes during measurement, without forcing a state
remeasurement. All subscriptions are released on window unload.

Validation: 609 native tests plus lint, types, build and bundle audit passed
(`.scaffold/storage-recovery-verify.log`); 13 scheduler regressions passed
(`.scaffold/storage-recovery-scheduler.log`). Additional isolated checks exercised
actual worker transport error classification and runtime notification separation.
The visible fields, synchronization rules and storage limits are unchanged.

## Storage statistics upgrade (2026-09-16)

Settings refinement: remove the explanatory paragraphs and the entire More Details
section. All Local Data and Cloud Data fields remain, including pressure, free
disk space and all three timestamps. Remove detail-only rendering, localization
and maximum-chunk measurement. Retain complete-component byte summation and
canonical bundle validation; cloud RPC contracts and sync safeguards are unchanged.
Summary-only refinement verification: 605 native tests plus lint, type checking,
build and bundle audit passed (`.scaffold/storage-summary-only-verify.log`).

Local candidate `0.17.0-beta.12` includes the beta.11 navigation simplification
and expands Sync Data with saved-state bytes / 32 MiB, effective monitored item
count, account payload usage,
separate local/disk/cloud timestamps, explicit read-only refresh and dashboard
access. Device snapshot / 25 MiB remains a local estimate, excluding chunks;
account payload is not project database usage. No limits, persistent formats,
merge rules or maintenance policy changed.

Settings use a separate on-demand worker with one version-bound numeric cache.
Commit notifications only mark changed revisions stale; refresh does not save,
sync, or clean up. Runtime replacement and window closure invalidate pending
local results; hosted results are guarded by session/configuration and request
identity. Same-account failed refresh retains the previous cloud result/time.
Directory scans are independently deduplicated and reject changed-state scans.

Validation: 605 native tests, lint, types, build and production bundle audit
passed; 13 scheduler regressions passed. Evidence: `.scaffold/storage-upgrade-verify.log` and
`.scaffold/storage-upgrade-scheduler.log`. Native tests include a 20,000-record
worker measurement with live UI timers, UTF-8 counts, size boundaries,
unchanged-revision caching, runtime replacement and close-during-measurement.
Real settings screenshots in both themes/languages, narrow/scaled layout and
live two-account switching still require user acceptance; this is not a new
cross-device production-readiness claim. No GitHub publication in this round.

## Citation Center navigation simplification (2026-09-16)

Local candidate `0.17.0-beta.11` removes the navigation toolbar from both window
roles, including Back/Forward, Monitoring Overview and Open Paper in New Window.
The history stack and previous-filter return state are removed, while per-paper
reading/filter caches, existing sidebar behavior and Zotero menu entry points
remain. Shell owns all grid rows; a separate normally hidden projection-error
region retains recovery controls and restores reading anchors when it changes.
Import outcomes remain in their own bottom row. This candidate is not published.

Validation: 594 native tests plus lint, types, build and bundle audit passed;
13 scheduler regressions passed. Native coverage verifies absent navigation and
blank top space, sidebar selection, window reuse/reopen, and injected render
failure with independent error display followed by retry/recovery. Logs:
`.scaffold/navigation-removal-verify.log` and
`.scaffold/navigation-removal-scheduler.log`. Real user foreground behavior
remains an acceptance item; no GitHub release is created by this change.

These four were filed in the handoff under the heading "Active hosted
synchronization", which read as a description of the transport and was in
fact a work log. They moved on 2026-09-18.

#### beta.10 publication verified (2026-09-15)

Published prerelease `v0.17.0-beta.10` from `5f6a7495630f38050fd81e0bfacf8deefe976ae5`.
CI run `34975555787` and Release run `34975861100` passed. Windows native
regression passed 594 tests. Linux CI exposed scroll-edge rounding and native
popup-state differences; the release includes the corrected reading anchor and
trusted-popup-event regression assertion.

Downloaded GitHub `citation-tracker.xpi` and verified manifest version, add-on ID,
compatibility, immutable download URL and the SHA-512 in `update-beta.json`.
Published XPI SHA-256: `9be2a99afb718960f76abc8e282e9832f612b6d61cfaa5d5b51b3f3e862adab7`.
Evidence: `.scaffold/baselines/published-beta10/verification.json` and downloaded
assets in that archive. Release notes retain the real-focus, large-library
performance and two-device UI acceptance limitations. Clean-install and upgrade
acceptance of the downloaded package have not been performed in this publication
step. Earlier unpublished-candidate statements below describe historical stages.

#### Citation Center final UI follow-up (2026-09-15)

- The overview alone exposes and executes Refresh All. Paper windows retain
  their full sidebar but only refresh their fixed paper; the command boundary
  rejects batch invocation in paper windows and after close.
- Overview geometry and sidebar ratio define new-window defaults. Paper drag,
  reset and close remain local and cannot overwrite those preferences. Legacy
  paper size preferences are ignored; a live overview supplies current size.
- Native regression now verifies titles, batch-button scope, existing-window
  reuse, three close/reopen cycles, stale paper preference rejection, equal
  opening geometry/ratio, and local drag/reset/close preference isolation.
- Full verify passed 594 tests, lint, types, build and bundle audit:
  `.scaffold/window-final-review-verify.log`. All 13 scheduler scenarios passed:
  `.scaffold/window-final-review-scheduler.log`.
- Cleanup review found per-window unsubscribe, controller cancellation, import
  panel detach and wait resolution on unload. This is code/test evidence, not
  a heap-retention profile or large-library UI performance measurement.
- Real Windows foreground behavior, large-library long-task measurement and
  this UI candidate's two-device monitoring/read-state regression remain open.
  Offline validation remains deferred. No GitHub publication is included.

#### Citation Center multi-window candidate (2026-09-15)

Local **0.17.0-beta.10** continues candidate A with independent paper windows.
User requested continuing after the `structuredClone` repair; native foreground
acceptance is still pending and is not implied by implementation completion.

- Fixed the reported import failure: plugin sandboxes did not expose
  `structuredClone`. Imports now copy their typed metadata, including both
  location/source objects. Legacy item-state migration also copies its arrays
  and item metadata explicitly. Tests run without that global and assert nested
  isolation. Before the repair those tests yielded 584 passes / 5 failures;
  the repaired single-window build passed all 589 tests and is archived at
  `.scaffold/baselines/clone-fix-20260915/`.
- One overview and one paper window per local `(libraryID, itemKey)` coexist.
  Same-DOI items remain distinct. Opening/open/closing sessions are registered
  before native opening; cleanup and failed creation unregister only that session.
  Plain activation preserves the view, unread navigation changes the intended
  filter, and explicit refresh is queued/coalesced separately.
- The overview has Back/Forward and an explicit separate-paper window entry.
  Paper targets are fixed. Both window types open using overview geometry;
  a live overview supplies its current size, and paper-window closure never
  overwrites the overview size. Legacy paper geometry preferences are ignored. Both window
  types now retain the monitored-paper sidebar and resizable divider; paper
  sidebar clicks open/reuse the destination paper window, preserving the source.
  Both use the overview width defaults/minimum. History and
  reading positions are bounded to 50 entries; full result caches to 8 papers.
  Returning to a paper rebases against current item state and result versions.
- Equivalent single-paper UI refreshes share a task and progress. Each window
  owns its subscription; cancelling one does not abort another's work. The last
  cancellation signals the underlying task without releasing its transaction
  reservation early. Background and batch-check intentions still use the existing
  coordinator; batch refresh remains a separate operation with its own scope.
  Queued refreshes show a waiting state before execution starts.
- Reliable consumers wait for completion/close/restore signals instead of adding
  per-window polling. Minimized windows defer delivery; side-by-side windows
  update independently. Window view errors are local, with shared projection
  health still visible. Add-on shutdown closes all registered centers.
- Notifications are suppressed only when the exact paper's requested citing
  works are already in the focused center's rendered viewport. A different,
  inactive, minimized or not-yet-rendered window does not suppress them.
  One-target notifications open the paper; multi-target notifications open the
  overview's Unread view. Display never marks citations read.
- Removed the unused `showCitingWorksDialog` entry that guessed the first item
  sharing a seed. No transport, snapshot schema, or worker redesign is included.

Validation logs: `.scaffold/window-b-final-verify.log` (full verify) and
`.scaffold/window-b-scheduler.log` (existing scheduler suite). Final validation
passed **594 tests**, lint, TypeScript, production build/audit, and all **13**
scheduler regression scenarios. The native suite
includes overview + two same-DOI item windows, duplicate open, history, close /
reopen, original resize/reading-anchor tests, and shared-check cancellation with
real coordinator reservations. The latest candidate still needs user validation
of add-to-collection foreground order, real multi-window reading, and existing
two-device synchronization. No GitHub release has been published.

#### Citation Center candidate A (2026-09-15)

Local **0.17.0-beta.9** implements the single-window portion of
`doc/archive/CITATION_WINDOW_IMPLEMENTATION_PLAN.md`. The pre-change source, binary diff,
HEAD and beta.8 XPI are preserved under
`.scaffold/baselines/citation-window-20260915-160618/`.

- The destination chooser belongs to its invoking window and resolves on unload;
  source-window close cancels it. Center action errors stay in that document.
  Explicit navigation still activates Zotero, with current target validation and
  a source-window error when the destination disappeared. Its label names where
  the item is: Show in Library, Show in Collection, or a Show in Collections or
  Locations menu when it sits in several places.
- Imports have process-owned outcomes and progress, independent of result cards.
  Progress appears on the button that started the import, which relabels in
  place. A repaint resets that label, but the operation itself continues and a
  repeated click is deduplicated by library, DOI and collection rather than
  starting a second import. There is no outcome panel and no filing retry; both
  were removed on 2026-09-18 with the notification that carried them.
  Equivalent in-flight destinations share an operation; DOI import progress is
  shared and listener errors are isolated. Native filing is serialized per item
  and rechecks existence, library and editability. Shutdown guards stop later
  stages while retaining already-saved metadata in partial results.
- Each paper retains filter, batch limit and reading anchors in the current
  session. Unchanged cards are retained; result versions and render generations
  guard asynchronous updates. Read status is rebased from current item state.
  Refresh failures retain existing content. An unmonitored current paper remains
  readable without entering the monitored total or Refresh All scope; unavailable
  targets and stale result versions disable old write controls.
- One shared library index observer invalidates immediately and coalesces view
  notifications. These notifications do not request monitoring reconciliation.
- This candidate still has the existing single center window. Registry, independent
  paper windows, overview history and multi-window notification/task ownership are
  stage 4 work; do not describe beta.9 as implementing multi-window support.

Validation: full `npm.cmd run verify` passed **587 tests**, lint, TypeScript,
production build and bundle audit; all **13 scheduler regression scenarios**
passed. Records: `.scaffold/window-beta9-verify.log` and
`.scaffold/window-candidate-a-scheduler.log`. The preserved candidate is
`.scaffold/baselines/citation-window-a-beta9/citation-tracker-0.17.0-beta.9.xpi`;
installation exports follow `.scaffold/build/citation-tracker_MMDDHHmm.xpi`.
Native automated tests exercise
chooser opener/cancellation, outcome survival and retry, >50-item reading anchors,
and existing cold startup/disable-enable boundaries. Actual Windows foreground
order after adding/cancelling remains a user acceptance gate, not something proved
by the opener assertion. First validate candidate A in that scenario before
opening the multi-window delivery gate. No Supabase protocol or state format
change and no GitHub publication is part of this candidate.

The clean v2 Supabase baseline defines authenticated per-user accounts,
devices, immutable citation chunks, and snapshots; RLS read isolation; guarded
`SECURITY DEFINER` RPC writes; revision/generation conflict rejection;
size/envelope/hash validation; and Realtime publication.

The baseline also exposes authenticated, read-only contract-check and storage-
summary RPCs. The settings pane runs the contract check after sign-in and on
demand. Schema v2, RLS, guarded writes, Realtime, and device management define
core readiness; cloud-data summary and retired-device maintenance are reported
as optional capabilities. Existing v2 projects apply numbered migrations
through `202608310007_serialize_storage_maintenance.sql`. A missing
storage-summary RPC must not make normal guarded synchronization appear broken.
`supabase/tests/v2_upgrade_readiness.sql` is the read-only SQL Editor report for
new or upgraded v2 projects; it checks latest migration outcomes and privileges
without aborting when an RPC is absent. PostgREST cache freshness remains a
manual boundary because PostgreSQL cannot inspect another process's memory.
Migration 006 restores authenticated-only execution when an out-of-order 005
created the contract-check function with PostgreSQL's default PUBLIC grant.
Migration 007 serializes optional storage maintenance with guarded chunk and
snapshot writes by locking the same authenticated account row.

The Zotero client provides email/password sign-in, protected refresh-token
storage, startup restoration, device registration, guarded upload/download,
account-lineage adoption, deterministic merge, payload hash verification, and
bounded revision-conflict retry. Manual and automatic modes use the same hosted
transaction. Automatic mode offers an explicit real-time choice plus fixed
1/5/10/15-minute choices. Only real-time mode requests immediate uploads after
local mutations and subscribes to authenticated Supabase Realtime snapshot
invalidations for immediate guarded remote catch-up. It displays connection
state and retains a 15-minute disconnect fallback. The revised Realtime path
has passed Windows-to-Windows bidirectional and restart smoke tests. The
remaining failure matrix and deferred macOS/Windows matrix are release gates.

## Version-by-version synchronization notes, 0.16.47 to 0.16.54

These were filed in the handoff under "Final synchronization architecture",
where they read as invariants and were in fact a per-version history.
`CHANGELOG.md` has no sections for 0.16.28 through 0.16.54, so this is the
only record of what those versions did. It is kept for that reason.

- Version 0.16.47 performs one bounded, per-installation coverage bootstrap
  inside that same hosted transaction. It reads only valid local coverage still
  bound to the item's current DOI, waits until all hosted snapshots are merged,
  and fills only canonical paths that remain absent. Existing canonical
  coverage is never overwritten. All inserted paths share one new Lamport
  sequence, and the machine-local completion marker is verified only after the
  complete transaction succeeds. No legacy transport or schema reader is
  involved.
- Version 0.16.48 gives every hosted transaction boundary a safe structured
  operation label. An invalid snapshot-write response triggers one
  authenticated reread of the current device row; the transaction succeeds
  only when the returned device, lineage, generation, timestamp, canonical
  payload, and SHA-256 hash exactly match the attempted write. A missing or
  mismatched row remains a hosted-response verification failure, and the
  coverage-bootstrap completion marker stays pending. Hosted-response and
  local-application verification now have separate user-facing reasons.
- Version 0.16.49 keeps the current schema-v2 document model strict while an
  explicit input-boundary adapter reads the exact earlier v2 encoding that
  omitted `coverageRecords`. Historical text, JSON, hash, envelope, and row
  metadata remain fully verified. Each upgraded device rewrites only its own
  historical row in current canonical form; no cloud row is deleted and no
  database migration is needed. Snapshot-write confirmation additionally
  verifies revision and app version, operation wrappers retain their original
  error cause, and hosted-data, rejected-request, and unverified-write failures
  have distinct recovery reasons. A failed manual pass no longer waits on a
  second device-list network request, while the current device version is
  rendered from the installed package.
- Version 0.16.50 removes the startup race between Citation Status registration
  and Zotero's native item tree. Startup hydrates complete monitored-item data
  before DOI-dependent observers, registers core menus before optional UI
  integrations, and waits for the main `itemsView` load boundary before using
  `ItemTreeManager.registerColumn()`. Registration is process-idempotent,
  retryable on a later main-window load, and invalidated during shutdown. The
  deprecated `defaultIn` option is removed; optional collection-reminder,
  notification, and background-promise failures are logged without preventing
  the remaining plugin surface from starting.
- Version 0.16.51 applies the same lifecycle discipline to native collection-
  tree reminders. A main window whose React collection tree is not ready at
  the window hook remains registered through a DOM-mount observer and attaches
  the badge decorator once both `collectionsView` and `collection-tree` exist.
  Repeated window hooks coalesce, while unload and shutdown cancel pending
  observers and detach active decorations without polling or fixed delays.
- Version 0.16.52 replaces those two independent readiness controllers with a
  process-level `RuntimeLifecycle` and one queued `MainWindowUiLifecycle`.
  Startup is idempotent and transactional; each initialized process service
  registers one reverse-order cleanup, optional UI surfaces are isolated, and
  shutdown invalidates late hosted-session work before it can restart
  Realtime. Per-window Citation Status styles and collection-tree decoration
  wait on Zotero's native `itemsView.waitForLoad()` and
  `collectionsView.waitForLoad()` boundaries. The only remaining DOM observer
  decorates virtualized collection rows after that boundary; it is not used as
  a startup-readiness substitute.
- Version 0.16.52 also makes Citation Center the sole owner of its open session,
  closes it at plugin shutdown, and subscribes before reading the current
  citation state. The settings pane observes the process-owned hosted session
  rather than repeating session restoration. Monitoring and hosted commits
  publish one typed UI invalidation, which is now the sole projection path for
  Citation Status and collection reminders. Source-aware item-menu logic hides
  the redundant direct Monitor command for papers monitored through a
  collection while preserving independent removal of an existing direct rule.
- Version 0.16.53 fixes a bootstrap-sandbox regression in that lifecycle
  consolidation. `AbortController` is not constructed while modules are being
  evaluated and is no longer assumed to be a sandbox global. Process and
  per-window lifecycles receive one lazy factory that resolves the constructor
  from Zotero's main-window global through the toolkit at the moment startup or
  attachment begins. This retains the transactional architecture without a
  delay, retry loop, or special-case startup patch.
- Version 0.16.54 closes the follow-up ownership gaps. Runtime stop calls join
  one cleanup operation and await generation-owned tasks; process services use
  a restartable start-stop-start contract. Hosted sync operations are joined
  during shutdown and check their process generation after every hosted
  boundary and before local apply or later writes. Main-window attachment now
  treats the status column and collection reminder as one atomic capability,
  rolls back partial failure, and remains retryable. Menu registration rolls
  back partial success, notification dialogs are explicitly closed, preference
  pane registration is generation-owned, and the local DOI index can restart
  after disposal.

## Supabase v2 project rebuild (2026-08-30)

On 2026-08-30 the disposable Supabase test project was rebuilt from
`supabase/baselines/citation_tracker_sync_v2.sql`. Two Windows installations
using the same XPI produced distinct schema-2 snapshot rows and passed
bidirectional synchronization. Monitoring/citation mutations,
manual/interval/Realtime synchronization, Developer Tools import/export,
logical-clock observation, immutable citation chunks, exact payload hashing,
hosted merge, and local apply/rollback all use this single v2 path.

## Windows lifecycle and migration integrity, beta.5 (2026-09-07)

On 2026-09-07, the user reported that beta.5 starts normally in the daily
Windows 11 / Zotero 10.0.1 profile and that both Zotero restart and add-on
disable/re-enable complete without an observed plugin failure. The supplied
post-startup log omits the former `_resetColumns`, generic undefined startup,
and oversized business-preference warnings. Read-only inspection then verified
all seven current and migration-backup components against their recorded byte
lengths and SHA-256 hashes, confirmed byte-for-byte source equivalence, found
the seven legacy business preferences absent, and found migration marker 1.
Treat this as a Windows lifecycle and migration-integrity pass; macOS migration
and the Supabase two-device matrix remain separate gates.

## Test totals at the beta.5 candidate

The default isolated Zotero suite now passes all 490 tests in the working tree
for the 0.17.0-beta.5 candidate (beta.4 had 430 at release). This includes the local-state
schema, native generation IO, transaction store, production worker protocol,
independent migration backup, one-time importer, capacity rejection,
two-generation retention/recovery, serialized business mutations, and owned
runtime lifecycle, plus the caller-owned snapshot and canonical normalization regressions.
Seven follow-up tests cover both stale-apply boundaries, fresh-state retry,
shared retry exhaustion, no upload after genuine apply failure, and recovery
classification. These use the production queue/apply functions with an isolated
runtime fixture and hosted-client stubs; they do not replace real-device sync
validation.

## Existing-v2 readiness report (2026-09-14)

The 2026-09-14 real existing-v2
readiness report passed every database row, including migration 007's storage
maintenance serialization check. Its PostgREST cache row remains manual by
design; the user subsequently supplied a passing Windows client configuration
result and a connected Realtime status.

## Startup column failure: root cause and fix (2026-09-06)

Follow-up startup tracing identified the concrete Zotero 10.0.1 failure:
the main CollectionViewItemTree mounts a placeholder before initial collection
selection, resolving its first waitForLoad while its internal table is absent.
Citation Status registration then broadcasts itemtree refresh to that same
instance and native _resetColumns fails. Suppressing only that first register
call removes the error; restoring it reproduces it. The production readiness
path now waits sequentially for collectionsView.waitForLoad and then
itemsView.waitForLoad, with cancellation, closed-window and view-identity
checks. Two isolated cold-start runs passed the target-error checks and real
second-main-window open/repeated-hook/close checks. Nine deterministic readiness
tests cover sequential loading, cancellation, closure, replacement and load
failure. Historical full-suite results were 420 passing and one failing visual
audit, now moved out of default testing at the user's request. Installed and workspace scripts
matched exactly before this fix;
deprecated-field warnings arise from Zotero check hooks on omitted optional
fields, not old plugin arguments. See `artifacts/startup-columns/FINDINGS.md`.
All temporary bootstrap probes and trace-export hooks were removed afterward.

## Startup regression revalidation (2026-09-06)

2026-09-06 startup regression revalidation on installed Zotero 10.0.1 captured
`_resetColumns / this.tree is undefined` at native `itemTree.js:2941`, including
a fresh-process console snapshot taken before any test body ran. The fix above
addresses this reproduced startup path. A subsequent user-profile log with the
fixed plugin active contains no _resetColumns / this.tree-is-undefined error;
the installed script matches the fixed production build. A separate uncaught
exception: undefined was subsequently traced to a rejected Promise allocated
inside native plugins.js:540 registerSources during registerLocales, before
plugin startup. It persists with no product startup and one-line Fluent files,
disappears without FTL files and returns when they are restored. Follow-up DOM
auditing found four missing native browser-window-{minimize,maximize,
restore-down,close}-button translations in zoteroPane.xhtml: their definitions
are bundled in browser/browser.ftl but the document does not load that resource.
Adding only that resource in an isolated early probe resolves all four keys
and removes the rejection; withdrawing it reproduces the error. See
`artifacts/undefined-startup/DOM_ROOT_CAUSE.md`. The original allocation stack
identified the language-source-change trigger; it did not prove source
registration itself failed. The Windows Zotero 10 compatibility workaround now
adds the native browser/browser.ftl document link through
MozXULElement.insertFTLIfNeeded during bootstrap scope loading (before automatic
plugin locale registration) and onMainWindowLoad. It only targets the main
window with the affected native controls and no existing resource link. The
native dependency stays until document closure, including plugin disable, to
avoid recreating missing translations when plugin locales are unregistered.
Cold startup, a real second main window, and actual AddonManager disable/enable
pass in isolated Zotero 10.0.1 on Windows. The separate strict visual-centering
audit is now opt-in; it does not run in the default suite. On 2026-09-06 the
user's new daily-profile startup screenshot showed neither target error, and
the installed XPI SHA-256 matched the 20260906-125432 local export exactly.
This verifies that observed startup on Windows Zotero 10.0.1; other Zotero/OS
versions remain unverified. See
`artifacts/undefined-startup/FIX_VALIDATION.md`.
The beta.4 Linux CI host (Zotero 10.0.2-beta.7+a5b4b4d20) records a generic
undefined startup exception. Its cause has not been traced; do not claim the
Windows workaround fixes it. Column-error assertions remain cross-platform,
while localization-error assertions follow the Windows Zotero 10 patch scope.
See `artifacts/startup-columns/ORIGINAL_OBSERVATION.md` for the original observation and
`artifacts/startup-columns/FIX_VALIDATION.md` for the final validation scope.

## Validation status

Local **0.17.0-beta.8** (2026-09-15) implements the multi-item citation repair
in `doc/archive/MULTI_ITEM_CITATION_REPAIR_PLAN.md`. Local citation schema v2 uses
`libraryID:itemKey`, with independent read/history state and result caches for
items sharing an OpenAlex seed. Canonical hosted v2 and its guarded transaction
are unchanged. Same-item collection memberships still share one item history.

Startup uses the existing local-state worker to prepare the conversion. It
verifies a retained component backup under
`citation-tracker/local-state-v1/item-citation-v2-backups/<source-generation>/`
before publishing a new generation. Bound v1/canonical disagreement aborts;
unbound legacy history remains local and is retained across remote application.
An existing canonical state sets a persistent recovery gate. Automatic sync and
citation writes/checks pause until a complete manual Sync Now succeeds. The
button is available even in automatic mode while this gate is set. Failed sync,
stale session and stale local-runtime callbacks cannot intentionally release it.
Do not manually clear recovery preferences or directly downgrade to a v1-only
binary against migrated storage. Backups are retained for explicit recovery.

Validation: `npm run verify` passed **578 isolated native Zotero tests**, lint,
TypeScript, production build and legacy-runtime audit. The separate VM script
passed **13 scheduler/Realtime scenarios**. Tests include same-seed independent
local/canonical paths, read state, target caches, old DOI results, pure migration,
real worker conversion, backup/disk failures, unbound retention and recovery
publication/session/runtime guards. A read-only conversion probe of Computer A's
saved revision 762 produced 200 item histories with unchanged canonical bytes;
it did not write the real profile. Logs are ignored `.scaffold/multi-item-*`.

This remains a local, unpublished candidate. On 2026-09-15, screenshots confirmed
successful manual synchronization on both Windows devices running beta.8. The
user then reported successful automatic synchronization; the latest captured
sessions contain three completed automatic runs on Computer A and four on
Computer B, without the previous multi-item apply failure in those runs.

The user also confirmed startup catch-up after an offline receiving application:
both Zotero applications were fully closed; one was opened, an item's state was
changed and synchronization completed; only then was the other Zotero opened,
and it received the change correctly. Record this as **passed: updates missed
while Zotero is closed are recovered on startup**. It does not exercise local
edits without network access, reconnecting a running process, or interrupting
an in-flight transaction. Those network-interruption tests remain deferred.
Independent read state for duplicate items remains automated-test coverage only;
power-loss and macOS gates remain open. Earlier beta.7 observations and release
records below are historical context, not beta.8 validation.

Candidate: `.scaffold/build/citation-tracker-0.17.0-beta.8-20260915-153416.xpi`.
Verified manifest version `0.17.0-beta.8` and unchanged permanent add-on ID;
SHA-256 `bfac81fa912877b528dce6cfeb713e06da9c4c2492eb0fa71b8bf166d338b6dd`.

2026-09-15 follow-up: the user reports automatic synchronization does not work
with beta.7 on either Windows device. Treat the candidate as failing real-device
validation. New Computer A logs show committed local revisions 761 and 762 but no
hosted transaction during the captured interval; the Computer B file has an
empty debug-output section. Read-only inspection of Computer A's saved recovery
preference found `action-required` / `verification-failed`, which suppresses
automatic scheduling by design. The original verification exception is absent
from these captures.

Computer A's current canonical snapshot contains two OpenAlex seed IDs each bound
to two Zotero paths. An isolated probe of production `buildSyncApplyStatePlan`
reproduces `SyncApplyError` for each pair when both paths resolve. This guard
already exists in published beta.6. The manual Computer A capture saved at 14:59:21
now confirms this failure in the live library: run `mu295t4n-1`, attempt 1,
`apply-plan-start` at 4337 ms, then `SyncApplyError` at 4741 ms:
`Multiple Zotero papers use W1234567890; active local state cannot represent both safely.`
The failure occurs during apply-plan construction, before applying that plan.
Local citation state permits only one `zoteroItem` per seed, whereas canonical
state is keyed by Zotero path. Do not bypass the guard, choose a representative
silently, delete canonical records, or clear recovery unconditionally. The
beta.8 implementation above addresses this model limitation; observed manual,
automatic and startup catch-up results are recorded above.
No further manual reproduction is needed to establish this failure. Raw logs/profile data and the
read-only probe remain outside versioned artifacts.

The final reviewed repair baseline is `doc/archive/MULTI_ITEM_CITATION_REPAIR_PLAN.md`.
It specifies item-keyed local citation state, explicit item identity in commands,
target-scoped caches, lossless migration, unchanged guarded canonical v2 where
verified, and coordinated two-device deployment. Implementation is now present
in beta.8; limit real-device claims to the scenarios recorded above and do not
claim downgrade compatibility.
Its final review adds item-level batch deduplication, migration recovery gating,
preservation of unbound legacy history across remote apply, latest-state merge
after network waits, target-scoped cache queues, and same-item/multiple-collection
regressions. Existing per-item check serialization and collection membership
semantics remain intact. Implementation starts with anonymous failing fixtures.

Local **0.17.0-beta.7** (2026-09-15) implements the state-projection upgrade
reviewed in `doc/archive/STATE_PROJECTION_REVIEW_BETA6.md`. This is an unpublished local
candidate, separate from the published beta.6 below. Canonical rule reads follow
committed components and runtime epochs; effective-index candidates publish
only after successful construction. One process coordinator owns monitoring
projection and check admission outside file transactions. Independent UI
consumers retain asynchronous work and coalesced targets, with bounded retry
and visible manual recovery in Citation Center. Unavailable Zotero objects
preserve their rules and stop incomplete projection/check pruning.

The upgrade preserves the two Worker responsibilities, guarded Supabase v2
transaction, merge semantics, hosted scheduling, storage format and capacity.
It does not add a crash-durable check outbox or asynchronous Zotero-object index
builder. Per-process retry guarantees must not be described as crash recovery
or a measured improvement in worst-case UI latency.

Automated candidate validation: **563 native tests**, all **13 VM scheduler
scenarios**, build, TypeScript, lint and production-bundle audit passed. Evidence
is under ignored `.scaffold/projection-beta7-verify.log` and subsequent final
verification logs. The baseline defects were reproduced before the fixes.
Real two-device normal operation and mark-read/close/mode-switch UI response
have not been tested on this candidate. Offline validation remains deferred;
the macOS/Windows and crash/failure release gates remain open. Next: install the
same timestamped beta.7 candidate on both Windows devices and validate those
normal-operation/UI cases, without a sync-speed target.

Local candidate: `.scaffold/build/citation-tracker-0.17.0-beta.7-20260915-144610.xpi`,
253,911 bytes, SHA-256
`67580d35d7b846308591cc04662459fc2917b86dee36e99de7ff6c2361c61e05`.
Manifest version and permanent add-on ID were verified. Final `npm run verify`
exited 0; `.scaffold/projection-beta7-final.log` records all 563 native passes.
No installation, GitHub push, tag or release was performed. Historical named
local XPIs were restored from `.scaffold/baselines/projection-upgrade/` after
the build cleaned its output directory.

Published **0.17.0-beta.6** consolidates the local beta.6 through
beta.14 development rounds below. GitHub previously published only beta.5;
historical local test labels are retained and are not published release numbers.
Users running local beta.7 or later must manually install this release package.
The user reports normal synchronization after the final restart fix. Offline
recovery remains explicitly deferred, and the full macOS/Windows failure matrix
has not passed; hosted synchronization remains a preview. No Supabase schema
change or local capacity expansion is included in this release.

Publication validation on 2026-09-14: 549 native tests and 13 VM scheduler
scenarios passed, along with lint, build, TypeScript and production bundle audit.
The initial native reporter summary said 548 passed / 1 failed without a failed
case; an instrumented complete rerun passed 549 with the same passed case names
and no captured failure events. This reporter inconsistency remains unexplained;
it is not counted as a product fix. Logs are retained under ignored `.scaffold/`.

GitHub publication succeeded for commit `b9c552c` and tag `v0.17.0-beta.6`:
Release run `34824810984` and main CI run `34824810855` both passed. Release
`388257011` is a non-draft prerelease. Downloaded XPI: 251,118 bytes, SHA-256
`8d84e60ace5d868d7501cd6372c09193f56e89f9d0f7b5d79788f9e26b4604ea`.
Its manifest version and permanent add-on ID were verified; the floating
`release/update-beta.json` points to the beta.6 XPI. The repository remains
private, so distribution requires repository access and manual installation.

Local beta.14 fixes restart after interrupted local pointer publication. Once
the current committed generation is fully verified, optional orphan cleanup
failures (including missing, damaged or differently related backup pointers)
preserve candidates and cannot block startup. Diagnostic failures are isolated.
Current validation and explicit consent for damaged-current rollback remain
unchanged; uncommitted candidates are never promoted. Subsequent normal writes
and reopening are covered. No merge, cloud protocol or capacity changes.

The pre-fix targeted regression reproduced failure before pointer replacement;
post-fix **549 native tests**, build, TypeScript, lint and production audit
passed on 2026-09-14. All **13 VM scheduler scenarios** also passed. See
`artifacts/sync-reliability-review/RESTART_RECOVERY.md` for injection boundaries;
these are not actual power-loss tests. Verified beta.14 XPI: 251,119 bytes,
SHA-256 `a7cb3667a2f516584e625506349fbbf24636f23e3327756617fb033a4564a99f`,
at `.scaffold/build/citation-tracker-0.17.0-beta.14.xpi`. Previous packages were
preserved/restored from `.scaffold/baselines/restart-beta13/`. Not installed or
published by the agent at that stage; the user subsequently reported normal
synchronization. This does not establish failure-matrix completion.

Post-beta.13 validation on 2026-09-14 adds four uncertain snapshot-write tests:
server committed/not committed crossed with newer local edit/no edit while
the response is lost. A serialized fake server checks expected revisions across
fresh workflow instances; actual transaction merging preserves newer local
targets, converges a simulated receiver and avoids duplicate no-change writes.
An additional scheduler scenario verifies recovery after failure with a pending
new request. **545 native tests** and **13 VM scheduler scenarios** passed,
with build, TypeScript, lint and production audit. No runtime or version change;
original beta.13 XPI restored after build validation. See
`artifacts/sync-reliability-review/UNCERTAIN_WRITE.md` for simulation boundaries.
The user reports normal beta.13 synchronization. Real-device offline recovery
is explicitly deferred, not passed; real process-crash recovery remains pending.

Local beta.13 fixes the two prioritized scheduler reliability findings. Status
listeners in automatic and Realtime synchronization are independently isolated,
including logging failures. Automatic start notification is inside try/finally.
Each run captures scheduler lifecycle and hosted session ownership; stale
success/failure cannot publish success timestamps or overwrite recovery state.
The running slot stays exclusive and new lifecycle timers/pending work survive
old-run completion. Merge, protocol, batch size and retry budgets are unchanged.

`npm run verify` passed **541 isolated native tests**, lint, TypeScript and the
production audit on 2026-09-14 at 16:49 JST. An additional 12 deterministic VM
scenarios execute complete scheduler/Realtime modules with injected boundaries;
see `artifacts/sync-reliability-review/README.md` for scope and limitations.
Verified `.scaffold/build/citation-tracker-0.17.0-beta.13.xpi`: 251,094 bytes,
SHA-256 `f2e79ac6b279feb1fb26ba57fce1b6a74f8f20a639bc4c5d0cd4f8a655a4d883`.
Previous versioned packages are preserved/restored from the ignored
`.scaffold/baselines/reliability-beta12/` directory. No installation, commit,
push or release was performed. Next: real-device reliability checks and the
uncertain-write/restart matrix; performance rewrites remain deferred.

Local beta.12 adds scale diagnostics from the cached effective monitoring list
and existing canonical manifest metadata, plus synchronous phase timings for
local export, token checks, coverage bootstrap, outbound preparation and apply
planning. Storage mutator elapsed time is separated from preparation. It keeps
beta.11's All count and does not change merge, retry, scheduling or batch size.
The diagnostic parser retains the new count fields. See
`artifacts/sync-stage01/SCALE_BASELINE.md` for exact count semantics, limitations,
synthetic Node scaling results and the fixed-data two-device procedure.

The isolated native suite passed **540 tests** on rerun on 2026-09-14. The first
run reported 539 passed/one failed without a failure-detail event; enhanced
reporter capture did not reproduce it. No identified business failure was
suppressed or test assertion removed. Lint passed. Real-device beta.12 baseline
capture remains pending; stage 2 local-conflict rebase in the latest user-facing
sequence (stage 3 in the original implementation plan) is not implemented yet.
Production build, TypeScript and bundle audit passed at 16:29 JST. Verified XPI:
`.scaffold/build/citation-tracker-0.17.0-beta.12.xpi`, 250,991 bytes, SHA-256
`cff849258e09322b471cace08af1549807ac1cd6dd20def5f76aec8d512c7cbe`.
The previous versioned packages were restored from the ignored beta.11 baseline
directory. No install, commit, push or release was performed.

Local beta.11 changes only the Citation Center sidebar All label to include the
effective monitored-item count. It uses the cached, identity-deduplicated
monitoring snapshot, includes recursive collection members and unavailable
coverage items, and excludes unmonitored focused papers. The existing sidebar
coverage filter is unchanged, so the total can exceed visible sidebar rows.
The label refreshes through the existing sidebar invalidation path, including
while Unread is selected. No synchronization behavior changed in beta.11.
Build, TypeScript and production audit passed on 2026-09-14; the prior 538-test
full-suite result below belongs to beta.10, not a new beta.11 test run.

The user clarified that early fast sync tests monitored far fewer papers.
Historical 3–5 second observations therefore are not controlled version
comparisons. Current full-bundle validation/merge and background local writes
scale with the monitored data; larger work also widens the conflict window.
The beta.10 logs still establish 21 sequential chunk batches and one two-retry
16.948-second run. See `doc/archive/SYNC_BETA10_DEVICE_LOG_REVIEW.md`; separate scale,
version and concurrent-operation effects before attributing regressions.

Local beta.10 implements referenced-only chunk reads. All retained device
snapshots contribute references, including retired-device history. Requests use
at most eight hashes per sequential batch, validate exact response membership,
identity and reference metadata, and retain both payload forms and hash checks.
The existing 2 MiB text bound is checked before another parse. Missing/truncated
responses trigger one complete baseline reread; persistent incompleteness stops
before local apply. Cancellation is checked around each batch. Unobserved
outgoing chunks still use the guarded idempotent upload; no local cache is used
as proof of server existence. No database, merge, scheduling or capacity change
is included. There is no new cross-attempt cache or aggregate-memory guarantee.

`npm run verify` passed lint, **538 isolated Zotero tests**, TypeScript and the
production audit on 2026-09-14 (build at 15:59 JST). A synthetic 198-stored/eight-
referenced-chunk case retrieves eight rows and produces exactly the full-read
merge result. It is not a measurement of the user's real reference ratio or
end-to-end improvement. See `artifacts/sync-stage01/SELECTIVE_READS.md`.
The local XPI `.scaffold/build/citation-tracker-0.17.0-beta.10.xpi` is 250,669
bytes, SHA-256 `33fb049f0c01ec437e0a8098de8da952958ec35dd8a131dcf6e2272f4810da18`;
the manifest ID/version and both worker assets were inspected. It is neither
installed by the agent nor published. Pre-change beta.9 source and XPI are saved
under `.scaffold/baselines/sync-stage2-20260914-155045/`; the original versioned
beta.9 link was restored from that backup after final build validation.
Next: measure `referencedChunkCount`, `chunkReadBatches`, read time and local
application on both devices, then reduce repeated merge/state preparation while
retaining the separately required local-conflict rebase work.

The user's subsequent beta.9 debug exports confirm both Computer A and Computer B
run beta.9 on Windows/Zotero 10.0.2. Six completed rounds show no retries or
transaction failures. Verified snapshot hashes pair two Computer A uploads with
Computer B applications. Worker compute takes 1,744–3,542 ms, chunk read/validation
752–1,287 ms, and post-merge preparation 450–916 ms; queue waits are negligible.
One confirmed no-change round still takes 3,872 ms. This establishes a small
real-device baseline, not a complete failure matrix or a measured UI-visible
single-trip time. Download scope and repeated computation remain priorities;
local-retry optimization alone cannot explain/fix this sample. Details and
measurement limitations: `doc/archive/SYNC_BETA9_DEVICE_LOG_REVIEW.md`.
The offline trace parser was corrected for wrapped JSON and adjacent HTML
paragraphs; synthetic wrapping checks, lint and build passed. Plugin runtime
source was not changed in this analysis round. Build validation regenerated the
local beta.9 XPI with a new build timestamp; it does not require reinstallation.
The regenerated 249,748-byte versioned package has SHA-256
`14ec4f2b583b4f810a7c694ecf81437b58fe1f3647e29891b1f5a872c873b6fd`;
the original 15:27 package digest below is retained as historical evidence.

Local beta.9 implements the first safety/diagnostic round of
`doc/plans/SYNC_IMPLEMENTATION_PLAN.md`. Pre-change beta.8 source/diff/XPI hashes are
saved under ignored `.scaffold/baselines/sync-stage01-20260914-151235/`; retained
beta.6/7 package versions and hashes were also verified. Correlated run/attempt
diagnostics now identify snapshot hashes, local revisions, mutation categories,
hosted-operation duration, both apply queues, local preparation/publication and
worker compute/round-trip costs. Payload size is explicitly UTF-16 code units,
not wire bytes; precise startup/copy attribution, peak memory and a new actual
two-device baseline remain pending. See `artifacts/sync-stage01/README.md` and
its text/HTML trace analyzer.

Session/configuration changes invalidate captured hosted guards before credential
I/O; late login/restore responses cannot revive an old context. Credential writes
are serialized so sign-out follows an already-started token save. Shutdown
invalidates sync/authentication before joining background subsystems. Hosted
apply rechecks cancellation at business-queue dequeue and storage admission.
Once its synchronous storage mutator is admitted, preparation and atomic saving
finish safely; later uploads and new-monitor checks are cancelled, while local
views still reflect committed state. Already-sent remote writes are not recalled.
No schema, conflict semantics, capacity, download, retry or scheduling optimization
is included in this round.

Final `npm run verify` passed lint, **517 isolated Zotero tests**, TypeScript and
the production-bundle audit on 2026-09-14 (production build at 15:27 JST).
The original versioned local XPI was `.scaffold/build/citation-tracker-0.17.0-beta.9.xpi`,
249,748 bytes, SHA-256
`ea58769265aaa7ed371b3eecb534c2691f7fe8b033edf68026d1019567ff77f2`.
Its manifest and both worker assets were checked. It was not installed by the
agent or published; the user's subsequent logs confirm installation on both
devices. The 13-second single-trip latency report remains unresolved. Next:
implement selective reads, then address local rebase and repeated computation
without weakening validation; extend the current small baseline during testing.

The user reports both Windows devices run beta.7 and still synchronize, but a
new monitoring rule takes roughly twice as long to appear remotely. This is an
unresolved end-to-end latency report; earlier preparation benchmarks do not
establish its cause. Local beta.8 avoids materializing and rechunking citations
when both fully validated manifests are exactly equal. Targets and coverage
still merge normally; input and final bundle integrity checks remain. Changed
citations use the existing merge path. No scheduler delay or cancellation safety
was relaxed. Debug level 3 emits content-free cumulative stage timings and local
retry markers to distinguish compute, network and repeated work in later traces.
Three-sample native monitor-only merge medians: beta.7 423/1,418 ms versus
beta.8 287/956 ms at 3,000/10,000 relationships. This is a measured computation
improvement, not proof that the user's cross-device regression is resolved.
See `artifacts/sync-monitor-performance/README.md`. Beta.8 needs real-device
validation and is not published. `npm run verify` passed lint, 499 isolated
Zotero tests, TypeScript checks and production packaging.

After beta.5 publication, the user reported intermittent two-to-three-second
UI freezes on Computer A after marking one citing work read and closing Citation
Center. Manual synchronization and switching Manual to Automatic also reproduce
the pause. Closing itself does not await sync. A synthetic Node canonical-mutation
probe measured 146-158 ms for 3,000 relationships, 431-469 ms for 10,000, and
1,109-1,216 ms for 25,000; these are not a profile of the user's actual pause.

The user reported the beta.6 responsiveness fix appeared effective. The beta.6
source and XPI were preserved under ignored `.scaffold/baselines/` before the
next change. Local beta.7 separates hosted merge computation from local storage.
Each guarded attempt creates a dedicated, disposable ChromeWorker; completion,
validation failure, timeout (60 seconds), or shutdown terminates that worker.
A subsequent attempt creates a new worker. Late replies cannot settle another
request, and no worker request queue accumulates. Local storage retains its own
worker and atomic transaction lifecycle. No capacity limits or sync semantics
were changed. Shutdown invalidates synchronization and terminates the active
merge before joining it. Existing local-token and transaction checks remain;
a stale result is now rejected immediately after the worker returns as well.

Three-sample native Zotero measurements show local preparation median latency
of 592 to 50 ms for 3,000 relationships and 2,088 to 132 ms for 10,000. Merge
runtime did not improve (559 to 599 ms and 1,997 to 2,027 ms); UI timer gaps
were 28 to 19 ms and 33 to 52 ms. These exclude network and actual disk commit.
See `artifacts/sync-worker-performance/README.md` and raw samples. Peak memory
and full interaction latency remain unmeasured. Local export, apply planning,
canonical mutation and message copying still require UI-thread work.
Final beta.7 validation: `npm run verify` passed lint, 497 isolated Zotero
tests, TypeScript checking and production packaging. The native worker test
also forces a real merge timeout while the storage worker prepares state.
Beta.7 has not been published and needs real two-device responsiveness/sync
validation. The deferred capacity upgrade remains out of scope.

On 2026-09-14, the user authorized saving and publishing the current beta.5.
Release preparation commit `554be4bf0cdff43511afda9b9bab3a051d153619`
was pushed to main; CI run `34799872827` passed lint, build, and tests. The
annotated tag `v0.17.0-beta.5` points to that commit, and Release run
`34800044212` completed successfully. GitHub now hosts the immutable beta.5
prerelease XPI and the refreshed `release`-tag `update-beta.json`.
The downloaded XPI is 237,165 bytes with SHA-256
`3ea8532c3585e68e904506af7cd4c0a40e5546df1f679684514476df8aaa4021`.
Its version, permanent add-on ID, worker asset, compatibility range, beta-feed
URL, GitHub asset digest, and update-feed SHA-512 were verified. Published-XPI
clean-install/update smoke tests were not repeated; earlier manual results
below concern the local beta.5 builds. Distribution remains private and manual,
and the outstanding preview gates remain in force. Never move this tag or
replace its XPI to incorporate later changes.

On 2026-09-14, the beta.5 baseline was revalidated on Windows before the next
upgrade round: lint passed, the isolated Zotero suite reported 490 passed, and
a separate production build, TypeScript check, and production-bundle audit
passed. The combined `npm run verify` did not finish successfully: after the
test report, the isolated Zotero process exited but the Node test runner stayed
alive. Only the identified residual test runner was terminated, and
`npm run build` was then run separately to restore the installable XPI. Treat
the runner-exit issue as unresolved tooling validation, not a failing test or
a clean end-to-end verification pass. The migration 007 and readiness scripts
were inspected locally; no new real Supabase readiness report or two-device
validation was performed in this run.

Follow-up investigation on 2026-09-14 could not reproduce the test-runner
hang. A temporary Node child-process probe observed the Windows Zotero
launcher emit `exit(0)` before the tests started, followed by stream completion
and `close(0)` after all 490 tests passed. Switching completion from `close`
to `exit` would therefore risk reporting success before the suite runs.
The unmodified `npm.cmd run verify` then completed twice with exit code 0:
once with output redirected to a local log and once with direct tool output,
matching the original invocation style. Both runs passed lint, all 490 tests,
the automatic production build, TypeScript, and the production-bundle audit;
the final build completed at 11:03:28 local time. No product, test-runner,
dependency, or version changes were made. The temporary probe was removed;
local diagnostic logs remain under ignored `.scaffold/`. The earlier hang's
root cause remains unknown, not fixed. If it recurs, capture test-child
`exit`/`close` timing and remaining pipe/process handles before terminating
only the identified residual runner. Do not add an unconditional timeout-success
exit, replace `close` with launcher `exit`, or kill unrelated Zotero processes.

Later on 2026-09-14, the repository's unmodified
`supabase/tests/v2_upgrade_readiness.sql` was executed in the user-provided
Citation Tracker Supabase project's SQL Editor. All 16 non-manual rows passed,
including `overall_database_contract`,
`007_storage_maintenance_serialization`, authenticated/anonymous privileges,
RLS, and Realtime publication. The seventeenth row,
`postgrest_schema_cache`, remained `MANUAL` as designed. No database migration,
maintenance RPC, hosted-data mutation, or schema-cache reload was executed.
This verifies the current catalog contract through 007, not migration execution
history or real-device synchronization.

The user's subsequent 2026-09-14 Windows settings screenshots show beta.5 on
the current device, Hosted synchronization is ready, Realtime Connected, and a
last successful sync at 09:59:51 local time. The cloud summary loads normally
and reports two active snapshots, no retired snapshots, and normal snapshot
capacity. This records a passing client configuration result and a current
single-device connection/sync observation. The other device's registry entry
still reports beta.3, last seen on 2026-09-10, with a distinct device ID; this
is last-known metadata, not evidence of its currently installed version or
online status.

Follow-up screenshots from the second device confirm beta.5, Hosted
synchronization is ready, Realtime Connected, and a last successful sync at
10:12:54 local time. Its registry also shows the first device on beta.5, last
seen at 10:12:34, with a different device ID. Both supplied local summaries
report 2,353 citation records, and the second device's cloud summary loads
normally. Both devices are now observed on beta.5 with passing configuration
results and successful sync timestamps. Matching record counts alone do not
prove state equality or bidirectional propagation.

The user then reported successful beta.5 Realtime direct-paper monitoring
propagation from Computer A to Computer B in approximately two seconds, following
the automatic-only test instructions. The user subsequently reported successful
reverse stop-monitoring propagation from Computer B to Computer A, also in
approximately two seconds. This passes the focused beta.5 bidirectional
Realtime add/remove case. The requested 30-second observation for reappearance
was not explicitly confirmed. Following the next test instructions, the user
reported successful startup catch-up after fully exiting Zotero on Computer B,
adding the paper monitor on Computer A and allowing its upload, then reopening
Zotero on Computer B without manual synchronization. Catch-up latency was not
reported. This passes the focused beta.5 closed-client startup catch-up case;
it does not test offline local edits or interruption of an in-flight sync.
The user next reported successful synchronization after monitoring different
previously unmonitored papers on the two devices in close succession, following
instructions to verify both targets on both devices. This passes the observed
different-target edit case; exact action timing and overlapping transactions
were not measured, so it does not prove a forced concurrent-write conflict.
The offline-edit test was deferred because the user accesses Computer B through
a remote connection that would be lost on network disconnection. No offline
recovery pass is claimed. The user instead followed the read-state test:
marking all citations read for one paper on Computer B automatically cleared
the corresponding unread state on Computer A in approximately two seconds.
This records the observed read-state propagation case; it does not verify
concurrent read-state conflicts. The user subsequently reported normal
collection-monitoring propagation from Computer A to Computer B following the
collection-rule test. No latency or explicit subcollection observation was
reported. Following the next test instructions, the user reported that a
previously unmonitored DOI-backed item added to a monitored collection's
subcollection became monitored on both devices after Zotero synchronized its
membership. This passes the observed later-added recursive-member case.
The user then reported the expected results after adding an independent paper
monitor on Computer A, allowing propagation, and stopping the parent collection
monitor on Computer B: both devices retained the independently monitored paper
and stopped monitoring papers covered only by the removed collection rule.
This passes the observed direct/recursive rule separation and reverse
collection-removal case.
The user also reported the expected manual-mode results after switching both
devices to Manual sync and waiting for in-flight work to finish: a newly added
monitor on Computer A did not propagate during the approximately ten-second
observation, then appeared on Computer B after successful source and destination
Sync Now operations in that order. This passes the focused manual-mode case;
it does not establish extended idle/no-op behavior.
After switching both devices to Automatic sync with a one-minute interval and
allowing the mode-change pass to finish, the user reported normal propagation
of a stop-monitoring action from Computer B to Computer A without Sync Now.
This passes the focused beta.5 fixed-interval removal case. No exact latency
was reported, and idle cloud revision/generation behavior was not measured.
The user then reported normal behavior during the requested at-least-three-
minute idle observation with both devices on one-minute automatic sync: no
reappearing monitor, settings error, or repeated new-citation notification.
This passes the short UI/state stability observation.
Two subsequent read-only SQL Editor samples at 01:47:23.067181 and
01:51:14.391571 UTC (2026-09-14), approximately 3 minutes 51 seconds apart,
showed unchanged generation/revision pairs: Computer A stayed at 318/318 and
Computer B at 249/249, both beta.5. Their snapshot updated_at values likewise
remained 01:39:51.878357 and 01:40:01.919776 UTC respectively. The user had
been instructed to keep both clients open on one-minute sync without edits.
This verifies no snapshot rewrites during that short observation window;
individual scheduler executions were not instrumented, and extended idle
behavior and Realtime-specific no-op behavior remain separate checks.
The user subsequently reported normal results for the focused same-paper
conflict test in manual mode: stop an independently monitored paper on
Computer A, stop and re-monitor it on Computer B before synchronization, then
sync Computer A, Computer B, and Computer A in order and repeat synchronization.
Both devices converged without further changes; the user observed that the
retained state matched the final local operation. This passes this particular
stop-versus-re-monitor scenario, not arbitrary conflict interleavings or a
wall-clock last-action-wins guarantee. Canonical Lamport stamps still determine
the merge. The user then repeated the same local-operation scenario with the
sync order reversed (Computer B, Computer A, Computer B) and reported normal
results, including convergence and stability on repeated sync. Both tested
upload orders therefore pass this focused stop-versus-re-monitor case; equal
logical-stamp ties and other concurrent-state conflicts were not established
by these observations. Extended idle behavior, offline-edit recovery, and the
broader failure matrix remain pending.

For Citation Center acceptance, the user reported normal results for a
selected-paper refresh on a monitored paper with existing citation details:
previous results remained available while refreshing, and the completed
results, unread state, and native status column were consistent. This records
the focused manual single-paper refresh case. No explicit long-running paging
progress observation was reported. Following the cancellation/retry test
instructions, the user reported that behavior appeared normal. Record this
as a provisional manual observation of cancellation and subsequent refresh,
not definitive evidence that cancellation interrupted an active paged request;
the exact timing and individual assertions were not separately reported.
Following the Refresh All test instructions, the user reported that the
operation currently appeared normal. This records a user-observed batch
refresh smoke result; exact progress behavior, completion/button recovery,
and per-paper outcomes were not separately documented. The full batch
acceptance checklist and remaining visual/accessibility checks are not closed
by this general observation alone. The user then reported normal behavior
when locating an in-library citing work from Citation Center in Zotero,
following instructions to check the destination and selected paper. This
passes the observed existing-item navigation case. Whether a multiple-location
chooser was exercised was not specified; that branch remains unverified.
The user next reported normal results for explicitly importing a DOI-backed
citing work not yet in the target library: destination filing, subsequent
existing-item behavior without duplication, and PDF status matching the
observed result. This records the tested import/deduplication sample. The
specific PDF outcome was not reported, so direct download, translator-provided
attachments, unavailable PDFs, and failure recovery are not individually
validated by this result.
Finally, the user reported normal behavior after a regular Zotero exit and
restart on one device: monitoring rules and read state remained available,
Citation Center displayed existing citation details, and the newly imported
paper still appeared as in-library. This passes the observed normal-restart
persistence case. It does not replace migration-integrity checks, crash or
in-flight interruption recovery, or a cache-missing detail-restoration test.

The 2026-09-14 user-guided beta.5 regression round found no reported issue in
the exercised synchronization and Citation Center workflows above. Remaining
gates include offline edits, service/authentication/RLS and integrity failures,
extended idle/Realtime no-op behavior, broader conflict cases, missing-cache
restoration, explicit cancellation/batch assertions, multi-location navigation,
PDF failure recovery, theme/scaling/accessibility, and macOS/Windows validation.
No new product fix or beta.6 release was made during this round.

Windows ↔ Windows manual synchronization passed on 2026-08-28 with two
distinct devices. That historical real-device check covered the then-exposed
paper and collection targets, citation-state application, and reverse
stop-monitoring propagation. The current product creates direct-paper and
recursive-collection targets. Canonical v2 reads, merges, and tombstones both
target kinds. Windows ↔ Windows automatic synchronization also
passed its 1-minute bidirectional paper-monitor add/remove path without using
Sync Now. A simultaneous different-target edit on both devices also converged
with both targets retained. Extended idle/no-op, same-target conflict, offline
recovery, and the failure matrix above remain pending.

Version 0.16.40 replaces custom-column definition resets with Zotero item
`refresh` notifications after monitoring-state application. This explicitly
invalidates visible row-data caches so synchronized green dots and amber rings
can repaint immediately; the fix requires a repeat two-device visual check.

Version 0.16.42 explicitly supplies the Zotero main window's DOM WebSocket
constructor to the bundled Supabase Realtime client, because sandbox-global
constructor discovery is unreliable. It does not access the failing
`nsIAppShellService.hiddenDOMWindow` getter. The settings pane reports a
classified Realtime failure instead of collapsing transport, timeout, and
subscription failures into one message. Two-device Realtime validation remains
required.

Two-device Realtime target propagation initially passed, and
startup catch-up after one Zotero process was closed also passed. The reverse
post-restart change then exposed identical device IDs on both machines. The
cause was using a merged document's latest-writer `updatedBy` header as the
machine identity; modest clock skew allowed a remote writer ID to replace the
local preference. Version 0.16.43 separates transaction identity from document
metadata, excludes the machine-local ID entirely from sync application and
rollback plans, and performs a one-time ID rotation on every upgraded
installation. Repeat the bidirectional test only after both machines show
different IDs.

The 2026-08-30 identity audit consolidated every UUID boundary into
`syncUuid.ts`. Portable documents now reject invalid document IDs, writers, and
mutation-stamp writers before merge; hosted envelopes, Supabase rows, Realtime
events, settings display, and Developer Tools use the same rule. Valid stored
device and lineage IDs are canonicalized to lowercase. The last unused
shared-folder directory and device-filename helpers were removed from the
snapshot module.

The rebuilt identity-audit XPI then passed a Windows-to-Windows bidirectional
Realtime and restart smoke test on 2026-08-30. Both installations retained
distinct device IDs and propagated monitoring changes in both directions after
restart. Disconnect fallback, extended idle/no-op, and the broader failure
matrix remain pending.

On 2026-09-03, version 0.16.50 was observed on both Windows installations with
distinct device IDs. Manual synchronization reported a current verified
snapshot and bidirectional automatic synchronization was observed working. A
later restart smoke check of the lifecycle-corrected build restored Citation
Tracker startup together with its Citation Status and collection-tree UI.
These are focused smoke results, not substitutes for the remaining conflict,
offline, authentication/RLS, service-failure, payload-verification,
idle/no-op, or macOS/Windows release matrix.

Automated coverage includes hosted identity, strict-v2 rows and transactions,
apply/import rollback, storage growth and maintenance, monitoring tombstones,
collection batches, process-owned UI lifecycle, forced token refresh, bounded
Realtime reconnect, RLS/service classification, and bounded CAS retries.
Production build, lint, TypeScript compilation, and `git diff --check` pass.
The XPI is generated at `.scaffold/build/citation-tracker.xpi`.
For user-requested local test exports, run `npm run export:local`. The user
prefers the established `.scaffold/build/` directory with a timestamped filename:
`citation-tracker_MMDDHHmm.xpi` (local build time, no beta/version text). This supersedes
the earlier fixed-filename and versioned export preferences. Do not create a separate export
directory. Standard builds and release automation retain `citation-tracker.xpi`.

`npm audit --omit=dev` reports zero production vulnerabilities. The full audit
currently reports five transitive development-only advisories through
`zotero-plugin-scaffold` (`adm-zip`) and Mocha (`diff` and
`serialize-javascript`). npm's forced remedy proposes incompatible tool
downgrades, so do not apply it blindly; update when those upstream tools adopt
fixed dependencies. None of these packages is bundled into the runtime XPI.
