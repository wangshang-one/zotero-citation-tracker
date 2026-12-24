# Citations Center host migration plan

> **Historical migration plan, frozen 2026-10-26.** The native chrome host,
> popupset, extracted styles and shared presentation are implemented; the later
> Center/Map merges superseded this plan's separate-window structure. Current
> behavior and geometry belong to the [product design](../design/CITATION_CENTER_DESIGN.md#citation-tracker)
> and [focus design](../design/CITATION_WINDOW_FOCUS_DESIGN.md). Remaining native menu,
> visual and platform acceptance belongs to the [Center checklist](../validation/CITATION_CENTER_TEST_CHECKLIST.md);
> freezing the plan does not mark those checks passed. See the
> [handoff](../../CODEX_HANDOFF.md) for current work. The original body is retained below.

On 2026-09-22 the user decided to migrate Citations Center to the native chrome
window architecture already used by References Center and Citations Map before
continuing detail optimization, so later polish is done once. This plan owns
that migration's stages, boundaries and completion criteria. Engineering status
belongs in [the handoff](../../CODEX_HANDOFF.md); implemented behavior belongs in
[the product design](../design/CITATION_CENTER_DESIGN.md#citation-tracker).

## Why migrate

Citations Center is the only window still hosted by the plugin template's
`ztoolkit.Dialog` helper: an `about:blank` HTML document with the interface
built from `TagElementProps` objects and every style inlined per element. The
structural costs are documented failures, not preferences: no native popup
machinery (the HTML-hosted XUL menu in `nativePopupMenu.ts` cannot scroll, per
[AGENTS.md](../../AGENTS.md)), no Zotero theme variables, and a visual constant
set that must be maintained twice since References Center and Map read theirs
from stylesheets. References Center and Map already use real chrome windows
(`referenceCenter.xhtml`, `paperMap.xhtml`) with feature stylesheets and native
`popupset` menus.

## Boundaries for every stage

- No product behavior change: window registry keys, entry/reveal routing,
  filters, reading positions, refresh/import flows, notification coverage and
  geometry preferences keep their current contracts.
- Element IDs, `data-*` hooks and localized labels stay stable; the native
  suites and isolated tests must pass unchanged except where a stage's notes
  say a fixture asserts host-specific mechanics.
- Monitoring data, canonical sync state and preferences are untouched.
- Each stage lands separately with the full isolated suite, the native
  relationship suite and a production build; a stage that cannot keep tests
  green is not complete.

## Stage A — host swap

Replace the `ztoolkit.Dialog` host with an owned chrome window while keeping
every existing interface builder and inline style.

- Add `addon/content/citationCenter.xhtml` (XUL `window`, Zotero stylesheets,
  one HTML host `div`, a `popupset`) and a minimal `citationCenter.css` for
  host plumbing only.
- Add a `CitationCenterHost` adapter providing the four members
  `resultsDialog.ts` actually uses from `DialogHelper`: a synchronous
  `window` handle from `openDialog`, `setDialogData({ loadCallback,
unloadCallback })`, and `open(title, features)` that builds the existing
  `citationCenterShell` props into the host div after the chrome document
  loads, then runs `loadCallback`; the initial `about:blank` unload is ignored
  exactly as in the Reference/Map windows.
- Audit the HTML-document assumptions: `document.body` styling and the
  minimum-width fallback in `resultsDialog.ts`, the feedback region host in
  `citationWindowFeedback.ts`, and the popup parent in `nativePopupMenu.ts`
  gain a chrome-document host fallback.

Complete when both Citations Center window kinds (overview and paper windows)
pass the existing resize, navigation, notification and relationship fixtures
in the chrome host.

## Stage B — native menus

With a real chrome document, route the Citations Center popups through the
window's `popupset` so they receive Zotero's native placement, styling and
scrolling. Remove the anonymous-content styling workaround in
`nativePopupMenu.ts` where the native machinery now provides it, and update
the AGENTS constraint note to describe the remaining boundary truthfully.

## Stage C — stylesheet extraction

Move the inline styles out of `citationCenterView.ts`,
`citationResultList.ts` and `resultsDialog.ts` into `citationCenter.css`,
using the shared visual constants already used by `referenceCenter.css` and
`paperMap.css`, and adopt Zotero theme variables in place of hard-coded
colors. Visual parity is reviewed against current screenshots; behavior and
DOM hooks stay unchanged.

## Stage D — shared components

Extract the card/badge/chip presentation shared by Citations Center and
References Center into one shared stylesheet and one class vocabulary so the
visual constants exist once. Only after this stage may the duplicated pixel
values be deleted.

Decided 2026-09-22: the shared sheet is `sharedWindow.css`, loaded by all
three windows before their own sheets, and Citations Center's buttons adopt the
same self-drawn treatment the other windows already used. A merged card
_builder_ module was deliberately not created: Citations Center builds cards
from `TagElementProps` while References Center builds DOM imperatively, their
card contents differ, and the shared stylesheet already removes the duplicated
constants; merging the builders would be a rewrite without a second source of
visual truth to eliminate. Revisit only if the two cards' behavior starts
diverging. Delivery status belongs to [the handoff](../../CODEX_HANDOFF.md).

## Unresolved questions

- Whether Citations Center geometry should also adopt XUL `persist` or keep the
  existing preference-based width/height/maximized persistence. Stage A keeps
  the preferences; changing this is a separate decision because the prefs
  also encode the maximized state and sidebar ratio.
- Whether the shared stylesheet in Stage D should also serve Citations Map's
  list/detail cards.
