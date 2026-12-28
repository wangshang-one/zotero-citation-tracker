# Status symbols beside native text

This plan retains the optical comparison and cross-platform acceptance work. On 2026-12-28 the user chose new
signs: the table below has them, and the sizes, the check mark and the dash in the later sections are history.
The confirmed mapping, 1em viewport, 2-unit stroke and CSS rotation are implemented
locally on 2026-11-10; visual proportions and physical-platform acceptance remain open.
Current rendering is owned by [the product design](../design/PRODUCT_BEHAVIOR_DESIGN.md#citation-status-rendering).
Scope is the item-column status symbols only. Collection monitoring indicators,
Map rings, data semantics and the accepted palette are outside this change.

## Findings

Source reviewed: `trackingColumn.ts`, its native tests, typography integration
and installed Zotero 10.0.8 application SVG resources. No new desktop measurements
or macOS execution were performed. The user screenshot is resized and cannot
establish actual CSS pixels, display scaling or installed font metrics.

- Unread text inherits row family/size at weight 600; other states use a fixed
  18px viewport over a 20-unit SVG. Font enlargement therefore changes their ratio.
- Current check centerline bounds are 7 by 5 units, or 6.3 by 4.5 CSS pixels.
  With round 1.7-unit stroke, the nominal painted envelope is about 7.83 by 6.03px.
  This is geometry, not a screenshot measurement or a font-ink comparison.
- The check centerline is centered at y=9.7; the exclamation's endpoints span
  y=7 to 14.5. Removing the former enclosing circle exposed both unused space
  and differences in vertical placement. Arrows occupy much more of the box.
- Current/pending opacity remains 0.72, selected states become fully opaque.
  Size, stroke, shape coverage and contrast must be assessed separately.
- Existing tests verify ring absence, inherited numeric text and retained icon
  size. They do not establish optical balance or native status-symbol scaling.

## Reference cases

- [Apple SF Symbols](https://developer.apple.com/design/resources/): multiple
  weights/scales and alignment with San Francisco demonstrate matching symbols
  to text as a family. Borrow that principle, not an SF Symbols dependency or
  a claim that Apple's native font alignment works automatically in Gecko SVG.
- [Microsoft Fluent system icons](https://fluent2.microsoft.design/iconography):
  separates regular/filled treatments and informational icons from interactive
  targets. These status cells convey information; toolbar/touch-target dimensions
  are not their appropriate sizing rule. Product-logo scaling advice does not
  apply to these symbols.
- [Adobe Spectrum](https://spectrum.adobe.com/foundations/icons-and-illustrations/using-icons):
  distinguishes canvas from painted icon area, provides small-list variants and
  discusses text alignment. Its warning against arbitrary rescaling reinforces
  the need to draw a coherent small-size family first. It does not prescribe
  our em ratios or a universal baseline offset.
- Installed Zotero `20/universal/checkmark.svg` has an unringed filled silhouette
  spanning x=1..19 and roughly y=4..16.38 in a 20-unit canvas. Its
  `16/universal/tick.svg` includes a ring and is unsuitable for the user's scope.
  Inspect native asset availability and context-fill behavior before adopting a
  resource URL; its existence in one installed version is not an API guarantee.

## Confirmed architecture and symbol mapping

Use native numbers plus one SVG status family. The user confirmed the following
shapes; exact proportions still need native visual review. Characters here only
illustrate shapes: status marks are SVG, not font glyphs or SVG text.

| State              | Confirmed representation  | Behavior                                   |
| ------------------ | ------------------------- | ------------------------------------------ |
| Unread             | Bell, number raised / 99+ | Since 2026-12-28; weight 600               |
| Current            | Outline bell              | Since 2026-12-28; no unread citations      |
| Checking           | Two turning arrows        | Since 2026-12-28; active checking          |
| Failed             | Exclamation in a circle   | Since 2026-12-28; attention color, tooltip |
| Not checked        | Outline bell with a z     | Since 2026-12-28; explicit status tooltip  |
| Unavailable        | OpenAlex mark with a ?    | Since 2026-12-28; hover-only with reason   |
| Unread unreadable  | Circle slash              | Always shown while the state is unreadable |
| Hidden/unmonitored | Empty                     | No enrollment change                       |

Since 2026-12-28, by the user's choice, a paper that OpenAlex does not have shows the
mark of OpenAlex with a question mark. The circle slash, rising from bottom-left to
top-right, stays for an unread state that cannot be read. The all-text-first proposal is
superseded.

Preserve localized tooltips and accessible names: symbols cannot communicate
every distinction unaided. Unavailable remains intentionally empty at rest.
No persistent long labels or new colors. Cross-platform consistency combines
stable geometry with each Zotero window's native typography, color and scale.

## Shared rendering contract

- Keep numbers in HTML, natural width, nowrap and 600 weight. Preserve 99+ and
  full-count accessible names/tooltips. Do not fit them into an icon square or
  restore Canvas measurements, placement caches or font observers.
- Other states use one small source-owned SVG family, with a common 20-unit
  grid, rounded caps/joins and currentColor. Use Zotero's no-ring checkmark as
  an optical reference. A host asset may replace a path only if supported-version
  availability and coloring are verified; do not mix unrelated icon collections
  or acquire a new font/icon-library dependency.
- SVG width and height follow the row font size F: 1em square is the first
  candidate, with 1.125em as a controlled alternative. Redraw internal paths
  together with resizing. Merely changing the current 18px box would shrink
  the already undersized check. Do not use devicePixelRatio as a multiplier.
- For tall marks, start painted height near 0.65F..0.8F and compare stroke widths
  1.8/2.0/2.2 in the 20-unit grid, initially 2.0. These are visual trial ranges,
  not standards or automatic acceptance thresholds. A horizontal dash stays low;
  do not distort every shape to identical bounding dimensions. Match visual
  weight to adjacent date digits rather than treating SVG stroke as font weight.
- Center all content in the existing column. Recenter paths inside their canvas,
  then compare actual glyph placement with native numeric text. Apply a small
  documented em offset only if evidence requires it; no per-OS/font-specific
  compensation, per-row DOM measurement, non-scaling-stroke or pixel-snapping.
- Preserve ordinary opacity/colors first: current and not-checked 0.72, selected
  foreground inheritance/full opacity, and existing forced-color rules. Assess
  contrast separately after geometry. Changing representation does not authorize
  reopening the accepted palette.
- Preserve localized cell title/aria-label and hide decorative children from
  accessibility APIs. Glyphs are not buttons and get no independent tab stop.
  Sorting keys, column identity/persisted width and monitoring state are unchanged.
- All nonnumeric states remain SVG, so the existing unavailable-only direct-SVG
  hover selector can remain. Review transition/reduced-motion and selected rules;
  the former plan to generalize selectors for Unicode status text is no longer
  required. Do not add unnecessary abstraction for a withdrawn rendering option.

## Implementation scope and exclusions

Change status presentation in trackingColumn.ts and the associated presentation
constant only where necessary; update native rendering/typography tests and
current records. Keep the 78px default and 58px minimum initially, checking actual
row/column bounds before any adjustment. Do not change business logic, language
strings, stored data, version or shared Center/Map typography for icon sizing.

Retire fixed-18px assertions. The signs changed on 2026-12-28; the tests check those of
[the product design](../design/PRODUCT_BEHAVIOR_DESIGN.md#citation-status-rendering), each by its own shape:
the sleeping bell before the first check, two turning arrows, the mark of OpenAlex with a question mark. Keep the numeric ring-centering audit retired.
No font downloads, Unicode fallback machinery, new settings or per-OS symbols.

## Checking animation

Start with clockwise CSS rotation at one turn per 1.4 seconds, linear and infinite,
only while checking. Rotate an inner SVG group around the canvas center (10,10)
using an explicit view-box transform reference. Do not rotate the cell or add
JavaScript timers. State changes and virtualized row reuse must remove animation
when checking ends. Keep data fetching and polling unchanged.

For prefers-reduced-motion: reduce, show the static open arrow with its checking
tooltip and accessible name. Test separately from unavailable's hover transition.
Inspect multiple simultaneous checking rows for stable layout and smoothness.

## Display and platform policy

- Resolution (1080p/1440p/4K) alone is not a sizing input. Test physical scale,
  pixel density, native text size and viewing appearance independently.
- SVG and CSS pixels follow Gecko's display scale. Do not multiply by DPR or
  manually round coordinates per monitor. Fractional Windows scaling needs
  inspection; it is not a reason to force all edges to integer CSS pixels.
- Do not use crispEdges or font-smoothing hacks for diagonal strokes. Native
  anti-aliasing differs across Windows/macOS and can still vary at equal DPR.
- Keep one scalable SVG family. Introduce small/regular optical variants
  only if measured default-size legibility requires them. No per-OS branching
  or screen-resolution-specific asset selection without evidence.
- Check actual row heights and density settings before accepting enlarged icons.
  They must not raise row height or clip. Extremely narrow columns should retain
  native clipping behavior; don't add per-row shrink algorithms or silently cap
  icon scaling while numbers keep growing.

## Implementation and acceptance sequence

1. In an isolated native Zotero window, create a comparison fixture with the
   current rendering and two redesigned SVG candidates beside native numbers
   (including a supported native checkmark reference). Both candidates use the
   confirmed mapping; compare proportions rather than alternative meanings.
   Put them alongside actual list text, dates, 1/8/11/88/99+ and mixed CJK/Latin.
   Include all statuses in ordinary, selected and inactive-selected rows.
2. Record requested/computed font family/size/weight, row height, glyph bounds, CSS scale
   and DPR. Inspect actual font faces with native developer tools where available;
   otherwise mark fallback-face identity unknown. Compare real-size screenshots, not only enlarged crops. Use optional
   pixel bounds to catch clipping, not strict ink-centroid equality as aesthetic
   acceptance. The retired ring-centering audit stays retired.
3. Refine geometry within the confirmed mapping first, stroke weight second, optional opacity
   third. Keep native number rendering unchanged. Keep default
   column width/minimum and user widths unless actual clipping justifies change.
4. Verify Windows display scales 100/125/150/200%, default and enlarged Zotero
   text, and supported density settings. Separately verify macOS Retina and a
   non-Retina external display where available, scaled display modes and monitor
   moves. Sample fractional scale combinations; don't claim a multiplied screenshot
   or Windows system-ui fixture proves real macOS rendering.
5. Add native regressions for live icon/text scaling without cell replacement,
   centered layout, bounds at sampled row/column sizes, state-specific circle/arc geometry, all states,
   selection/forced-color selectors and unchanged tooltips. Replace the fixed
   width=18 assertion with the new scalable contract. Verify unavailable hover
   targeting, checking-only rotation and cleanup on state changes/row reuse,
   reduced motion, localized accessible names, narrow columns and
   native-number typography. No number measurement cache.
6. Update current design/README/checklist/handoff and record actual evidence;
   build, lint, relevant native regressions and final local export. Missing Mac
   hardware is explicitly untested acceptance, not a fabricated pass. Remaining visual acceptance creates no new release gate.
