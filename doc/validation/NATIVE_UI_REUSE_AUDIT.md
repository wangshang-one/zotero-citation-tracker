# Native UI reuse audit

Review date: 2026-11-10. Scope: Zotero Citation Tracker's main-window controls,
shared helpers, destination chooser and notification boundaries at 4cb37b0 plus
current local changes. This is a source/design review, not desktop accessibility
or cross-platform acceptance. Follow-up implementations are recorded below.

## Current unified implementation (2026-11-10)

The user accepted the year trial and authorized applying native menulist to all
four selectors. View, filter, year and level now share windowDropdown.ts; the
HTML-button popup implementation and year-only helper are removed. Dynamic
labels, hidden choices, disabled states and native tooltip mapping remain.
Earlier mixed-control findings below are historical and no longer describe the
current dropdown implementation. Screen-reader/macOS acceptance is still untested.

## Earlier comparison trial (2026-11-10)

After the existing-helper repair, the user requested trying the native dropdown.
A year-only menulist trial is now implemented; other selectors remain unchanged
for comparison. Desktop appearance and cross-platform acceptance remain pending.
This supersedes the earlier decision not to schedule a comparison.

## Follow-up decision (2026-11-10)

The user verified that keyboard dropdown operation already works. Absence of
an explicit keydown handler is not a keyboard defect; no keyboard rewrite or
native-menulist migration is requested. The user approved retaining the helper
and adding current-choice checkmarks and an accessible name containing the
selected label. These are now implemented for all four dropdown uses. Native
checkbox menuitems use autocheck=false, with exactly one current value checked;
hover highlighting remains independent. Label/count changes refresh the button
name. Real screen-reader announcements remain untested. The original source
findings below describe the pre-fix state, not remaining repair requirements.

## Original review decision

The follow-up above supersedes the proposed native-menulist comparison.

Keep the chrome-hosted window and existing business-specific views. Native reuse
is already substantial; wholesale replacement or a new UI framework is not
justified. Prioritize the shared dropdown's selection/accessibility contract,
then consolidate ordinary button creation only where responsibilities match.
The recommendations below are candidates, not approved migrations or release gates.

## Component inventory and disposition

| Component                         | Source                                                                                                           | Current mechanism                                                               | Disposition                                                                                                                                                                      |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Window host                       | [host](../../src/modules/citationCenterHost.ts), [document](../../addon/content/citationCenter.xhtml)            | openDialog, XUL shell, Zotero styles, HTML content and popupset                 | Keep; already native-hosted.                                                                                                                                                     |
| View, filter, year, level choices | [dropdown](../../src/modules/windowDropdown.ts), [toolbar](../../src/modules/citationCenterView.ts)              | HTML menu button plus native menupopup                                          | Highest-priority candidate: compare native menulist with strengthening the current helper. Do not promise drop-in compatibility.                                                 |
| Location/context menus            | [native menus](../../src/modules/nativePopupMenu.ts)                                                             | Native menupopup/menuitem under popupset                                        | Keep. Current code returns without a popup when popupset is absent; it has no HTML-body fallback. Keep bounded to actual item locations.                                         |
| Destination chooser               | [chooser](../../src/modules/citationDestination.ts), [document](../../addon/content/citationDestination.xhtml)   | XUL dialog, native menulists, native accept/cancel events                       | Keep; do not replace with a flat popup or custom modal.                                                                                                                          |
| Ordinary toolbar/card actions     | [view](../../src/modules/citationCenterView.ts), [shared styles](../../addon/content/sharedWindow.css)           | Semantic HTML buttons, shared styling; both props-based and imperative creation | Retain HTML initially; assess a small shared button policy instead of migrating every button to XUL.                                                                             |
| Sidebar rows and filters          | [sidebar](../../src/modules/centerSidebar.ts)                                                                    | HTML buttons, aria-current/pressed, location labels, retained unread row        | Keep business renderer. Native item trees are not established equivalents for remote/retained works and this selection model. Keyboard traversal is a separate usability review. |
| Resizable divider                 | [layout](../../src/modules/centerLayout.ts)                                                                      | Pointer capture, keyboard resize, floor and measured fit, ratio management      | Keep. Native splitter replacement must reproduce the floor, the measured fit, cancellation and focus behavior; no demonstrated net benefit.                                      |
| Citation/reference cards          | [citation list](../../src/modules/citationResultList.ts), [reference pane](../../src/modules/referencePane.ts)   | Rich metadata and domain actions in custom HTML                                 | Keep; consolidate shared metadata/action primitives only when genuinely identical.                                                                                               |
| Graph                             | [Map pane](../../src/modules/mapPane.ts), [SVG](../../src/modules/citationGraphSvg.ts)                           | Custom SVG and graph interactions                                               | Keep; no equivalent generic Zotero control established.                                                                                                                          |
| In-window feedback                | [feedback](../../src/modules/citationWindowFeedback.ts), [footer](../../src/modules/paneFooter.ts)               | Scoped status/alert footer, progress and contextual action                      | Keep. Replacing it with floating progress notifications would change the accepted non-focus-stealing, per-pane behavior.                                                         |
| Global alerts and confirmations   | [async actions](../../src/modules/asyncUiAction.ts), [notifications](../../src/modules/citationNotifications.ts) | Services.prompt and toolkit ProgressWindow                                      | Keep existing native mechanisms; do not create a second toast/modal system.                                                                                                      |
| Typography/theme                  | [native typography](../../src/modules/nativeTypography.ts), sharedWindow.css                                     | Native sizing adapter, shared tokens, theme/selection styles                    | Keep and reuse; loading Zotero styles does not by itself certify all custom controls.                                                                                            |

