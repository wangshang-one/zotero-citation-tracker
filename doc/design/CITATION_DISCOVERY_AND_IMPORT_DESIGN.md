# Citation discovery and local-library integration

## Decided by the user

Binding until the user changes it; the rest of this document changes under the usual rules.

- **`pdf-retrieval`** (withdrawn 2026-09-21). The expansion of PDF retrieval starts again only when the user raises it.
  [Present scope](#native-retrieval-capabilities-and-research-boundary).
- Adding a work that is already in Zotero to another collection is out of scope unless the user takes it up again.

## Scope

Citation discovery has two independent dimensions:

1. **Temporal state** describes when Zotero Craft observed a citing work:
   baseline, newly discovered, unread from an earlier check, or known/read.
2. **Local-library state** describes whether the citing work's normalized DOI
   already exists in the target Zotero library, another local library, or no
   local library.

Neither dimension is inferred from the other. A newly discovered citation may
already be in Zotero, and a baseline citation may still be absent locally.

## Baseline behavior

The first successful check remains an observed-set baseline. Existing citing
works are recorded as baseline works and are not reported as newly discovered.
Later checks compare normalized OpenAlex work IDs with that observed set.

Local-library classification runs after the OpenAlex response and does not
alter the baseline, unread state, monitored targets, Zotero metadata, or hosted
sync payload.

## Exact local matching

The runtime owns one process-wide, lazy DOI index of top-level regular items in
loaded user and group libraries. Feed libraries, deleted items, notes,
attachments, annotations, and other non-bibliographic records are excluded.
DOI values are normalized by removing DOI URL/prefix forms, trimming
whitespace, and lowercasing before exact comparison.

Concurrent callers share one build. Supported item, collection-item,
collection, and group notifier events invalidate the derived index, and plugin
shutdown explicitly disposes its observer. Collection paths and duplicate
counts are presented with library names, while local item, library, and
collection IDs remain internal and never enter hosted synchronization.
The plugin asks Zotero for top-level item IDs, then loads item objects in batches
of 128 with an event-loop yield between batches. DOI-index assembly also yields
between batches. Entries without a usable DOI skip collection-path work because
they cannot match a citing work. A burst of Zotero change notifications clears
the index at once and waits for 150 ms of quiet before rebuilding. Continuous
changes trigger a refresh within 750 ms. A scan overtaken after that wait may
serve the current detail provisionally, but it is not cached; a later UI refresh
rebuilds the index. This bounds waiting without treating an overtaken scan as a
stable exact-match snapshot.

Title/year similarity is deliberately not treated as a definitive match. A
future possible-match feature must remain visually distinct and require user
confirmation.

## Result actions

- Not in a local library: choose an editable library and optional collection,
  then import metadata through `Zotero.Translate.Search` with attachment
  saving disabled. Zotero's translation pipeline opens its own progress window
  for attachments, which takes focus away from the Citations Center, and this
  plugin runs its own discovery immediately afterwards, so the same sources
  were being fetched twice. PDF discovery uses the direct URLs from OpenAlex's
  best open-access and primary locations and nothing else. This plugin does not
  call Zotero's available-file resolver; Zotero's own "Find Available PDF"
  remains available to the user and is left to behave as Zotero defines it.
  An HTML authentication redirect is removed instead of being retained as a
  misleading child attachment. Retrieval uses the Zotero application's network
  context and remains subject to the publisher, proxy or VPN, institutional
  authentication, and network availability.
- Already in the target library: show the existing item. The former action for
  adding an already-present item to another collection is deliberately deferred
  and is not part of the current product surface.
- Only in another local library: show the existing item or explicitly import a
  separate copy into the target/editable library.
- No DOI: show the classification, links where available, and no automatic
  import action.

The navigation action selects the item through the active Zotero pane, leaves
the results window open, and requests Zotero application activation and
main-window focus. It does not minimize or maximize either window as a focus
workaround. Its label names where the item actually is: Show in Library, Show
in Collection, or a Show in Collections/Locations menu when the item sits in
several places.

All imports re-check the destination library for the DOI before translating.
Collection filing uses Zotero's item and collection APIs and validates that the
item and destination collection belong to the same library. No plugin state is
stored in Zotero metadata, tags, notes, collection names, or `zotero.sqlite`.

In Citations Center the action button is where the import reports itself, by relabelling in place:
Add to Library, then Adding..., then Finding PDF... only when OpenAlex actually
offers a candidate to download, then the navigation label. A stage that would
end immediately is not announced, because the flicker says less than nothing.
This is derived device-local UI state and is not persisted in citation state or
hosted synchronization. A PDF failure does not roll back imported metadata.
After import, local-library invalidation refreshes membership, card actions and
result-filter membership. If metadata import succeeds but collection filing
fails, the item is kept and the failure is shown in a dismissible message in the
originating window. There is no filing-retry action or accumulated outcome
panel. The user can file the retained item in Zotero.

The destination chooser is a native XUL dialog owned by the originating window.
It offers editable libraries and a hierarchical collection menu, with the full
selected path displayed below. Default to the invoking paper's eligible library
and its root unless a valid collection context is explicitly supplied; unrelated
main-window selection and previous destinations are not used. **New Collection…**
opens Zotero's official creation dialog and selects the successfully created
collection. Creation and import are separate transactions: Add still requires
confirmation, and canceling import preserves a collection already created.
Existing-item location menus list only actual destinations. Ownership, recovery
and capability fallbacks are in the [focus design](CITATION_WINDOW_FOCUS_DESIGN.md).

References Center uses the same chooser and service-owned import transaction with
its own all-library capability policy. A resolved DOI and an editable library
without a known copy enable Add; matching-in-progress or failed matching never
implies absence. More offers an additional-library destination only when such a
library exists. After confirmation, a fresh index/permission check prevents a
known existing copy from becoming an implicit same-library filing command. The
shared importer still rechecks DOI duplicates and validates saving/filing; a copy
created concurrently after that UI check follows those existing transaction rules.

The Reference window subscribes to progress independently of cards and retains
one brief work-specific settled outcome, including a saved item whose filing
failed. This avoids losing completion when Not in Library removes the card.
Navigation resolves actual current destinations and never retries the save.
Unconfirmed choices are abandoned on close; a confirmed request completing its
duplicate recheck or import continues, with no stale view callback. The outcome is
not persisted in plugin state or accumulated as an import-history panel. These
presentation differences do not change Citations Center's existing button feedback
or the PDF retrieval boundary below.

The confirmation flow captures the import service's lifetime before asynchronous
matching or selection. It checks that lifetime after each await, including the
final duplicate check: closing the view alone permits confirmed work to continue,
but stopping and restarting the service cannot revive an old request. Execution
captures its guard before publishing initial progress, so even a synchronous
subscriber that stops/restarts the service cannot admit abandoned work. Late
progress and settlement from old operations cannot replace a newer operation for
the same destination. Shutdown preserves metadata already saved by native work;
it invalidates later guarded stages rather than promising rollback or completion.

## Native retrieval capabilities and research boundary

On 2026-09-21 the user withdrew PDF retrieval expansion from the development
plan. The source findings below are retained as research evidence only, with no
scheduled probes or implementation. Reconsider only if the user requests it.

Source inspection of installed Zotero 10.0.3 (build 20260917164924) identifies
reusable mechanisms, not a validated replacement for the current import path:

- `Attachments.getFileResolvers()` already considers DOI, item URL, open-access
  and custom sources. Its page path calls `getFileFromDocument()`, which uses
  `Translate.Web`. Simply adding another static-page translation is not evidence
  of an improvement over Find Available PDF.
- `HiddenBrowser.mjs` can load a content page with JavaScript enabled and a
  `userContextId`. `getDocument()` returns a reconstructed document, not the live
  page. `RemoteTranslate.mjs` can instead translate the browser's current page;
  `translate({ libraryID: false })` returns data without saving another item.
  Page readiness and later script-driven changes still need explicit observation.
- `HTTP.newCookieContext()`, `HTTP.request({ userContextId })` and
  `Translate.Web.setUserContextId()` provide a possible shared isolated session.
  This is a Zotero session, not access to Chrome/Edge/Firefox's logged-in session.
  `getFileFromDocument()` does not itself accept a context parameter, and the
  reviewed `HTTP.download()` / `Attachments.importFromURL()` paths do not expose
  a matching isolated-context option. Passing an invented option cannot establish
  cookie continuity. The complete page/translator/download path needs a probe.
- `Attachments.downloadFile()` already delegates selected failed PDF downloads
  to `BrowserRequest` for registered sites. `importFromURL()` can reach this path
  and enables visible CAPTCHA handling; the current direct-link path must not be
  described as incapable of browser handling or guaranteed never to open a viewer.
  `BrowserRequest` is site-specific, not a universal publisher-session solution.
- Native HTTP defaults include server-error retries. A wrapper's timeout does
  not cancel underlying work; lower-level cancellation and cleanup must be
  verified before claiming a bounded retrieval operation.
- The installed `TranslationChild.mjs` loads `actors/translation/http.js`, a
  separate XHR implementation from desktop `xpcom/http.js`. The reviewed actor
  path does not explicitly forward the hidden browser's `userContextId` or expose
  the desktop request's `cancellerReceiver`. Its sandbox has a system principal.
  Browser/document association therefore does not prove isolated-cookie
  inheritance for translator HTTP requests; this needs direct observation, not
  an assumption that all functions named `Zotero.HTTP.request` behave alike.
- `RemoteTranslate.dispose()` removes its TranslationManager entry; it does not
  explicitly abort requests. `HiddenBrowser.destroy()` starts asynchronous cleanup
  without returning its completion promise. The actor destroys its sandbox on
  teardown, but the combined operation's network cancellation remains unverified.
  `newCookieContext().dispose()` explicitly clears cookies, not every category of
  website storage. Do not describe it as a complete browser-profile cleanup.
- The translation actor waits for document readiness, allowing `interactive`
  after 100 ms; this is not proof that delayed publisher content is ready.
  Remote detection/translation can return `null` on error. Distinguish that from
  a successful extraction with no PDF, and revalidate article/page identity after
  navigation instead of attaching a stale tab result.

The related upstream implementations are
[attachments](https://github.com/zotero/zotero/blob/master/chrome/content/zotero/xpcom/attachments.js),
[HiddenBrowser](https://github.com/zotero/zotero/blob/master/chrome/content/zotero/HiddenBrowser.mjs),
[HTTP](https://github.com/zotero/zotero/blob/master/chrome/content/zotero/xpcom/http.js),
[BrowserRequest](https://github.com/zotero/zotero/blob/master/chrome/content/zotero/xpcom/browserRequest.js)
and the [Connector attachment flow](https://github.com/zotero/zotero-connectors/blob/master/src/common/itemSaver.js).
Upstream branches can change; these findings apply to the installed version
above. Internal API presence is not a compatibility guarantee for Zotero 7 through 10.

The Connector comparison was pinned to upstream commit
`876e41ad15139077f2e07b2f71a0fa94742e0b4a`, not the user's installed browser extension:

- Its [background attachment saver](https://github.com/zotero/zotero-connectors/blob/876e41ad15139077f2e07b2f71a0fa94742e0b4a/src/common/itemSaver_background.js)
  fetches binary attachments in the browser extension, then sends the bytes to
  desktop Zotero. The path handles referrers and partitioned/first-party cookies;
  forwarding only a PDF URL to desktop does not reproduce that request context.
  This establishes a mechanism, not the cause of any particular publisher failure.
- In installed Zotero, `/connector/saveAttachment` requires a save session and
  resolves `parentItemID` through `session.getItemByConnectorKey()`. It is not an
  arbitrary existing-library-item ID. Calling it with our item's numeric ID
  cannot replace the missing session association. The lower-level native
  `Attachments.importFromNetworkStream()` does accept a real parent item ID,
  making attachment-only import a candidate once bytes and target are verified.
  Its presence does not establish end-to-end streaming, cancellation or PDF
  validation; the reviewed Connector buffers attachments as an ArrayBuffer.
- The reviewed browser manifest and messaging/background code provide internal
  tab-driven saving, not a documented external command to open an article and
  attach its PDF to an existing item. The
  [documented Connector HTTP server](https://www.zotero.org/support/dev/client_coding/connector_http_server)
  accepts requests into desktop Zotero; it does not itself control an installed
  browser extension. This is a reviewed-interface limit, not proof that all future
  integration is impossible.
- Copying the [TranslateWeb wrapper](https://github.com/zotero/zotero-connectors/blob/876e41ad15139077f2e07b2f71a0fa94742e0b4a/src/common/translateWeb.js)
  alone is insufficient: it depends on the translation engine and deliberately
  excludes attachment saving, save sessions and progress management. A separate
  browser companion would need those selected dependencies, permissions and
  lifecycle handling; calling it lightweight before a prototype is premature.

The proposed experiments are no longer in the roadmap. Runtime remains
OpenAlex-direct-link only; no publisher success-rate claim follows from this audit.

## Scale and lifecycle

The overview and independent paper windows share `citationResultList.ts`.
The visible filters are All, Unread, In Library and Not in Library; the No DOI
chip was removed 2026-09-22 to keep one toolbar row, and unmatchable works stay
reachable under All, without a line for the DOI, rather than being treated as absent
from Zotero. The internal `new` filter includes both newly discovered and
previously unread works; it is labelled Unread. In Library includes
target-library and other local-library matches, and the internal `no-doi`
category still partitions the counts.

Rendering starts with 50 entries and adds further batches on request. There is
no text-search input, separate collection-results window or standalone unread
inbox. Collection monitoring feeds the Citations Center sidebar; its All/Unread
views select papers, while result filters select citing works. Window and
reading-state behaviour is in the [product design](CITATION_CENTER_DESIGN.md#zotero-craft).

Local-library membership is device-local derived state and is not synchronized
through Supabase. The [store protocol](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#sync-protocol) keeps check times and read marks together across computers.

## Check timestamps and synchronization boundary

- A paper's `initializedAt` is the first successful baseline check and
  `lastCheckedAt` is its most recent successful check. These timestamps are
  kept in the tracker store.
- Refresh All executes individual paper checks. Successful papers commit even
  if the batch is later cancelled; failed, partial or cancelled paper checks
  do not advance that paper's successful-check timestamps.
- Batch progress is transient. The obsolete `collectionCheckHistory`
  preference is removed by `runtimePreferenceCleanup.ts`; there is no current
  persisted collection-run history. Machine-local attempt/error diagnostics
  stay on this computer.

## Implementation and verification

[citationResultList.ts](../../src/modules/citationResultList.ts) owns filters and
batching; [citationWorkActions.ts](../../src/modules/citationWorkActions.ts) owns
actions and button feedback; [addToZotero.ts](../../src/modules/addToZotero.ts) owns
metadata/PDF import and filing. Existing tests cover these mechanisms in
`test/citationResultList.test.ts`, `test/citationWorkActions.test.ts`,
`test/citationImportOperations.test.ts` and `test/citationDestination.test.ts`.
Desktop scenarios are in the
[Citations Center checklist](../validation/CITATION_CENTER_TEST_CHECKLIST.md); their presence
does not mean they have been executed.
