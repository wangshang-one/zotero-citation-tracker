# Zotero 10 compatibility audit

- Initial audit: 2026-08-30
- Current-surface review: 2026-09-03
- Collection-selection re-verification: 2026-09-25. Item 3 claimed the import
  destination read a single selected collection; it never did, and the helper
  it named has been removed. The plural getter and its isolated singular
  fallback are unchanged.
- Mechanical re-verification against the source: 2026-09-18. That review covered
  the manifest range, the plural collection getter
  with its isolated singular fallback, `Zotero.MenuManager`,
  `getSortedItems(true)`, `enabledTreeIDs` without `defaultIn`, and the absence
  of `CookieSandbox`, `Zotero.HTTP.download()` and the legacy `addCondition`
  argument.

Primary references:

- <https://www.zotero.org/support/dev/zotero_10_for_developers>
- <https://www.zotero.org/support/changelog>

## Current compatibility boundaries

1. `strict_max_version` follows Zotero's documented `10.0.*` manifest value.
2. Collection selection prefers Zotero 10's plural
   `getSelectedCollections()` API. The singular getter is isolated in a tested
   fallback for older supported Zotero versions and is never called when the
   plural API exists.
3. The optional import destination does not read the collection selection at
   all: its library and parent collection arrive from the caller, so no
   singular getter is involved. Collection monitoring and stop-monitoring
   commands are active:
   [menu registration](../../src/hooks.ts) uses `Zotero.MenuManager`'s collection
   context and [getMenuContextCollections()](../../src/modules/zoteroSelection.ts).
   Supplied context rows take precedence; mixed or empty selections are rejected.
   Only an absent context falls back to the plural selection API and its
   older-version adapter. There is no collection-wide citation-check command.
4. The native item context menu uses `Zotero.MenuManager`, reads the current
   regular-item selection, and supports multi-paper monitor/stop actions. It
   does not depend on removed singular collection-tree properties.
5. Citation Status refresh uses `getSortedItems(true)`, which avoids treating
   library headers and spacer rows as bibliographic items in multi-collection
   views.
6. Native collection-tree citation reminders are fail-closed decorations. They
   do not modify collection names or replace Zotero's selection, folding,
   drag/drop, or context-menu behavior.
7. `zotero-plugin-toolkit`, `zotero-types`, and active-pane access use their
   current stable interfaces. Nullable panes/windows are handled explicitly.
8. `Zotero.Libraries.isEditable` is deprecated in Zotero 10 and warns on every
   call. This plugin asks that question on every card render and every import,
   so the old name filled the debug log with its own noise. Editability is read
   from the library's `editable` property instead, through
   `isLibraryEditable()` in `citationLibrary.ts`.
9. Citation Status uses `enabledTreeIDs: ["main"]` without the deprecated
   `defaultIn` option. Registration waits for the native `itemsView` load
   boundary, is process-idempotent across windows, and cannot complete after
   plugin shutdown.

## Reviewed and not affected

- DOI lookup uses `Search#addCondition()` without the removed legacy `required`
  argument. It does not use `fulltextWord` or `childNote`.
- The plugin does not load the removed Advanced Search window, use removed
  `Zotero.FullText` methods, or read/copy `zotero.sqlite`.
- The plugin does not call Zotero's local HTTP API, mutate item types or stored
  attachment paths, use `CookieSandbox`, or call the changed
  `Zotero.HTTP.download()` method.
- New items are created through `Zotero.Translate.Search`; Citation Tracker
  state is never stored by modifying existing item metadata, tags, notes, or
  collection names.

## Automated coverage

- Zotero 10 plural collection selection and the older-version fallback;
- empty, single, multiple, and mixed collection-tree row selections;
- process-owned multi-window lifecycle;
- Citations Center model and declarative DOM/action contract;
- Citation Status targeted refresh and collection-tree aggregation model.
- delayed, concurrent, failed, retried, and shutdown-interrupted Citation
  Status registration, plus startup hydration of monitored Zotero items.

## Remaining manual validation

Run [CITATION_CENTER_TEST_CHECKLIST.md](CITATION_CENTER_TEST_CHECKLIST.md) on
Zotero 10 for the current Citations Center, item context menu, native indicators,
English/Chinese layout, scaling, cache restoration, and real OpenAlex refresh
paths. Continue to use
[CROSS_DEVICE_SYNC_TEST_CHECKLIST.md](CROSS_DEVICE_SYNC_TEST_CHECKLIST.md) for
protected Supabase session restoration, Realtime longevity, and two-device
failure recovery.

In the native collection menu, check single and multiple collection selections,
mixed non-collection rows, and right-click context selection. Monitor/stop must
act on the menu's collections, not an unrelated prior pane selection. Verify
that command visibility follows monitoring state and that stopping a collection
preserves papers still covered by another collection or an independent rule.
These are acceptance requirements, not completed desktop results.

The completed Windows-to-Windows synchronization smoke tests remain useful
evidence, but the deferred macOS/Windows matrix is still required before hosted
synchronization can be called production-ready.
