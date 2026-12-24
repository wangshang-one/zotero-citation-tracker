# Relationship window native acceptance

> Recorded on 2026-09-21 against the uncommitted Stage 6 implementation on Windows.
> This is synthetic native-runtime evidence, not manual visual or real-service
> acceptance. Current behavior belongs to the [product design](../../doc/design/PRODUCT_BEHAVIOR_DESIGN.md#paper-map-window-and-reads);
> test totals and final checks belong to [Unreleased](../../CHANGELOG.md#unreleased).

## Reproduce

Run `npm run test:relationships -- --exit-on-finish`. The lifecycle branch in
`zotero-plugin.config.ts` selects `relationships.test.ts`, which imports the
maintained fixtures from `test/`. Use the locally configured Zotero executable.
The scaffold creates its test profile/data under `.scaffold/test/`; do not run
another native suite against those directories concurrently. This command
overrides the scaffold's global process-kill fallback with a no-op, preserving
its ability to terminate its own child without ending unrelated Zotero windows.

The window fixtures use an isolated addon facade and injected OpenAlex responses.
They create no user-library records. The Citation Center fixture creates synthetic
items in the scaffold's separate test library and checks committed-state equality
across read-only navigation. No publisher/OpenAlex HTTP service was exercised.

## Reproduced defects and regression outcomes

| Case                                                       | Before correction                                                                 | Corrected regression                                                                          |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| First Reference/Map window load                            | Initial `about:blank` unload closed the window; zero source requests and no cards | Ignore initial document events; initialize and close only for the owned chrome document       |
| Missing-node reveal followed by selecting a different node | Later refresh selected the old requested node instead of the user's newer choice  | List/search selection, detail dismissal, re-entry and filter changes supersede the old reveal |
| Closing before the chrome document loads                   | A closed native handle could remain eligible for registry reuse                   | Discard closed handles before subsequent entry; reopen into a usable independent handle       |

The final native run passed the Reference → Map → Reference hidden-filter recovery,
Map opening reservation, separate direction view state, explicit duplicate windows,
oversized graph list fallback without network retry, early-close reopening and late
response rejection fixtures. Existing Citation Center native fixtures also passed,
including separate sidebar/detail filters, stale clear buttons, missing neighbors,
same-DOI item/window isolation and committed-state preservation. SVG fixtures verified
native namespaces, text-only titles, named nodes, directed paths and drawing limits.

## Limits

These are automated native DOM/window tests. They do not establish manual pointer
drag/pan/zoom, visual readability, screen scaling, theme or platform coverage,
representative-library scale, or complete plugin restart/import acceptance. Layout
checks in the Citation suite do not establish Map layout quality. Expansion,
collection scopes and window Back history are not integrated by this work.
