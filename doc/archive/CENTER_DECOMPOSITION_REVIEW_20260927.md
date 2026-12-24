# Center decomposition review — 2026-09-27

> Historical review of `4ce110c` plus the uncommitted 2026-09-27 window fixes
> delivered as `citation-tracker_09271652.xpi`. Findings are proposals, not
> implemented fixes. Consult [the handoff](../../CODEX_HANDOFF.md) for subsequent
> status and [the product design](../design/PRODUCT_BEHAVIOR_DESIGN.md) for current behaviour.
> The user subsequently authorized the A1-A15 follow-up fixes; implementation
> and scoped validation are recorded in [Unreleased](../../CHANGELOG.md#unreleased).
> The user later authorized A16-A17; Unreleased owns their implementation
> validation. The user subsequently accepted footer coverage and withdrew
> A18 from planned fixes; see its dated decision below.

## Scope and evidence

Compared the bridge and six extracted owners against their move commits
(`25d8daa`, `48fddbd`, `16eb764`, `06a9601`, `9518fa1`, `2ccb368`,
`397ff7a`) and the preceding window at `62718db`. Reviewed construction,
callback readiness, selection/view state, request revisions, index generations,
session identity, subscription teardown and current regression coverage.
Included the current uncommitted layout and rendering fixes rather than treating
the original extracted revision as the installed window.

The full isolated native suite passes **790/790** on the reviewed code. The
preceding colour-cleanup pass's **53/53** relationships run, lint and production
build apply to the same unchanged functional code. This review changes records
only. Neither a passing suite nor this inspection establishes physical pointer,
app-switch, multi-monitor, macOS or two-device acceptance.

Two read-only Node probes transpiled the actual extracted classes, substituting
DOM/service boundaries. They demonstrate the class control flow, not complete
native UI reproduction:

- Map: show a local item with DOI `10.1000/first`, change that same item's DOI
  to `10.1000/second`, then show it again. Only one session is constructed,
  still bound to `10.1000/first`.
- Sidebar: render an empty filtered list with Monitoring count 260. The header
  changes to that count, but `ensureFits()` is called zero times.

## Findings and proposed acceptance

### A1 — Partial initialization loses teardown access (P2, introduced by step 0)

[Window initialization and unload](../../src/modules/resultsDialog.ts) register
the library-index consumer, projection/status subscriptions and layout observer
before assigning `bridge` at the very end of initialization. If any intervening
synchronous operation throws, `guardWindowLoad` closes the window, but unload's
`bridge?.stopSubscriptions()` and `bridge?.dispose()` have no target. Global UI
consumer/subscription sets can retain the failed window's callbacks. Before
`25d8daa`, assigned outer cleanup functions remained reachable on this path.

This is a source-confirmed exceptional path; this review did not inject an
initialization failure into a native window. It is the first proposed fix:
register cleanup immediately as each resource is acquired, independently of
the ready bridge. Preserve the established normal teardown order. Add injected
failures after each subscription/owner acquisition; verify no subscriptions,
observers or sessions survive and a subsequent window opens normally.

### A2 — Map session reuse ignores changed identity (P2, inherited)

[Map session lookup](../../src/modules/centerMapView.ts) computes the current
identity but reuses any live session keyed by item key and direction without
comparing `existing.identity`. A changed DOI on the same local item can retain
the old paper's graph; refresh still belongs to that old session identity.
The same lookup exists at `62718db`, so extraction did not introduce it.

Proposed fix: explicitly invalidate or replace sessions when normalized identity
changes, releasing the old renderer and budget ownership. Add cases for changed,
removed and equivalent normalized DOI values, and both Map directions. Native
metadata-edit/refresh reproduction remains to be performed before acceptance.

### A3 — Empty sidebar render skips adaptive default fitting (P2, inherited)

[Sidebar render](../../src/modules/centerSidebar.ts) updates header counts but
returns from the empty-list branch before `ensureFits()`. With no saved manual
ratio, a longer count/localized header can miss the default-fit update until
another relayout; actual clipping depends on the available width. The return
preceded extraction as well. The read-only probe verifies the skipped callback,
not a measured native clipping event.

Proposed fix: run default fitting after either list branch. Keep manual ratios
and folded strips exempt through the existing layout guard. Verify empty Recent
and Unread lists, larger counts/localized labels, saved narrow ratios and reset.

### A4 — Extracted owners still have incomplete lifecycle/encapsulation contracts (P3)

[Map disposal](../../src/modules/centerMapView.ts) does not unregister its anonymous
document Escape listener. The normal window document dies on close, so this is
not evidence of a normal-close leak, but disposing/replacing the owner while its
document survives leaves an old handler. This listener was already parked in
[the decomposition plan](../plans/CENTER_DECOMPOSITION_PLAN.md).

Map, Reference and Sidebar methods largely use `host.closed`, rather than their
own disposed flag, to prevent later work. `CenterLibraryIndex` and
`CenterRequestQueue` have no `dispose()` at all: their current close protection
is supplied by the window. Meanwhile `CenterReferenceView.entries()` returns
the mutable internal model map to the window. Its current caller only reads it;
no accidental mutation was found. These are incomplete ownership boundaries,
not proven normal-path regressions.

Proposed improvement: named/removable listeners, explicit post-disposal guards,
documented window-owned cancellation for leaf owners, and a lookup method or
readonly snapshot instead of exposing the registry. Add owner-level tests for
dispose-before-pending-callback and rapid request revisions. Current coverage
primarily enters through whole windows, leaving these contracts weakly pinned.

### A5 — Progress record disagrees with completed extraction (P3, documentation)

The plan's progress list still leaves step 5 unchecked and calls its target
`centerRequests.ts`; the implementation is `centerRequestQueue.ts` and the
handoff already states the queue extraction is done. The handoff's claim that
all six owners have their own `dispose()` also does not match the two leaf
owners above. Correct these descriptions without claiming outstanding desktop
acceptance or steps 6 and 7 are complete.

## Recommendation

Review and authorize A1–A3 before implementing them, each with the proposed
focused regression. Then tighten A4 with small ownership changes; do not merge
it into another broad extraction. Reconcile A5 with the chosen lifecycle design.
The current review found no additional lost normal-path Map cleanup, changed
preference names, item-metadata state storage or restored legacy sync transport.
This is a bounded review conclusion, not a claim that the window has no defects.

## Continuation after the authorized A1–A5 fixes

This second snapshot reviews the uncommitted functional code delivered as
`citation-tracker_09271715.xpi`. A1–A5 above describe the earlier revision and
remain historical evidence. This continuation changes records only; its findings
have not been implemented. The preceding **801/801** native suite, lint and build
are retained evidence for unchanged code, not a fresh test run in this review.

The user subsequently authorized A6–A8. This continuation preserves the reviewed
revision's findings; the later implementation and validation belong to
[Unreleased](../../CHANGELOG.md#unreleased) and the current handoff.

Reviewed divider event completion, cancellation and manual/default width
separation; request coalescing and index generations; Map return behaviour; and
the extracted views' teardown and nested callback boundaries. Three read-only
Node probes transpiled the actual classes with substituted DOM/service boundaries.
The session-return probe exercised actual `cancel()`, `load()` and `resume()`
methods with an instrumented read boundary. These establish control flow, not
physical pointer or complete native UI acceptance.

### A6 — Returning to a paused Map does not resume its read (P2, inherited)

[Map show/hide](../../src/modules/centerMapView.ts) cancels a loading session when
leaving and calls `session.load()` on return. However,
[session load](../../src/modules/paperMapSession.ts) starts only an idle session;
`cancel()` changes loading to paused, and only `resume()` restarts paused work.
The probe observed zero read starts after cancel plus load, then one after
explicit resume. The same show/hide flow exists at `62718db`, so extraction did
not introduce it.

This contradicts the [current product design](../design/PRODUCT_BEHAVIOR_DESIGN.md), which
says returning resumes the retained Map. The graph remains readable and Continue
still works; the problem is the promised automatic continuation. Resolve the
behaviour decision before changing code: either resume work paused specifically
by navigation on return, or explicitly require Continue and correct the design
and misleading hide comment. Prefer tracking the reason for pausing if automatic
return is retained, so an explicit user pause and budget-limited partial read are
not silently restarted. Acceptance should cover switching paper, direction and
list view during a read, explicit pause, and return after the request budget.

### A7 — Fullscreen teardown can fail before releasing resources (P2, follow-up)

[Map disposal](../../src/modules/centerMapView.ts) exits fullscreen through
`setFullscreen(false)` before setting `disposed`, removing its Escape listener
or releasing sessions. That call invokes the window's `relayout()`. Injecting a
relayout exception in a live-document disposal left the listener removal count
and session disposal count at zero. A later retry without the exception worked.
`CenterCleanup` contains failure between owners, but cannot finish the interrupted
owner. Normal window unload marks the host closed and skips this relayout;
this is not evidence of a normal-close leak.

Proposed fix: commit the disposed state and isolate fullscreen restoration from
mandatory resource release using guarded cleanup/finally. Release each retained
session independently so one failure cannot strand the others. Add injected
relayout and individual-session cleanup failures; verify listener removal,
registry release, remaining session cleanup and idempotent repeated disposal.

### A8 — Nested pane callbacks bypass owner disposal (P3, incomplete boundary)

The pane hosts in [Map](../../src/modules/centerMapView.ts) and
[References](../../src/modules/centerReferenceView.ts) expose `closed` as only
`host.closed`. Their direct navigation, index-refresh and toolbar callbacks do
not check the owner's `disposed` flag. Pane buttons and popup commands rely on
that `closed` getter. With the document still alive, the probes found it false
after owner disposal: the Map callback still selected another paper and notified
the toolbar; References still opened a source, refreshed the index and restored
its cleared toolbar state. References also left its previously visible main
section visible after disposal. The Map section is hidden on successful disposal.

This affects the standalone lifecycle/replacement contract, not the normal window
close where `host.closed` already blocks those actions. Proposed fix: make nested
hosts consider owner disposal, guard callbacks that cross the boundary, and hide
or reset the References region on disposal. Add retained-button/popup and late
callback cases with a live document. Expand the preceding disposal tests beyond
public owner methods and queued renders; they currently miss these callbacks.

No additional divider minimum-width regression or incorrect queue/index revision
write was confirmed in this bounded continuation. Recommend settling A6's
behaviour first, then fixing A7 and A8 without another extraction. Functional
changes remain pending user confirmation.

## Third snapshot after the authorized A6–A8 fixes

Reviewed the unchanged functional code delivered as
`citation-tracker_09271737.xpi`, including the nested pane implementations.
The user later authorized A9–A11; subsequent fixes and validation are recorded
in [Unreleased](../../CHANGELOG.md#unreleased). The findings below preserve the
reviewed pre-fix snapshot.
Earlier findings describe their pre-fix snapshots. This pass changes records
only and preserves the preceding 807/807 full-suite and final 70/70 focused
evidence at their recorded scope; no fresh native run or desktop acceptance is
claimed. Read-only Node probes transpiled the actual Map owner/pane and
References owner with substituted DOM/service boundaries. They instrumented
progress payloads, observer registration/disconnection and session suspension.
These confirm control flow, not real transport, frame rate or garbage collection.
Compared against `62718db`, all three paths below predate the decomposition.

### A9 — Hiding References does not suspend its selected read (P2, inherited)

[References visibility](../../src/modules/centerReferenceView.ts) only hides its
section and footer. [Window view switching](../../src/modules/resultsDialog.ts)
does not separately suspend the References model on leaving for Citations or
Map. [The model](../../src/modules/referenceCenterModel.ts) suspends on a different
References selection, identity change or source removal, none guaranteed when
leaving the view. The probe hid an owner with an active selected session and
observed zero `suspend()` calls.

A hidden read can therefore continue until its own budget or completion,
sharing service capacity with the visible view. It can remain marked active:
[inactive eviction](../../src/modules/referenceReadSession.ts) rejects active
sessions. This contradicts the current design's switch-away suspension contract;
it does not prove unbounded background loading or explain the earlier reported lag.

Proposed fix: add a model/view suspension boundary when leaving References,
including changing the selected paper in another view. Keep accepted data and
reading state; returning must still require Continue for a stopped References
read, unlike a navigation-interrupted Map. Hold a metadata request, switch to
Citations and both Map directions, verify cancellation/inactive state and
rejection of late writes, then return and Continue without restarting accepted
work. Preserve confirmed imports, which intentionally finish independently.

### A10 — Map progress has no advertised Pause action (P2, inherited)

[Map progress](../../src/modules/mapPane.ts) supplies only `{ text }` to
[the footer](../../src/modules/paneFooter.ts), which hides its control when no
`control` is supplied. The probe captured a loading payload with text but no
control. No Map `cancel()` action is wired elsewhere in this pane, although
README and the product design promise Pause during a Map read. References' Pause
and Map's stopped-read Continue do not provide that missing loading control.

Proposed fix: wire a localized Pause to the currently shown Map session's
`cancel()`, guarding closed state and session/view identity for retained controls.
Explicit pause must not set A6's navigation-resumption marker. Pause held base
and expansion reads, verify retained facts and stopped progress, switch away/back
without automatic restart, then Continue the correct operation. A stale control
must not cancel a newly selected paper or disposed owner.

### A11 — MapPane's ResizeObserver is outside teardown (P3, inherited)

[MapPane construction](../../src/modules/mapPane.ts) creates an anonymous
`ResizeObserver` without storing its handle. The pane has no final disposal
method; [Map owner disposal](../../src/modules/centerMapView.ts) releases sessions
and the document Escape listener but cannot disconnect this observer. It is
separate from the correctly disconnected window-layout observer. After actual
owner/pane construction and live-document owner disposal, the probe observed one
registration, zero disconnections and two geometry reads from invoking the
retained callback. That callback also lacks a closed guard, although normal
session removal prevents renderer work afterward.

Proposed fix: give MapPane final disposal to disconnect its observer, remove a
named local key handler and clear session/view references. Register that release
with the owner even if a session cleanup fails. Add disconnect/idempotence and
queued-callback-after-disposal cases in a live document. This is an incomplete
ownership boundary, not proof of a permanent leak after native window destruction.

Recommend A9 and A10 first for normal interaction, then A11's bounded cleanup.
No additional reproducible fast-return or disposed direct-callback regression
was found in A6–A8 themselves. These new fixes await user confirmation.

## Fourth snapshot after the authorized A9–A11 fixes

The user subsequently authorized A12–A13. Their fixes and validation are recorded
in [Unreleased](../../CHANGELOG.md#unreleased); the findings below retain the
reviewed revision's evidence.

Reviews the unchanged functional code delivered as
`citation-tracker_09271754.xpi`. This continuation changes records only; the
preceding 811/811 native suite, lint and production build remain evidence for
their recorded revision, not newly run checks. Inspected reset/render ordering,
unavailable-source selection, owner cancellation and retained sidebar commands.
No additional reproducible Pause or observer-release regression was found.

Read-only Node probes transpiled the actual owner/model classes with substituted
DOM/service boundaries. The reset probe also executed actual
`ReferenceReadSession.suspend()`, `cancel()` and its asynchronous commit observer;
only construction/state setup and the pane renderer were instrumented. These
confirm class control flow, not native item-deletion reproduction or OS events.

### A12 — References reset can be undone by a queued render (P2)

[References reset](../../src/modules/centerReferenceView.ts) suspends the model and
empties the pane, but retains the model's selected key and has no separate
visible-entry/reset generation. A running session's suspension commits paused
state and queues its change observer. [Scheduled rendering](../../src/modules/centerReferenceView.ts)
then accepts that same selected source if its key still matches the window,
even though reset has explicitly declared there is no source to show.

The probe observed one pane reset followed by one pane render; `loadedKey`
still reported the old key. This is relevant to the window's missing/deleted
source reset route, but this review did not reproduce native item deletion.
The underlying clear-without-selection-invalidation exists at `62718db`; the
A9 suspension addition now directly queues this path when resetting a loading
session. It is a reset contract gap, not evidence that ordinary hiding restarts
References reads or that cancelled transport writes new metadata.

Proposed fix: invalidate the visible selection on reset while retaining the
session registry/data for later reopening. Make queued rendering and `loadedKey`
honour that state until explicit open. Add reset-before-pending-render and
reset-during-loading cases, including same-key unavailable sources, and verify
that explicit reopening still shows retained facts and requires Continue.

### A13 — Sidebar popup commands bypass disposal checks (P3, inherited)

[Sidebar context-menu creation](../../src/modules/centerSidebar.ts) checks closed
and disposed state before opening, but its command closures call window actions
without checking again. Removing the native menu on disposal does not invalidate
a command callback already retained or queued. The probe captured the remote
paper's new-window command, disposed the sidebar, then invoked that command;
the window action ran once. Location commands use the same unguarded pattern.

Normal window actions have their own window-close guards, so this does not
establish a normal-close leak. It does violate the standalone sidebar disposal
contract already covered for Map and References. Proposed fix: guard every
command at execution time with both owner disposal and host closure, preferably
through one local wrapper. Add retained new-window/location commands after
disposal and host closure; an active owner's commands must continue working.

Recommend A12 first, then A13 as a small callback-boundary correction. Neither
finding has been fixed in this snapshot; await user confirmation before changing
functional code.

## Fifth snapshot after the authorized A12–A13 fixes

The user subsequently authorized A14–A15 and investigation of the multi-window
count failure. Corrections and scoped validation belong to
[Unreleased](../../CHANGELOG.md#unreleased); this snapshot and its reassessment
retain the evidence from the unchanged 18:13 revision.

Reviews the unchanged functional code delivered as
`citation-tracker_09271813.xpi`. This continuation changes review records only.
The previous 813/813 full native suite and final 76/76 focused suite remain
evidence for their recorded scope; neither was rerun for this inspection.
Inspected retained cameras, observer size transitions, Map card redraw/focus,
and index invalidation delivery alongside the preceding lifecycle fixes.

Read-only Node probes transpiled the actual `MapPane` and `CitationGraphSvg`
classes. They executed the pane's real observer callback, `show()` and
`renderDetail()`, and the renderer's real `resized()` arithmetic. DOM creation,
focus removal, source data, imports and SVG `viewBox()` drawing were substituted.
These confirm control flow and camera arithmetic, not native screen geometry,
Gecko focus behaviour or physical keyboard acceptance. No runtime or test code
was changed and no new XPI was exported.

### A14 — Retained cameras lose their per-view size baseline (P2, inherited)

`mapPane.ts` stores one `surfaceSize` for all retained renderers, overwriting it
even with a hidden surface's zero dimensions. Its observer resizes only the
currently attached session. `show()` restores another renderer without applying
the size change since that renderer was last visible. `CitationGraphSvg.resized()`
deliberately skips zero dimensions and treats a previous zero size as a first
measurement, leaving the camera unchanged.

Consequently two transitions break the intended centre/scale preservation:

- Hide a graph at 800×600, resize the window while another view is shown, then
  return at 1200×900. The observer stores 0×0 while hidden; the camera width stays
  1000 on return rather than becoming 1500 to retain the same screen scale.
- Retain two graphs at 800×600, resize one to 1200×900, then return to the other.
  The shown camera becomes 1500; the other remains 1000 because the pane's shared
  size is already 1200×900 and no renderer-specific reconciliation occurs.

The class probes produced those exact values. This does not establish how often
native ResizeObserver delivery exposes each transition. The same single-size
logic exists before extraction commit `9518fa1`; decomposition did not introduce
the defect, and the later observer-disposal fix does not address it.

**Proposed correction:** retain the last valid nonzero surface size per Map view.
Do not replace that baseline on hidden/zero-size observations. Reconcile the
selected renderer against the current valid size when shown, as well as on real
resize notifications, applying each transition once. Preserve its camera centre
and user zoom; do not solve the issue by refitting the graph on return. Add native
fixtures for hide/resize/return, direction/paper switches, zero-size observations
and repeated same-size notifications, checking both camera centre and scale.

### A15 — A same-node card redraw removes the focused action (P2, inherited)

`mapPane.ts:renderDetail()` records whether the card contains focus, then calls
`card.replaceChildren()` on every render. It recreates every button but restores
focus only when the selected node changes. If a user tabs to Expand, a location
action, Close or another button, an index/read/mark update of the same node removes
that focused button. The same-node path neither preserves it nor focuses its
replacement. Focus on the card container itself survives, which is why opening
and closing tests alone do not detect this case.

The actual method probe retained a focused button with `openCardFor === selected.id`:
after rendering, the old button was absent and focus was on the substituted
document body; no restoration ran. Native Gecko focus behaviour still needs a
fixture. The unconditional replacement and node-change-only focus rule also
exist before `9518fa1`; this is another inherited omission, not an A12–A13
regression. It contradicts the current design's same-node redraw focus contract
and adds unnecessary DOM work during progress updates.

**Proposed correction:** reuse an unchanged card. When its facts require a redraw,
capture a stable node/action identity and restore the corresponding enabled
control only if this card owned focus in the active window. Give Close, external
links and branch/direction controls stable action keys; if an action disappears
or becomes disabled, use the card or another defined visible control as fallback.
Keep focus outside the card unchanged and avoid activating a background window.
Add native fixtures for focused actions during metadata/index updates, a disabled
expansion and background-window redraws.

Recommend A14 and A15 as bounded UI corrections before further extraction.
The index-start callback alone does not redraw the Map, but ordinary library-scope
notifications also reach the window's other subscription and queue a Map render;
that absence alone is not a confirmed additional defect. No further reproducible
A12–A13 regression was found. These proposed fixes await user confirmation.

### Reassessment of necessity and correction risks

The user requested a second assessment before authorizing any implementation.
An isolated Zotero 10.0.3 native diagnostic temporarily instrumented
`MapPane.show()` to capture the real pane, then exercised the real Center's
View dropdown, native window resizing, renderer and DOM focus. It used the
existing synthetic relationship service and no metadata writes. The original
test file was restored byte-for-byte afterwards; diagnostic source and the
unchanged delivered XPI were retained locally under `.scaffold/baselines/`.

**Native evidence confirms both defects, with narrower scope than a general
view-return/focus problem:**

- A14: a References Map at 1263×833 had camera width/height
  401.589825/300 and scale 2.776667 pixels per world unit. Hiding it delivered
  0×0; returning after resize at 1400×934 kept the same camera and increased
  scale to 3.113333 (about 12.1%). A retained Citations Map likewise kept its
  400×300 camera when returning at 1508×1024 instead of 1400×934; scale rose
  from 3.113333 to 3.413333 (about 9.6%). Waiting explicitly for the observer's
  positive/current size did not eliminate either change. The camera centre
  remained stable in these cases: the confirmed defect is unintended scale
  change, not a demonstrated centre displacement. Same-size returns alone do
  not require camera correction.
- A15: in a focused native window, an expansion button owned
  `document.activeElement` before same-node `pane.render()`. Afterwards the old
  button was disconnected and the active element was the XUL `window`, outside
  the card. Separate checks show focus on the card container survives and focus
  on the outside Fit control is unaffected by that same-node redraw. This is
  specifically loss of focused descendant controls.

Two diagnostic relationships runs passed 77/77, including assertions that the
current defects occur; that is reproduction evidence, not a successful fix.
The final run, strengthened to await actual observer delivery, passed the
diagnostic and 75 other cases but failed the existing multi-window count check
(6 versus 5). That intermittent count failure also occurred before this
reassessment and no functional code changed here. Its observer counts every
`domwindowopened`, so another native window is a possible cause, but the extra
window's identity was not captured; do not call it a proven test-only failure
or attribute it to an unimplemented camera/focus fix. Keep it as a separate
validation issue to locate before claiming a consistently green final run.
Physical keyboard input and other platforms remain outside this diagnostic.

**Revised recommendation: both corrections are justified; implement separately
and keep card caching out of the first focus correction.**

| Correction                    | How an overly broad fix could regress behaviour                                                                                                                                                     | Required boundary and verification                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A14: per-view valid size      | Repeated show/observer handling can apply the same ratio twice and drift zoom; fitting on every return loses deliberate pan/zoom; pre-layout measurements can apply a stale size.                   | Share one size-reconciliation path for show/observer, update a view's baseline exactly once for valid dimensions, ignore hidden/zero observations, and leave first fitting/explicit Fit semantics intact. Check repeated same-size delivery, user zoom/pan, direction/paper return, fullscreen, narrow panes, eviction and disposal.                                                              |
| A15: preserve focused action  | Unconditional focus restoration steals focus from toolbar/sidebar or another window; button-index/text matching targets the wrong branch; restoring a newly disabled action leaves no usable focus. | Capture focus ownership in the active document and use session/node/action/direction identity. Restore only the same enabled action after redraw; use the card as the defined fallback for a removed/disabled action. Preserve outside focus and existing open/close behaviour. Check both expansion directions, Continue/Collapse transitions, metadata/location changes and background redraws. |
| Optional unchanged-card reuse | An incomplete cache signature can retain obsolete locations, URLs, status, enabled states or callbacks from another session sharing the node ID.                                                    | Defer this performance optimization from A15. The correctness fix can retain existing redraws and add precise focus restoration; assess caching separately with a complete dependency/signature contract.                                                                                                                                                                                         |

The proposed runtime changes stay within Map presentation state. They need no
new network requests, persisted preference, source format, or monitoring-state
change. This limits their scope but does not establish zero regression risk:
post-implementation native checks are still required. No correction was applied
in this reassessment, and the 18:13 delivery remains unchanged.

### Authorized follow-up: native window identity diagnosis

The subsequent authorized correction added window URI/title/registration-key
diagnostics before changing the multi-window assertion. A native run captured
an additional `chrome://zotero/content/progressWindow.xhtml` window titled
`Progress`, with no `data-citation-window-key`. The test observer records all
`domwindowopened` notifications, including these asynchronous native windows,
but its raw length assertions treated every one as a Center window.

The corrected regression classifies the owned
`chrome://citationtracker/content/citationCenter.xhtml` document at load and
count checkpoints, retaining recognized window identities after closure. It
still detects a genuine extra Center, verifies Open in New Window adds exactly
one, and checks standard-window reuse and reopening. A controlled real
`Zotero.ProgressWindow` increases the raw observed count while leaving the
Center count unchanged; this verifies the source of the false-positive assertion
without suppressing notifications or loosening actual Center expectations.
Observer and classification listeners are cleaned up by the fixture. Final
test outcomes are recorded in Unreleased, not as a rewrite of the earlier
intermittent-failure evidence.

## Sixth snapshot: compact spacing and sidebar details

Reviewed the working tree after the 14px inset/8px card-gap adjustment, based
on `4ce110c`. This is a source review only; no runtime correction or new native
fixture was applied. Prior implementation validation belongs to Unreleased.

- A16 (minor visual inconsistency, confirmed in CSS): sidebar list bottom
  padding is 14px, while the Citations/References scrollers use 20px. Both
  retain the final card's 8px bottom margin. Consequently the declared trailing
  clearance is 22px versus 28px. Keep Map's distinct framing out of the change;
  choose one list bottom inset and remove the final card margin if the intended
  clearance is exactly that inset. Verify both block and flex list containers.
- A17 (sidebar title presentation/accessibility, confirmed in source): titles
  clamp to two lines without a title tooltip; only locations have a tooltip.
  The row's `aria-label` interpolates the original rich title, whereas visible
  text already uses `titleText()`. Marked-up local titles can therefore leave
  literal formatting tags in the accessible name. Use the existing plain-title
  helper for the label and title tooltip while preserving rich visual rendering,
  location tooltip and unread semantics. Keep cached-row signatures/actions on
  current data. Screen-reader pronunciation still requires manual acceptance.
- A18 (verification item, not a reproduced regression): footers intentionally
  overlay rather than shrink content. Lists have fixed bottom padding and no
  footer-height reservation or scroll padding; a sufficiently tall persistent
  footer may cover the final card's actions even at maximum scroll.
  `scrollIntoView({block: "nearest"})` in the Show action likewise does not
  account for the overlay. Existing fixtures check footer alignment and hidden
  footer scrolling, not last-card visibility under a tall active footer.
  First reproduce with progress/status/message combinations and keyboard focus.
  If confirmed, reserve trailing scroll space only on list views while a footer
  is active; retain overlay positioning and avoid changing Map camera geometry.

A16 is cosmetic; A17 merits a bounded correction; A18 requires native evidence
before recommending implementation. No toolbar redesign or wider-window card
action rearrangement is justified by this review. Await user authorization.

### Authorized A16-A17 implementation reassessment

The native follow-up corrected part of A17's source-review conclusion: the
working tree already contained a post-render loop that set a full-text tooltip
only for titles measured as clipped, clearing it for other titles. Thus the
earlier assertion that no title tooltip existed was inaccurate. That loop
also overwrote the new unconditional tooltip in the first fixture run, while
the rich-title accessible-label issue was confirmed independently in source.
The authorized implementation assigns plain-text labels and full-title tooltips
when rows are constructed, keeping them valid independently of pane width and
removing the per-render clipping measurements. Visual rich rendering, location
tooltips and row reuse remain. A16 removes the final-card margin and unifies
list bottom padding. Scoped validation belongs to Unreleased; A18 is unchanged.

### A18 withdrawn by user decision (2026-09-27)

The user accepted card coverage by both transient and persistent reminders:
attention belongs on the reminder while it is visible. Keep the footer overlay
and avoid moving cards, adding dynamic scroll space or scrolling on footer
changes. A18 is not a planned correction. The original risk assessment above
is retained as history; optional frosted-glass styling is a separate discussion
and has not been authorized or implemented.

## Seventh snapshot: native sidebar button backgrounds

A19 (confirmed source/style mismatch, 2026-09-27): the desktop screenshot shows
all sidebar paper cards with grey fill while result cards have outline-only
surfaces. Sidebar rows are HTML buttons; result cards are articles.
`citationCenter.css` sets sidebar `background-color: transparent` and selected
`background-color: Highlight`, but neither it nor the shared button base resets
`background-image`. Read-only inspection of the installed Zotero Windows sheet
(`C:/Program Files/Zotero/app/omni.ja`,
`chrome/content/zotero-platform/win/zotero.css`) found the generic HTML button
rule paints multiple background-image layers: form-element fill, base fill and
border. These images remain above the plugin's background colour despite
`appearance: none`, explaining grey idle rows and masked selected fill.

Proposed bounded correction: explicitly clear the paper row's native background
image while retaining button semantics, handlers, geometry and the plugin's
hover/selected states. If the user also wants matching idle card outlines,
choose that visual design separately; it is not required to remove the native
fill. Do not restyle native Zotero controls globally. Confirm idle, hover,
selection and keyboard focus in light/dark native windows. No functional
correction or new native run was applied during this source review.

The user subsequently authorized A19 plus matching idle outlines/corners.
Implementation and scoped validation belong to Unreleased; the source review
above is retained as its pre-fix snapshot.