## Concrete dropdown findings

The helper sets a static aria-label from the control purpose (for example View).
Its paint function updates visible text but not that accessible name. A button
has no native select value semantics, so the current choice is not explicitly
represented in its accessible name. The menuitems have label/value but no
radio/checked state reflecting the current choice. These are confirmed source
omissions; actual announcements require assistive-technology verification.

Opening is wired to click. Native HTML button activation provides a baseline
for Enter/Space; there is no explicit ArrowDown/ArrowUp opening/focus policy.
This is a behavior to evaluate, not proof that all keyboard access is broken.
Popup open/close updates aria-expanded correctly. Existing native tests in
[citationCenterResize.test.ts](../../test/citationCenterResize.test.ts) cover
popup attachment and expanded-state transitions, not full physical keyboard or
screen-reader behavior.

A native menulist is plausible: the destination chooser already uses one in
this plugin. Before adopting it for the toolbar, verify dynamic hidden options,
renamed count labels, programmatic value updates, disabled states, popup focus,
command count, selected value announcements, compact width and pressed-filter
appearance. Current callers expect an HTMLButtonElement-like value API; a XUL
replacement requires an adapter, not a tag-name substitution.

If native menulist cannot preserve the toolbar contract without disproportionate
complexity, retain the native-popup menu button and explicitly provide selected
choice semantics, tested keyboard opening/focus return and correct disabled
behavior in its single shared helper.

## Original proposed order and acceptance

Steps 1-2 below are superseded by the completed native menulist unification;
do not restart the earlier comparison or HTML-button repair.
The platform acceptance criteria remain useful for future verification.

1. Exercise one year selector with native menulist in an isolated comparison;
   compare the current control with keyboard and assistive technology. Decide
   between native selection control and strengthened existing menu button from
   evidence. Do not migrate all four selectors before this result.
2. Apply the chosen dropdown contract to view/filter/year/level together. Check
   hidden choices after view switches, count-label updates, one command per
   activation, Escape/focus return and independent windows/closure.
3. Review button construction duplication. Share naming, disabled, tooltip and
   action semantics while preserving read/unread emphasis and existing layout.
   Avoid an abstract component framework or moving files solely for symmetry.
4. Assess sidebar keyboard traversal separately. Rows are already focusable
   HTML buttons; absence of listbox arrows alone is not a confirmed defect.

Validate on Windows and macOS, light/dark themes, native text scaling, 100/150/200%
Windows display scales or available macOS scaled displays, and narrow windows.
Verify long English/Chinese labels, forced colors where supported and keyboard
focus visibility. Screen-reader acceptance must use real assistive technology;
DOM attributes and synthetic events alone cannot establish it. Record unavailable
environments as untested. Run affected native regressions only after implementation.

## Upstream evidence and limits

