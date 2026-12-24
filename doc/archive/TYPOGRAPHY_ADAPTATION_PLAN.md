# Native typography and scaling adaptation

> Historical proposal, superseded by the 2026-11-10 implementation. Do not
> reimplement the steps below. Current rules are in the
> [product design](../design/CITATION_CENTER_DESIGN.md#native-typography); remaining
> desktop/macOS acceptance is in the
> [checklist](../validation/CITATION_CENTER_TEST_CHECKLIST.md#native-typography-and-scaling).
> [Unreleased](../../CHANGELOG.md#unreleased) records actual validation. Archiving
> this proposal does not assert that the cross-platform matrix passed.

This plan answers how Citation Tracker should follow Zotero typography across
computers without changing accepted layout and indicator semantics. It is the
requested source audit and implementation proposal, not an implemented change or
cross-platform acceptance claim. The current behavior remains in the
[product design](../design/PRODUCT_BEHAVIOR_DESIGN.md); delivery and next actions remain in
[the handoff](../../CODEX_HANDOFF.md).

## Evidence and actual gaps

The 2026-11-10 review inspected the current working tree over `4cb37b0` and the
installed Zotero 10.0.8 application resources, not a daily profile. Both the
Windows and macOS platform stylesheets bundled in `app/omni.ja` define the root
family as `system-ui,-apple-system,sans-serif` with a 13px default root size.
Reading the bundled macOS stylesheet does not establish rendering on a Mac.
Therefore the Center's existing `system-ui,sans-serif` is already substantially
aligned with Zotero; it is not evidence of a wrong or Windows-only font choice.

| Surface                          | Verified current implementation                                                                                               | Consequence / proposed scope                                                                                                                               |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Center host and shell            | `citationCenter.css` sets host 16px and shell `system-ui,sans-serif`; `citationCenterHost.ts` does not register UI properties | No explicit integration with live Zotero font-size changes; remove redundant family override, preserve intended default sizing while enabling native scale |
| Cards, toolbar, sidebar, footers | Shared/local CSS uses numerous 10–20px sizes, 600/700 weights, mostly unitless line heights                                   | Changing only the root font cannot scale these descendants; map roles to native-size-derived tokens                                                        |
| Item unread number               | `trackingColumn.ts` uses Arial 600, internal 11/9/7px sizes in a 20-unit SVG displayed at 18px                                | Font does not follow the native tree; font-aware fitting must retain ring dimensions and ink centering                                                     |
| Measurement cache                | WeakMap per document, key only size and label                                                                                 | Valid for the current fixed font; adopting variable fonts without extending/invalidation of the key would reuse stale metrics                              |
| Map years                        | CSS `sans-serif`; renderer assigns `10 * inverseCameraScale` pixels                                                           | Changing CSS font-size alone cannot override the renderer; UI scale and camera scale must remain separate                                                  |
| Other Map labels/cards           | Shared HTML badges plus CSS-sized SVG/context labels                                                                          | Audit both transformed and untransformed labels; do not scale node radii or citation-count colors with text                                                |
| Destination chooser              | Native XUL controls, platform styles, em-based widths; no explicit UI-properties registration in plugin source                | Verify native setup first; register the owned content root if needed, without restyling native controls                                                    |
| Preferences and popup menus      | Preferences inherit native headings/controls; native XUL popup path                                                           | Preserve host ownership; no blanket font overrides on document, menu or settings roots                                                                     |

Zotero documents interface font size separately from note fonts in its
[font-size guide](https://www.zotero.org/support/kb/font_size) and
[preference reference](https://www.zotero.org/support/preferences/hidden_preferences).
Do not use note/reader font settings as the plugin interface font source.

## Native integration contract to verify

In the inspected application, `chrome/content/zotero/xpcom/uiProperties.js`
provides `Zotero.UIProperties.registerRoot`, `set` and `setAll`. Registration
stores a weak reference, applies `fontSize` as rem and `--zotero-font-size`, adds
density/RTL properties, and dispatches non-bubbling `UIPropertiesChanged` on the
registered root. The host preference observer calls `setAll` when `fontSize` or
`uiDensity` changes. Native windows such as the bibliography and item selector
register their own content roots. Merely loading `include.js`,
`customElements.js` or applying `zotero-dialog` does not establish registration.
`Zotero.setFontSize` delegates to an explicitly deprecated helper in this version.

Use the host's own registration pattern, subject to runtime capability checks
and verification against supported Zotero versions. Do not present these inspected
methods as a guaranteed external API across all future versions. Do not access
`UIProperties._roots`, invent an unregister API, patch host preferences or inspect
private React trees. Register each owned content root once and dispose plugin
event/font-load listeners through existing window cleanup. The weak reference
does not remove the plugin's responsibility to release window references.

## Proposed rules

### Font family and weights

The chrome window's native family is the authority for its own HTML descendants.
Prefer inheritance over a second hard-coded Windows/Mac font stack or embedded
font. Remove the Center shell and Map-year overrides when native inheritance is
verified. Keep 600 for emphasis and 700 for existing badges as initial values;
these are requests to the font system, not promises that every platform supplies
an identical face. Test synthesized weights and multilingual fallback rather
than declaring one platform's glyph shape universally correct.

Do not copy a computed font string from the main window into every feature
window. Each window must remain independently valid when the opener closes or
another monitor changes scale. The native item-tree indicator is the exception:
it belongs to that main window and obtains the actual local tree font there.

### Font size and native scale

Register `#citation-center-host`, not an arbitrary nested card and not both host
and document root. Retain the native document root as the rem reference. Derive
role tokens from the inherited `--zotero-font-size` with a native fallback;
plain rem replacement alone would miss the registered content-root scale.
Convert explicit descendant sizes to these tokens in shared/local CSS.

At default native scale, preserve the present visual hierarchy as the initial
baseline: 13px controls/sidebar, 14px card title, 17px paper title, 12px metadata,
11px paths/footer and 10px badges. Inventory currently implicit 16px text before
removing the host's 16px rule; retain it through an explicit role where intentional.
Default-size calibration must be checked on each supported platform, not assumed
from Windows. Use unitless line heights and avoid nested em multiplication.

Do not multiply CSS sizes by devicePixelRatio. OS display scaling/Retina and
Zotero's interface font size are distinct mechanisms; the renderer already maps
CSS pixels to device pixels. Preserve native menus, settings and notifications.

### Bounded unread number

Resolve the native tree font once per window/typography revision, outside the
cell-render hot path. Use exactly the same family, weight, font settings and size
for Canvas measurement and SVG text. Retain the existing 18px viewport, ring path,
stroke and ink-based centering. This is font adaptation, not a reopening of the
previous status-digit centering redesign.

Use current 11/9/7 internal sizes as fit starting points, not unconditional values
for every new font. Measure both ink width and height, then reduce within a bounded
fit search to keep padding inside the ring for `1`, `7`, `8`, `11`, `88`, `99+`.
Do not let larger application text overflow the fixed icon or grow row height.
Keep the full count in existing accessible text/tooltip. If icon scaling is later
desired, it requires a separate explicit geometry decision.

Cache by label plus the complete effective typography signature/revision, with
document lifetime ownership. Invalidate on relevant native UI-property changes
and font readiness/loading changes; request the existing official column refresh.
Avoid per-row computed-style/DOM measurement, polling, asynchronous stale renders
or retaining closed windows. Do not enable tabular-number features only on SVG
unless Canvas measurement is verified to use the identical feature settings.

### Map text and layout changes

Read a typography-derived target label size in CSS pixels, then retain the
existing `targetSize * inverseCameraScale` formula. Update both font size and
label gap after UI-size changes. Keep graph camera, node positions/radii, core
markers, citation colors and retained selection unchanged. Audit core labels
inside inverse-scaled groups as well as year labels and HTML popover content.

Listen directly on the registered root for `UIPropertiesChanged` (it does not
bubble). Coalesce layout refreshes, including font-load completion, because a
font change may alter header width without resizing the outer window. Reuse
`CenterLayout.relayout` and existing Map resize/scale paths; do not rebuild lists
or issue network reads. Preserve user split ratio, focus, read state, scroll
anchor and Map camera.

Keep the established one-line/clipped toolbar policy, horizontal host scrolling,
overlay footers, sidebar folding and no native minimum window size. Scale text
and adjust text-dependent minimum heights/intrinsic sizes only where necessary;
do not mechanically convert divider widths, all padding or graph geometry to em.
Check fixed 24px controls, clipped badge rows, 66px sidebar minimum and footer
height limits for actual collisions before altering their dimensions.

## Implementation sequence and completion criteria

1. **Native baseline probe.** Use disposable profiles to measure computed family,
   size, weight, row height and root registration at default/larger font sizes,
   before and after window opening. Include Center, chooser, main tree and Map.
   Establish supported-version behavior before choosing a narrow fallback.
2. **Window text integration.** Register owned roots and introduce scoped size
   tokens; retain native family inheritance. Verify default appearance and live
   multi-window size changes. Add ownership/cleanup regressions.
3. **Unread font adaptation.** Implement window-owned font resolution, bounded
   fitting and cache invalidation. Verify glyph ink and selected colors, including
   late font availability and reopening windows; preserve the column hot path.
4. **Map and layout integration.** Reconcile UI-size changes without changing
   camera/selection/history or manual splits. Check year/core/card/footer text,
   pause/continue controls and fullscreen with enlarged text.
5. **Platform acceptance and delivery.** Build, lint, typecheck source/tests and
   run targeted native regressions sequentially. Export only after these checks.
   Record Windows and macOS outcomes separately; a Windows run cannot validate
   macOS. Missing hardware is untested scope, not a fabricated pass or a new
   blanket release gate.

Acceptance samples should include English, Chinese, mixed CJK/Latin, accented
names, Greek/math symbols, rich titles, long paths and every unread number width.
Use actual available Zotero size choices and Windows 100/125/150/200% display
scaling plus macOS Retina/default/scaled modes and monitor moves where available.
Check active/inactive selection, light/dark and forced colors without changing
the accepted palette. Cover window open-before/open-after size change, two feature
windows, close/reopen and disable/re-enable. Existing 104 UI tests validate their
recorded indicator/relationship scope, not this unimplemented typography proposal.

## Boundaries and unresolved choices

No current report establishes unread glyph clipping, a broken macOS font, or
system-ui rendering incorrectly. Proven findings are source configuration gaps;
the baseline probe determines their actual effect. The immediate recommendation
is to integrate native text-size behavior first, then adapt bounded numeric and
Map rendering, rather than select a fashionable replacement font.

No new font preference, bundled font, UI framework, service-lifecycle refactor,
palette revision or automatic data migration is included. Exact token ratios,
fallback behavior on unsupported hosts and the fitted numeric minimum remain
implementation decisions requiring measured evidence. Do not turn this plan into
an instruction to implement unrelated deferred work.
