# Citation Tracker window decomposition plan

What is being taken out of `openCitationCenterDialog`, in what order, under
which contract, and what each step must prove. When it goes on is
`center-decomposition` in the [roadmap](../../ROADMAP.md#center-decomposition); this plan owns the order and the
acceptance criteria.

## The measured problem

`src/modules/resultsDialog.ts` is 3,625 lines, of which `openCitationCenterDialog`
is one closure of about 3,100 (line 428 onward). It holds 58 top-level bindings,
17 of them declared as `let name = () => {}` and assigned hundreds or thousands
of lines later. Three consequences, in the order they cost something:

1. A call that reaches a placeholder before its assignment does nothing and says
   nothing. The types are satisfied, no exception is raised, and the window
   simply fails to update.
2. Nothing below the whole window can be constructed in a test. Every binding is
   a local of one closure, so the only entry point is "open the window", which is
   why the window suites open real windows for behaviour a smaller test could pin.
3. Any edit is in scope of all 58 bindings, so no boundary tells a reader what a
   change can reach.

The placeholders are not a style choice. `citationCenterShell(...)` and
`session.dispatch` are built before the window exists (line 654 onward) and must
hand out callables immediately; the window's real implementations only exist
once `initialize` runs. Eleven placeholders cross that boundary. The other six
only ever call inward and could have been `const`.

## The contract every extracted module follows

Two panes already work this way — `MapPaneHost` in `mapPane.ts` and
`ReferencePaneHost` in `referencePane.ts` — so this is the existing pattern
applied to the rest, not a new architecture.

```ts
// Inward: one shape shared by every module.
interface CenterContext {
  readonly window: Window;
  readonly document: Document;
  readonly closed: boolean; // reflects the closure's dialogClosed
  report(error: unknown): void;
}
```

- Outward, each module declares its own narrow host interface of callbacks.
- Each module exposes `dispose()`, idempotent, called from one explicit list.
- A module owns its elements. View switching calls `setVisible(on)` and never
  touches another module's DOM.
- A session or entry registry stays behind methods. The Map's registry in
  particular must not expose "the shown session" as a field: the intended
  multi-level and multi-core Map work replaces one visible root with several,
  and that must remain one module's internal change.

## Order

Dependency order, not size order. Extracting the Map first was considered and
rejected: `showView` toggles the Map's own elements, `setMapFullscreen` writes a
flag the layout reads in three places, and the Map's library index is a getter
onto the References host, so the Map would need two shims that the next two
steps would remove again.

| Step | Move                                                       | Lines | Prerequisite                       | Desktop check |
| ---- | ---------------------------------------------------------- | ----- | ---------------------------------- | ------------- |
| 0    | `bridge` wiring and `notReady` placeholders; no code moves | ~80   | —                                  | no            |
| 1    | Layout, splitter and sidebar sizing → `centerLayout.ts`    | 258   | —                                  | **yes**       |
| 2a   | Local library index → `centerLibraryIndex.ts`              | ~60   | —                                  | no            |
| 2b   | References hosting → `centerReferenceView.ts`              | ~170  | 2a                                 | no            |
| 3    | Map hosting → `centerMapView.ts`                           | 190   | a test pinning session bookkeeping | no            |
| 4    | Sidebar → `centerSidebar.ts`                               | ~320  | a test pinning the row marks       | **yes**       |
| 5    | The request queue → `centerRequestQueue.ts`                | ~40   | —                                  | no            |

Step 5 turned out to be two things, and only one of them belongs here. The
queue — one request per intent at a time, a queued one dropped if the window
navigated since — is a leaf and moved. `applyOpenRequest`, what a request
then does, reaches `selectPaper`, `renderDetail`, `detailView` and
`selectionVersion`, all of which move in steps 6 and 7; an interface for it
now would be thirteen members written to be rewritten. It joins step 7,
which is where this plan's own ordering puts it: leaves first, then what
uses them.

The detail pane and its loading paths — including the 590-line
`restorePaperResults` — are steps 6 and 7, planned once the steps above have
shrunk the closure and the pattern is established. Step 7 takes
`applyOpenRequest` with them.

### Step 0 in detail

Eleven placeholders cross the boundary and are replaced by one holder assigned
at the end of `initialize`:

- Called by the shell or the session: `renderSidebar`, `announceSidebar`,
  `refreshAllPapers`, `toggleSidebar`, `dispatchOpenRequest`.
- Called by `unloadCallback`: `cleanupSidebarResize`,
  `cleanupSidebarContextMenu`, `cleanupReferences`,
  `unsubscribeCitationUiChanges`, `unsubscribeProjectionStatus`,
  `unsubscribeUiStatus`.

`bridge.dispose()` lists the teardown in today's order and states the Map's
release explicitly, because `cleanupMaps()` is currently the last line of
`cleanupReferences` and appears nowhere in `unloadCallback`. Extracting the
References host without noticing that line would stop releasing Map sessions on
window close, with nothing to see.

All seventeen declarations moved from the closure into `initialize`, where
they are assigned, and every one takes a `notReady("name")` initializer that
records a premature call instead of absorbing it. None became `const` in this
step, including the eleven: two of them are assigned inside a nested block and
would not be in scope where the bridge is built, and for the rest a call site
that ran before the assignment would throw where it used to be silent, which is
a behaviour change a move must not carry. Each becomes a `const` when its own
region moves out.

What the step therefore buys is the boundary, not the placeholders: outside
`initialize` there is one optional `bridge` instead of eleven mutable function
slots, the window's readiness is a state that can be tested, and a call that
arrives early is recorded.

`refreshSelectedPaper` is not a placeholder. It is reassigned during the window's
life, and keeps a comment saying so.

Because the teardown must not be reordered, the bridge exposes two entry points
rather than one list: `stopSubscriptions()` where the unload released the three
subscriptions, and `dispose()` where it released the three cleanups. Both are
idempotent, which is what the old `= () => {}` resets did by hand.

Follow-up on 2026-09-27: the review found that a bridge assigned only at the
end cannot clean up partial initialization. `CenterCleanup` now owns the two
release phases outside the ready bridge, with each owner/subscription registered
immediately after acquisition. The normal release order remains explicit;
the ready bridge carries actions only. See [0.20.0 validation](../../CHANGELOG.md#0200---2026-09-28).

## Invariants

A move must not change any of these, and a move commit must not carry a fix:

1. Element ids and class names. The stylesheet and the window suites select on them.
2. Fluent string ids and where they are read.
3. Preference keys and when they are read or written, including the one-time
   migration of the legacy `citationCenterSidebarWidth` to a ratio.
4. The construction order of the shell and `CitationCenterHost`, and the error
   path in `guardWindowLoad`.
5. Teardown order. Entries move one at a time; they are not reordered.
6. Any user-visible behaviour.

## Acceptance and rollback

The sidebar's prerequisite was smaller than this plan first said. Its
filters, chip counts, rows, the retained-unread rule and the context menu
are covered by citationCenterResize in a real window, its row order and
`aria-current` by relationshipWindows. Only the selection loop's own copy of
the de-emphasis rule had nothing, and one fixture closed that.

Each step is one commit, verified by `npm test` and
`npm run test:relationships -- --exit-on-finish`, plus the desktop check where
the table asks for one, plus a read of the diff confirming nothing else rode
along. A step with no existing coverage adds its characterization test in a
separate commit first.

Nothing here migrates data or changes a stored format, so `git revert` of a
single step is always safe.

Stop-loss: if a step's diff passes roughly 400 lines, or compiling it requires a
behaviour change, stop and re-plan rather than pushing it through.

## Parked findings

Found while surveying, deliberately not fixed inside a move commit:

- The window states the row de-emphasis twice: the render calls
  `citationCenterSidebarPaperOpacity`, and the selection loop computes the
  same values inline. Converging them is a change of its own.
- The Map's Escape listener on the document is never removed, as it never
  was; its document dies with the window. `CenterMapView.dispose()` is where
  it belongs.
  Resolved outside the move on 2026-09-27: the listener is named and removed
  by disposal, with a native live-document regression.
- The layout's `ResizeObserver` is never disconnected. Its target dies with the
  window, so nothing leaks today. Step 1 moved it unchanged rather than fixing
  it inside a move; `CenterLayout.dispose()` is where it belongs.
  Resolved outside the move on 2026-09-27: the window-responsiveness fix gives
  the observer that owner and disconnects it during disposal; see
  [0.20.0 validation](../../CHANGELOG.md#0200---2026-09-28).
- `dialogClosed = true` is assigned twice in `unloadCallback`.
  Resolved outside the move on 2026-09-27 with independent cleanup registration.
- `cleanupMaps()` hid at the end of `cleanupReferences`; step 0 moved it into
  `bridge.dispose()` by name, and step 3 gives it its own `dispose()`.

## Progress

- [x] 0 — bridge and `notReady` (2026-09-25)
- [x] 1 — `centerLayout.ts` (2026-09-25)
- [x] 2a — `centerLibraryIndex.ts` (2026-09-25)
- [x] 2b — `centerReferenceView.ts` (2026-09-25)
- [x] 3 — `centerMapView.ts` (2026-09-25)
- [x] 4 — `centerSidebar.ts` (2026-09-25)
- [x] 5 — `centerRequestQueue.ts` (2026-09-25)

Done means: no placeholder crosses the boundary, every extracted module owns a
`dispose()` named in one teardown list, `npm test` passes, and every box above
is ticked.

The detail pane and its loading/navigation paths remain in the window closure
for steps 6 and 7. After the September 27 cleanup follow-up, five placeholders
remain there; lifecycle callbacks are registered independently.