[Zotero developer documentation](https://www.zotero.org/support/dev/zotero_7_for_developers)
describes the HTML/XUL/Custom Elements environment. The
[upstream element directory](https://github.com/zotero/zotero/tree/main/chrome/content/zotero/elements)
is an implementation reference, not a blanket stability promise for every
internal widget. This audit does not certify a replacement against every Zotero
version allowed by the manifest. In particular, do not adopt internal item-tree
or splitter machinery without a concrete supported-version evaluation.

## Display-detail review after unification (2026-11-10)

Source review plus the user's dark-theme screenshot; no light-theme, computed
geometry, contrast-ratio or physical-platform measurement was performed here.
No runtime changes or new export are made by this review.

| Priority     | Observation and evidence                                                                                                                                                                      | Suggested action and boundary                                                                                                                                                                                                                                                                                              |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| High         | sharedWindow.css and citationCenter.css explicitly clip non-wrapping toolbar rows. The right toolbar has overflow:hidden; native selectors can shrink while HTML buttons have flex-shrink:0.  | Exercise minimum width, long labels/counts and enlarged UI text. Essential trailing actions must remain discoverable. Horizontal scrolling or an overflow menu are options, but the current single-row/clipping policy is an earlier user decision, not an accidental new bug; changing it needs a concrete agreed design. |
| Medium       | citationCenterSidebarPaperOpacity returns .68 for unselected read rows; .cc-paper-loc adds .68 opacity. Their combined content opacity is approximately .4624, not a measured contrast ratio. | Consider reducing the two-layer dimming while preserving read/unread emphasis. Do not assume faint location text means the row is disabled. Measure before selecting new colors.                                                                                                                                           |
| Medium       | HTML buttons explicitly use --ct-font-13, padding 5px 10px, radius 6px and minimum height 28px; menulists use font:inherit and native geometry. The layout ancestor uses --ct-font-16.        | Measure computed font size, baseline and height in actual toolbars; investigate potentially different inherited size routes. Align typography/vertical rhythm with minimal host-aware rules, not forced native-control appearance. Screenshot alone does not prove the final sizes differ.                                 |
| Medium       | Custom buttons use one translucent gray recipe for both themes, while native selectors use host theme styling.                                                                                | Compare idle/hover/active/disabled/focus in both themes; prefer shared semantic host color variables with fallbacks if mismatches are demonstrated. Current screenshot is not evidence of a light-theme defect.                                                                                                            |
| Low          | Six right-toolbar controls share a uniform 6px gap despite serving view, filtering and action roles.                                                                                          | Consider slightly larger gaps between logical groups if users need clearer grouping; avoid extra labels/separators that consume width. This is optional visual organization.                                                                                                                                               |
| Verification | Custom :focus-visible draws outside controls; ancestor overflow:hidden can potentially clip that outline. Fixed-pixel padding coexists with scaling text.                                     | Tab through edge controls at narrow widths and enlarged UI text. Verify focus outlines and touch/pointing targets before claiming clipping or scaling failure.                                                                                                                                                             |

Do not change the accepted status colors or graph palette from this review.
Native selector arrow/selection-marker shapes may differ across platforms and
are not defects by themselves. Light/dark switching, Windows forced colors,
macOS, long Chinese/English labels and enlarged Zotero font size remain explicit
acceptance cases. Prior native test passes do not establish these visual claims.

### Display-detail repair scope (2026-11-10)

The user excluded toolbar overflow-policy changes and authorized the other
supported fixes. Implemented: remove compounded read-location opacity, align
native selector/HTML button text roles, scale toolbar minimum heights, use the
installed Zotero button base color with a backward fallback, inset HTML toolbar
focus outlines and remove sidebar dimming in forced colors. The local installed
Windows stylesheet defines --color-button differently for light/dark themes;
no new fixed palette was invented. Native controls retain their own appearance.
Optional larger group gaps were not added because they worsen excluded overflow.
Actual light/dark appearance and macOS remain desktop acceptance, not conclusions
from the supplied dark-theme screenshot. Status/graph palettes are unchanged.

### Toolbar appearance and divider follow-up (2026-11-10)

The user supplied evidence of unequal toolbar outlines and divider heights.
The installed Windows menulist CSS adds gradient background layers and its own
padding/radius; equal minimum heights did not unify those properties. The
shared toolbar now specifies matching outer skin and text-scaled control height,
and both headers use the same derived row height. Popup/selection machinery
is still native. The compact collapse toggle and semantic states remain distinct.
Computed-style regression compares header/control heights, background and radius
at default and 150% text size. Cross-platform visual acceptance remains separate.

Follow-up: the user screenshot still shows mismatched controls/dividers. The
installed default-profile XPI hash matches export 11101445 and includes the
expected CSS. Fresh native-window bounding rectangles align for divider bottoms
and first content edges; the 872-test run passed (local log:
.scaffold/logs/test-divider-probe.log). This does not reproduce or resolve the
user screenshot. Await full application restart feedback; stale styles are an
unconfirmed hypothesis, not an established cause.

Resolution: the user confirmed normal display after a full Zotero restart.
No further runtime/style changes were made. Package equality and the restart
outcome identify a runtime refresh issue, but do not isolate existing-window
state from stylesheet caching. Review same-version local UI updates after a
full restart; this acceptance covers the user environment only.

## Interaction/detail follow-up after toolbar acceptance

Source review, 2026-11-10; no new runtime/style changes in this pass.

- Priority: CenterSidebar.render unconditionally calls scrollIntoView even
  without an explicit reveal request. resultsDialog invokes render on citation
  invalidations and refresh completion. If the user scrolls the selected row
  out of view, a passive update can bring it back. The new scroll padding fixes
  edge spacing, not reading-position preservation. Separate explicit selection/
  filter reveal from passive updates; add a scrolled-away regression first.
- Visual hierarchy: cc-quiet uses whole-button opacity .78 while disabled
  buttons use .6. Check All and a secondary card action use quiet. This is a
  confirmed style distinction, not proof of failed contrast or user confusion.
  Prefer testing enabled/disabled side by side before changing the accepted
  palette; do not use opacity alone to communicate action priority.
- Maintenance: citationCenter.css still describes selectors as retaining host
  appearance before a later block overrides their skin; an earlier min-height
  rule duplicates the later shared control-height rule. Consolidate under one
  geometry owner when touching this code, retaining native popup behavior.
- Validation gaps: existing font/skin tests cover default and 150% metrics,
  not all visual states. Check keyboard focus on selected/read cards, focused
  dropdowns, and disabled controls in light/dark and forced colors on actual
  Windows/macOS hosts. Do not label these untested combinations as defects.

Keep the accepted no-wrap/clip policy, footer overlays, status palette and
compact collapse toggle unchanged. Card/action wrapping outside toolbars is
intentional. The graph focus outline is replaced by its own selection rings,
so outline:none there alone is not evidence of a missing focus indicator.

Implementation follow-up: passive sidebar render no longer calls scrollIntoView
without an explicit reveal request. Filter changes retain explicit navigation,
and empty lists clear pending reveal. Added a native overflowing-list regression
for manual scroll preservation plus explicit reveal. Secondary actions retain
full opacity; disabled opacity is unchanged. Duplicate toolbar min-height rules
and the outdated host-appearance comment were removed/corrected. Focus uses the
existing host-scoped focus-visible outline (inset in toolbars) and Map selection
rings; no new focus defect was established by this source review. Actual light/
dark, forced-colors and macOS state review remains untested.

Further state review: generic hover/active selectors had higher specificity
than the attention base, replacing its status background. Excluded attention
controls from generic rules and added enabled-only brightness feedback with
the existing status background. Reviewed card wrapping, location ellipsis and
existing focus rings; no additional confirmed defect in those paths. This
source review does not establish physical theme/macOS acceptance.

## Dropdown rendering and switching audit (2026-11-10)

Source/test review after filtered-count cleanup; no runtime edits in this pass.
Native command callbacks route view/filter/year/level to the respective model.
Citations use plain filter values, references and Maps use prefixed values.
showView synchronizes pane visibility, footer visibility, toolbar modes and
view selection. Selection/render generation guards and abort controllers guard
async citation results; Map callbacks check current sessions. Existing native
tests cover list/Map return, reference filter persistence, hidden interrupted
reads and retained graph camera state. Prior 873-test run is evidence for its
recorded revision, not a new exhaustive rapid-switch acceptance run.

Confirmed interaction inconsistency: the citation filter callback calls
model.setFilter then render, whose reading-position capture/restore always
preserves the old scroll/anchor. ReferencePane.updateView clears saved position
and scrolls to zero. A citation filter change can therefore start partway down
the new results or retain an anchor, despite resetting the batch to 50.
Repair: the citation toolbar requests a reading-position reset on explicit
filter commands, including reselecting a choice. Passive render calls retain
anchoring. The native overflowing fixture covers filter resets, batch resets,
Load More preservation and a surviving anchor after removal. Validation is
recorded in Unreleased.

Unread retention is intentional: manually marked-read cards remain under the
Unread filter until a filter command clears retained entries. Counts can then
differ from visible retained cards; do not silently remove this established
reading-preservation behavior. No count/model corruption was established.

Remaining validation: rapid switches during delayed reads across all four
views and native keyboard re-selection of an already selected choice. Do not
infer those pass solely from synchronous model tests. Screenshot still contains
the removed filtered count, so it cannot establish latest package/runtime state.
