# Map theme adaptation plan

## Scope and decision boundary

The user requested system/window-following Maps on 2026-09-27 and authorized
implementation after reviewing the consolidated repair scope. T1-T6 and E1-E3
are implemented locally as a theme trial. Current runtime behaviour belongs to
[the product design](../design/CITATION_MAP_DESIGN.md#map-views-and-reads). This plan
retains the repair rationale and remaining desktop acceptance; code existence
and computed-style regressions do not establish visual acceptance. The original
fixed-dark direction is superseded. Graph layout, discovery and footer behaviour
remain outside this repair.

## Theme ownership and invariant meanings

Use the actual Zotero window theme: when Zotero follows the OS, the Map follows
it; a manually chosen Zotero theme takes precedence so the toolbar and graph
do not disagree. Avoid a separate theme preference.

Keep citation colour/size mapping, logarithmic normalization, scope ceiling,
filters, membership, monitoring, unread semantics and arrow direction unchanged.
Retain the inferno body ramp in both themes. Light-theme marks must distinguish
states without relying on white glow against a white canvas. Unknown counts
remain neutral, not the low end of the citation ramp.

## Candidate materials

Hex colours are trial starting points, not measured acceptance values. Derive
canvas, text and label outlines from native theme colours where possible.

| Element                       | Light candidate                                       | Dark candidate                               |
| ----------------------------- | ----------------------------------------------------- | -------------------------------------------- |
| Canvas                        | Native neutral light surface, approximately `#f7f8fa` | Native dark surface, approximately `#1e1e1e` |
| Ring guides                   | Cool grey, about 0.15-0.20 opacity                    | Existing faint neutral dashed guides         |
| Year labels                   | `#606a78`, canvas-coloured outline                    | Light neutral, canvas-coloured outline       |
| Resting edges/arrowheads      | `#5b6472`, about 0.55 opacity                         | Existing light grey, about 0.45 opacity      |
| Related upstream edges        | Deep amber `#b7600c`                                  | Existing warm orange                         |
| Related downstream edges      | Deep blue `#2563b8`                                   | Existing bright blue                         |
| Unknown-count body            | Medium neutral grey                                   | Existing dark neutral                        |
| Selected outline/core reticle | Dark graphite                                         | Existing light outline/reticle               |
| Unread corona                 | Amber-gold with a darker warm visible band            | Existing luminous gold                       |

Use the same related-edge width in both themes and adjust opacity/colour
together after testing dense graphs. Arrowheads must sample the corresponding
edge colour. Retain selection dimming; tune the light-theme amount so unrelated
nodes remain locatable. Year label outlines must match the actual canvas.

## Light-theme nodes and marks

- Bodies keep the citation ramp and sphere model. Add a subtle neutral contour
  so the pale yellow end stays distinguishable from the canvas; keep shading
  restrained rather than globally darkening the ramp. The colour bar uses the
  same untouched stops and a visible subtle border.
- Replace white-only membership atmosphere with a soft blue-grey contour/
  soft halo in light mode: faint for a library copy, stronger for monitoring.
  Prefer a soft gradient band over an additional hard ring.
  Preserve the existing two-step treatment beside an unread corona. Do not
  introduce green/blue body fills or reuse relationship colours for membership.
- Make unread marks a distinct amber corona with the existing reach and gentle
  breath. Replace the dark-sky black shoulder with a restrained warm separation
  in light mode, avoiding a harsh black rim. A still frame or reduced motion
  must retain a conspicuous unread cue, including on a pale highly cited node.
- Put the selected outline on the body boundary instead of adding an outer
  ring beside the atmosphere. Use a graphite main edge plus a very fine light
  inner edge in light mode, legible on both dark and pale bodies. This is one
  compound contour, not two separated status rings. Do not
  overwrite the citation fill or merge selection with monitoring marks. Keep
  each numbered core's four-tick reticle as its separate identity cue.

Exact contours, offsets and opacity require small/large-node desktop review;
they must fit the renderer's size accounting and cannot increase node size
according to monitoring or selection in ways that imply a different count.

## Mark hierarchy and combined states

Retain the existing size budget: bodies currently have radius 10-20 screen
pixels, atmosphere reach is 1.4 radii, unread corona reach is 1.9 radii, and
root ticks sit outside those marks. Selection stays near the body boundary.
No added free-floating dot, badge or third hard ring is proposed.

| State combination                    | Intended readable result                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Ordinary external/unknown membership | Citation body and quiet contour; unknown membership has no false local mark                                   |
| In library                           | Body plus faint neutral atmosphere                                                                            |
| Monitored                            | Body plus stronger neutral atmosphere                                                                         |
| Unread external work                 | Body plus separate amber corona                                                                               |
| Unread local/monitored work          | Body, neutral atmosphere and amber corona; retain the existing local/not-local simplification beside a corona |
| Selected monitored unread work       | Above marks plus body-boundary selection contour; no new outer ring                                           |
| Any root combination                 | Above marks plus the same four outer ticks                                                                    |

Visual priority is selected-node/relationship identification, then readable
unread state, then quiet membership. During selection, unrelated unread marks
must remain identifiable without lighting every alert to the same strength as
the selected node. Adjust dimming after checking this combination; do not assume
the existing 0.22 group opacity works on light.

Maintain a sphere with a restrained highlight and shadow in light mode; a
neutral outline establishes pale-body boundaries without changing ramp colours.
Avoid shadow/glow filters per node: the shared SVG gradient approach stays.
No new animation is proposed, and all extra contour layers are noninteractive.
Keyboard focus should have a stable visible boundary without adding yet another
status ring or persisting pointer-focus highlighting.

## Dense graphs, labels and contrast calibration

Begin with stable theme tokens rather than density-dependent thresholds that
change as filters hide nodes. At rest, edges are quiet 1px strokes; related
edges keep the existing 1.5px width, with about 0.85 opacity as the light trial.
When selected, dim unrelated edges rather than making the selected hub thicker
or opaque. Preserve curves, direction, arrow size and endpoint gaps.

Keep year-label placement and drawing order. Canvas-coloured outlines help
labels near connections; do not move them forward over bodies to solve theme
contrast. Scale and corner-control text use readable theme foreground with
independent opacity, rather than fading the whole widget and its labels.
The colour bar needs a subtle boundary at its pale end, matching body contours.

The following calculations use sRGB alpha compositing against the proposed
`#f7f8fa` canvas and the WCAG relative-luminance formula. They are arithmetic
design checks, not measured native rendering or an accessibility conformance
claim; actual Canvas colours, anti-aliasing and surrounding coloured bodies
still need review.

| Candidate                                          | Approximate contrast against candidate canvas |
| -------------------------------------------------- | --------------------------------------------- |
| Year/secondary text `#606a78`, fully opaque        | 5.16:1                                        |
| Upstream `#b7600c`, 0.85 opacity                   | 3.33:1                                        |
| Downstream `#2563b8`, 0.85 opacity                 | 4.13:1                                        |
| Amber corona's strong band `#a7650b`, 0.90 opacity | 3.71:1                                        |

Only the corona's visible band uses the last candidate; its surrounding fade
remains gradual. Ordinary edges and decorative guides are deliberately quieter.
Measure critical contours against their immediate node fill as well as canvas,
especially low-count dark bodies and high-count pale yellow bodies. If the
native theme uses a different surface colour, recalibrate these values.

## Interaction and first trial boundaries

Use native theme foreground for popup text, tooltip content and corner controls;
avoid applying whole-group opacity to their text. Keep card layout and glass
footer parameters unchanged during this trial. Theme change has no colour
transition animation, refit or layout animation, and opens no notification.

The first implementation should include all canvas/text/edge/body/state-mark
tokens together so no intermediate build leaves white monitoring marks
invisible. Review sparse and dense fixtures before revising numerical values.
Do not add theme controls, a permanent on-canvas legend, auto-collapsing marks
or dynamic density scaling in this pass. Hover text and the existing node card
continue to provide exact citation counts and state names.

## Consolidated findings and repair scope

The source review covers [the renderer](../../src/modules/citationGraphSvg.ts),
[the pane](../../src/modules/mapPane.ts),
[the Map stylesheet](../../addon/content/citationCenter.css) and
[shared components](../../addon/content/sharedWindow.css). A missing requested
feature, a confirmed source omission and a prospective regression are different
findings. The rows below describe pre-repair findings and the chosen remedies;
the repairs are implemented locally, with native visual acceptance still open.

| ID  | Classification                      | Finding                                                                                                                              | Proposed treatment                                                                                                                       |
| --- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | Requested theme feature             | Fixed canvas, label outlines, edge heads and gradients do not follow the window theme.                                               | Introduce one window-theme source and Map-local semantic materials; update CSS and SVG defs together.                                    |
| T2  | Calibration risk                    | Gradient opacity, breath, deep opacity and unrelated-node dimming compound; changing the dark canvas also lowers low-count contrast. | Calibrate composed marks in both themes; separate important state visibility from ordinary-content dimming when required.                |
| T3  | Layer/focus risk                    | A new inner selection edge can be covered by sphere shading; deep/unrelated group opacity can suppress selection/focus marks.        | Paint selection above shading; preserve alignment and readable keyboard focus without changing selection or input targets.               |
| T4  | Theme-update risk                   | A redraw can disturb drag capture, camera, animation or suspended views; host theme signalling is unverified.                        | Update presentation in place, reconcile returning views and release any required listener with its window.                               |
| T5  | Popup continuity risk               | General pane rendering replaces popup children; using it for theme updates risks scroll and action-focus continuity.                 | Bypass general rendering for theme-only changes; retain the existing scrim and dismissal model.                                          |
| T6  | Fallback/style-scope requirement    | Graph colours can leak into shared UI; forced colours can override heat fills and gradients.                                         | Scope tokens/selectors to Map materials, provide an honest system-colour fallback, check both graph directions.                          |
| E1  | Confirmed text omission             | Node accessible names contain title/membership but omit monitored/unread state.                                                      | Reuse localized state words in accessible names and keep them synchronized without focus/read-state changes.                             |
| E2  | Calculated shared-component issue   | Several small white-on-colour badges miss the proposal's 4.5:1 text target.                                                          | Adjust shared badge fills modestly, preserving hue, meaning and all callers; validate separately from Map materials.                     |
| E3  | Confirmed evidence-display omission | `map-disputed` has no paint rule; the edge tooltip contains identities/timestamps without explicit dispute wording.                  | First add localized dispute wording to the existing tooltip while preserving supporting evidence; defer a permanent line pattern/marker. |

T1-T6 form the theme adaptation package. E1/E3 are small, independently testable
text improvements recommended in the same work sequence. E2 belongs to shared
components and receives a separate change/validation scope. Runtime implementation was subsequently authorized; publication is not part of this task.

### Pre-repair evidence and calibration limits

- The body mapping starts at `CITATION_SCALE_FLOOR = 0.35`, not raw inferno's
  black stop. Its lowest sample is `rgb(127, 30, 107)`. Flat-fill contrast is
  about 2.03:1 against current `#12131a` and 1.83:1 against trial `#1e1e1e`.
  Dark materials therefore need calibration too; do not change count mapping
  to compensate for a lighter canvas.
- Atmosphere stops peak at 0.45, multiplied by 0.3 for an ordinary library
  copy. Corona stops, the 0.55 animation trough and unrelated group opacity
  0.22 also compound. Deep-node opacity is 0.78 and currently still applies
  to a selected deep node. The candidate-colour table above omits these layers.
  It cannot establish final state visibility.
- With current 10px bold white badge text, flat-fill ratios are approximately
  3.92:1 on unread `#0f8f91`, 4.25:1 on local `#2e8b57` and 4.48:1 on grey
  `#777777`. Trial fills `#0d8082`, `#287e4f` and `#727272` respectively compute
  to about 4.74:1, 5.01:1 and 4.81:1. They are starting points, not final
  colour approval. Check parent opacity, hover/read/disabled presentation and
  all shared-component callers before accepting them.
- These are sRGB arithmetic checks, not measured native appearance or an
  accessibility conformance claim. Native theme colours and actual rendering
  still need verification.

### Preserve these existing behaviours

These are regression constraints, not defects to fix:

- Keep logarithmic count normalization, the 0.35 ramp start, whole-scope maximum,
  10-20px body radii, sampled colour bar and citation fills. Known zero and
  unknown share minimum size but have different fills. Hide the bar when the
  whole-scope maximum is zero, including an all-known-zero graph.
- Keep atmosphere reach 1.4 radii, unread reach 1.9 radii, root ticks, 8px arrow
  size, body-radius-plus-4px endpoint gap, curves and drawing orientation.
  Trimming to the outer corona could hide short edges and is not part of this
  repair. Years stay behind bodies at their existing positions.
- Keep the existing local/not-local simplification beside an unread corona.
  Preserve sphere breathing, reduced-motion static cues and `map-match`'s
  renderer contract; the pane currently supplies no matches. Add no hover
  scaling, permanent legend, free-floating badge or new animation.
- Keep the motion cutoff at more than 30 whole-scope unread IDs passed to the
  renderer, even when few are visible after filtering. Keep the existing
  200-scope-node/2,000-visible-edge presentation guards. These are not measured
  performance guarantees; a visible-only motion budget is a separate proposal.
- Keep a selected work while a filter hides it; clear selection when it leaves
  the scope. Preserve the hidden-work message and context root. An absent
  visible selected contour is not by itself a theme failure. Do not clear
  filters or select the root to make a contour appear.
- Keep the popup non-modal: toolbar/sidebar/footer remain reachable. Retain
  outside-click/Escape dismissal, selection after dismissal, and existing
  footer status/overlay positioning. Its current black 0.30 scrim and 0.34
  shadow may be recalibrated as material, not removed incidentally.
- Keep shared badge meanings: a teal unread text badge and gold graph corona
  need not have identical colours. Do not change metadata, evidence, monitoring,
  reading state, network transactions or session ownership for theme updates.

## Repair sequence and remaining acceptance

### Step 1: Verify the native theme source (T1, T4)

The installed Zotero Run JavaScript and CSL tools use the window's
`matchMedia('(prefers-color-scheme: dark)')`. This supports trying that signal,
not assuming that this plugin's window receives manual-theme changes correctly.
Compare it with native surface tokens and computed scheme under automatic,
forced-light and forced-dark Zotero settings, including multiple windows and
first paint. Prefer coherent inherited CSS tokens if sufficient. Add one
window-owned listener only when verification shows it is needed, with cleanup
on close and reconciliation on hidden-view return. Do not add theme polling,
parallel preference/DOM observers or a guessed OS-only fallback.

Implemented: native Windows Zotero 10.0.3 manual light/dark changes drive
inherited surface/def tokens through the window media query. No plugin theme
listener was necessary. Physical OS changes in automatic mode and other hosts
remain acceptance work.

### Step 2: Complete Map materials and visibility (T1-T6)

Affected implementation: Map CSS and SVG heads/gradients/contours; pane/window
integration only where needed for the verified theme signal.

- Add semantic materials for canvas, text/year outlines, guides, plain/related
  edges and heads, sphere lighting, unknown fill, atmosphere, unread gradient,
  selection/focus, reticle, popup scrim/shadow and scale border.
- Keep these local to the Map; do not override native shared background/text
  variables on the whole window or paint every SVG path. Corner icons retain
  `currentColor` and shared actions retain their component styles.
- Draw the selection compound contour after shading in the same inverse-scaled
  shell, with `pointer-events: none`. Keep it aligned during breath/zoom.
  Focus is readable on an unrelated deep node without selecting it or changing
  its relation colours. Reuse one boundary treatment where possible instead
  of multiplying status rings.
- If needed, replace blanket parent dimming with bounded channel opacity so
  essential marks survive. Removing group opacity changes alpha compositing
  between overlapping layers: compare dense fixtures before accepting this.
  Do not move all coronas to a global overlay above other nodes' bodies.
- Theme updates must bypass renderer rebuilds and `MapPane.renderDetail()`;
  preserve actual active-element identity, open-card scroll position, camera,
  pointer capture, selection, filters and animation phase. Returning sessions
  create their normal drawings using current materials.
- Calibrate both themes at animation extremes. Check arrow visibility inside
  glows without changing gaps. In forced colours prefer stable system-colour
  shapes/text and suppress a colour key if its mapping has been overridden;
  do not globally opt out of system colour adjustment.

Implemented: complete local material trial with independently composited bodies
and essential marks. Native continuity and computed-style regressions pass;
combined-state desktop appearance remains unaccepted. No geometry or new
ordinary-mode status glyph is introduced.

Desktop feedback: the user accepted the dark appearance and requested softer
light monitoring halos and cleaner unread colour. The light-only revision uses
blue-grey air with lower strength and gold-orange with a pale warm shoulder;
the product design owns its parameters. The revised light appearance still
needs desktop review, including combined states in dense graphs.

The subsequent selected-state trial keeps light bodies opaque and softens them
with a canvas-coloured wash; unrelated edges are fainter. This addresses edges
showing through translucent bodies in the user's selected-node screenshot.
Dark presentation is retained. The product design owns current wash/opacity
parameters; revised ordinary and selected appearance still need desktop review.

### Selected-neighbourhood layering review

The user rejected the opaque-body trial's selected appearance: the selected
node and its direct citing/referenced neighbours must be foreground bodies,
with incident edges above those bodies; unrelated bodies/edges must be behind
and blurred. Review of the preceding trial found all edges preceding node groups,
and selection changing only classes/markers, never painting order. Opaque light
bodies therefore hide even highlighted incident edges. The root exemption also
leaves an unrelated root clear, while depth-based dimming still affects related
deep nodes. Existing tests verify colour/identity continuity, not this layering.

Implemented repair scope: explicit background/foreground paint order, one consistent
direct-neighbour classification for initial render and in-place selection,
foreground suppression of depth dimming, and bounded background blur. Keep
unrelated unread cues identifiable within the background rather than promoting
their whole nodes. Clearing selection must restore ordinary presentation.
Moving edges above bodies also requires trimming their source ends: current
paths previously began at source centres and relied on bodies to hide that segment. Preserve
target arrow clearance/direction and native node hit targets, focus, camera,
drag capture and animation continuity. The authorized local repair now updates
paint order in place, trims both ends, and keeps separate evidence hover targets
behind bodies. Runtime parameters belong to the product design; desktop visual
acceptance, especially blur and dense crossings, remains open.

Further review boundaries for this repair:

- Edges previously had default SVG pointer hit testing; moving them above
  bodies can intercept node click/contextmenu/drag. Preserve evidence tooltip
  access without allowing foreground decorative strokes to block node actions.
- Initial drawing and `setSelection()` previously duplicated neighbour classification.
  Use one classification/order policy for both; cover switching nodes, clearing,
  redraw and filtered/hidden selection. Keep retained hidden-selection semantics
  rather than silently changing selection ownership.
- Two-ended trimming requires a new short/overlapping-edge guard and curved
  endpoint checks. Do not reverse a path or point at the wrong body. Keep arrow
  size/gaps stable through zoom and dragged-node geometry updates.
- Moving existing node groups can disturb native focus, keyboard traversal or
  CSS animation continuity even without recreating them. Verify these explicitly;
  do not rely solely on element identity assertions.
- Background blur must stay screen-sized, use bounded filter extents and avoid
  clipping glows. It must not blur the entire SVG, foreground, year labels or
  popup. Measure dense cases before accepting a costly per-node filter; respect
  forced-colour readability and keep background nodes operable.
- Previous selection tests assumed unchanged DOM order and geometry. Replace
  those assumptions with stable identity/interaction checks plus explicit layer,
  endpoint and restoration assertions. A two-node graph alone cannot exercise
  an unrelated node blocking a highlighted edge; include crossing/overlap cases.

### Post-implementation detail review (2026-09-28)

The layered view passed the first regressions. The review below identified
follow-ups distinct from desktop visual acceptance; the first and the
unchanged-scale style-write portion of the fourth are now implemented locally.

1. **Measured selection cost (priority 1).** In the same Windows Zotero 10.0.3
   synthetic 200-node/2000-edge fixture, pre-layering selection samples were
   1.53-2.64ms; layered samples span 27.76-55.76ms across final/diagnostic
   full runs. Render samples also rose (roughly 47-58ms to 62-119ms). These are
   synchronous fixture measurements, not frame-rate evidence. `applySelection`
   appends all 2000 hit paths, 2000 painted paths and 200 node groups on every
   selection, and reapplies animation phase to moved nodes. Fading up to 2000
   edges with separate CSS blur filters can add paint work that the fixture does
   not time. The repair keeps fixed paint layers and moves only edges/nodes whose
   relation changes; one background-edge layer carries blur. The same native
   fixture now records 1.25-3.18ms for 200 nodes/2000 edges (five samples),
   down from 27.76-55.76ms in the preceding layered runs. These samples include
   synchronous layout reads but not physical frame pacing or desktop paint.
2. **Tab-entry focus risk (priority 2).** The renderer records every document
   `Tab`, including outside the graph. For 100ms, a subsequent programmatic
   `focusin` from outside is redirected to the graph's first/last node. This is
   code-path evidence of a possible focus override, not an observed user
   failure. Scope entry detection to genuine native graph traversal and test
   toolbar/card Tab immediately followed by restoration to a specific node.
   A proposed origin-based correction was withdrawn: in the unfocused native
   test window, scripted SVG `.focus()` changed `activeElement` without the
   `focusin` sequence the correction depends on. It therefore did not validate
   real keyboard entry. Keep the existing internal Tab handling and verify
   physical entry/restoration before changing this path.
3. **Pointer/tooltip verification gap.** The visible foreground path has
   `pointer-events: none`; a second transparent 8px hit path remains behind
   bodies. Computed pointer style and DOM order are tested, but actual
   `elementFromPoint`, native tooltip hover and click/right-click/drag at a
   crossing sphere have not been exercised. Verify those gestures before
   concluding the overlay is interaction-safe; the doubled paths also add DOM
   and hit-test cost in the largest allowed graph.
4. **Pan and zoom work.** `viewBox()` rewrites the `--map-edge-blur` custom
   property before its unchanged-scale early return, including on each pan
   move. The two-ended Bézier trim performs 40 binary-search iterations per
   edge on redraw/zoom (and incident edges during drag). The current tests
   validate geometry and selection cost, not sustained pan/zoom frames. Avoid
   unchanged style writes and profile large-map zoom/drag before reducing
   geometric precision.
   The unchanged-scale custom-property write is removed. Geometry precision
   remains unchanged pending large-map zoom/drag measurements.
5. **Visual/accessible state.** Confirm that background blur neither clips
   unread coronas nor obscures focus on unrelated nodes in both themes and at
   different zoom levels. Forced-colour and physical screen-reader behaviour
   remain unverified; no conformance claim follows from computed styles.

### Step 3: Repair missing state/evidence text (E1, E3)

Affected implementation: renderer/pane state-label construction, edge tooltip
text and [English](../../addon/locale/en-US/addon.ftl)/
[Chinese](../../addon/locale/zh-CN/addon.ftl) localization.

Reuse membership/monitoring/unread words in node accessible names, and a shared
state formatter where this avoids divergent descriptions. Theme changes do not
rewrite names; actual state updates synchronize them without moving focus or
marking a work read. Add an explicit localized dispute statement before the
existing edge evidence/timestamps only when the edge is disputed. Preserve
normal edge wording and all timestamps. No new on-canvas colour/line pattern.

Implemented: localized node state names and edge dispute wording, preserving
evidence dates and normal edge descriptions. Native assistive-technology
behaviour is untested.

### Step 4: Repair shared badge contrast (E2)

Affected implementation: the shared badge fill rules, not a Map-only override.
Try the three darker fills above, keeping white text, existing hue/state meaning,
size, padding and interaction. Review callers in sidebar/result/popup surfaces,
light/dark themes and read/disabled/hover combinations. Do not globally remove
read-state opacity to make the arithmetic pass. Revise the component treatment
if composed text fails; record such a change explicitly.

Implemented: shared CSS and citation-list inline presenters use the same darker
fills. Regression checks cover white-text colour arithmetic after badge creation
and library-status refresh, plus native computed popup colours in both themes.
Composed/dimmed desktop text readability remains a visual acceptance item.

### Step 5: Validate, document and deliver the trial

- Extend meaningful renderer regressions for state text/dispute wording and
  presentation updates preserving DOM/camera/drag state. Extend native
  relationship-window fixtures for actual theme switching, focus/scroll and
  shared styles; use existing suites rather than a duplicate test entry point.
- Run `npm run build`, `npm run lint:check` and the relevant renderer/native
  regressions after runtime changes. Build includes source/test typechecking.
  Mechanical tests cannot replace native visual review or confirm screen-reader
  behaviour. Record untested observations honestly.
- Compare fixed sparse/dense and combined-state graphs in both Map directions,
  same camera/data/selection/motion phase. Check both sides of the unread cutoff,
  whole-scope limits, zero/unknown counts and filtered hidden selection.
- Update the owning product design, maintained checklist, Unreleased validation
  and handoff to reflect only implemented/tested behaviour. Run strict record
  checks over the task range. Export a review XPI with `npm run export:local`
  after code validation, using the project delivery directory and naming rule.

Keep theme materials, state/evidence text and shared badge fixes independently
reviewable. If one regresses, remove or revise that scoped diff while preserving
other pending/user work; do not revert the entire accumulated working tree.
Keep any rollback evidence under `.scaffold/baselines/`, separate from the
installation export. No version bump, commit or publication is implied.

## Validation before acceptance

- Compare themes on the same synthetic graph with identical data/layout.
- Check smallest/largest and unknown-count nodes; very pale and very dark ramp
  ends; library/monitored/unread combinations; selected root and deep nodes.
- Check years over bodies, resting/selected edges, arrowheads, crowded hubs and
  colour-bar text. Ordinary text should meet a 4.5:1 contrast target; verify
  critical state marks against their immediate surroundings. Ring guides may
  remain deliberately quieter than data-bearing marks.
- Check greyscale/static and reduced-motion presentation: colour/animation
  cannot be the only way to identify the active/unread state.
- Change the OS theme in Zotero's automatic mode and change Zotero's theme
  manually, including hidden-view return/fullscreen, without camera or focus
  loss. Validate redraw work and scrolling/Map performance in the native host.
- Check first paint, simultaneous windows, repeated open/close, popup scrim,
  dimmed keyboard focus, short edges inside glows, and forced-colour fallback.
  Measure composed state marks at animation extremes; the candidate colour
  calculations alone cannot satisfy this acceptance.
- Include all-unknown/all-zero and filtered small graphs, unchanged sampled
  ramp/scale, dark low-count bodies, accessible state labels and active-drag
  theme switching. Preserve non-modal popup focus/dismissal and existing footer
  status behaviour.
- Verify Map-only style scope, both Citations/References directions, unchanged
  shared badge semantics and open-card scroll/active-element continuity during
  theme-only updates.
- Include retained hidden selection/context roots and scope-unread counts over
  the motion cutoff with few visible alerts. Preserve disputed-evidence flags;
  no new dispute presentation is claimed by this theme proposal.

Runtime changes implement the repair sequence. Candidate materials remain a
trial pending desktop review. Native computed-style/continuity tests are not
screenshots or a system forced-colour/screen-reader acceptance result.
