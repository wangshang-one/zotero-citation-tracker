# Map lifecycle and native sizing observations

> Recorded on 2026-09-22 against the uncommitted implementation based on
> `3ad5ea4e`, package version `0.18.2`, on Windows Zotero `10.0.3`.
> This is frozen synthetic evidence. Current behavior belongs to the
> [product design](../../doc/design/PRODUCT_BEHAVIOR_DESIGN.md#paper-map-window-and-reads);
> validation totals and final checks belong to [Unreleased](../../CHANGELOG.md#unreleased).

## Reproduce and scope

Run `npm run test:relationships -- --exit-on-finish` with the configured local
Zotero executable. The scaffold uses disposable profile/data under `.scaffold/test/`;
do not run another native suite concurrently. The runner preserves unrelated
Zotero processes. Fixtures use synthetic responses and isolated addon ownership,
not personal library data or live OpenAlex requests.

The maintained [window fixtures](../../test/relationshipWindows.test.ts) block a
collection's native data-load promise, dispose Maps, then release that promise.
The test failed before the correction: a pending capture could outlive teardown
and create a window. Pending-opening ownership now cancels that request before
any native window is constructed.

A separate fixture uses `RuntimeLifecycle` with relationship-service and window
cleanup registrations. It closes a Map with retained Back history and a pending
transport, verifies immediate drawing cleanup while shutdown joins that transport,
then starts a fresh service and window. Old replies/history do not enter the new
lifetime. This exercises the relationship module in native windows; it does not
disable/reinstall the actual plugin or establish complete application startup.

## Bounded drawing observations

The [SVG fixture](../../test/citationGraphSvg.test.ts) opens native `paperMap.xhtml`
and mounts the actual renderer at 1000 by 600 CSS pixels. Each case renders five
times, timing DOM construction plus forced SVG/node geometry reads with the host
performance timer. The first render is included; later renders reuse layout.
These are observations, not timing assertions or machine-independent targets.

| Nodes | Directed edges | Samples (ms)                           | Median (ms) | Range (ms)    |
| ----- | -------------- | -------------------------------------- | ----------- | ------------- |
| 50    | 100            | 17.10, 12.14, 7.77, 39.44, 12.05       | 12.14       | 7.77–39.44    |
| 200   | 2,000          | 159.10, 158.80, 194.71, 167.95, 160.23 | 160.23      | 158.80–194.71 |

The fixture rejects 2,001 projected edges before replacing an existing drawing.
Suspension clears DOM but preserves positions; final disposal also clears
positions. No result measures paint completion, drag/zoom latency, readability,
full graph-load time, heap usage or long-running stability. The current 200-node /
2,000-edge drawing guards remain provisional and are not raised by these results.

## Larger graph fallback

The window fixture loads a root with 1,000 synthetic direct references. The
1,001-node scope uses the list/detail fallback. Initial loading and each explicit
Continue perform at most four requests; complete hydration uses eleven requests
(root plus ten batches). Show More changes displayed rows from 100 to 200;
search/select of the final reference and Retry Graph Rendering make no new reads.
This establishes bounded fallback behavior, not representative-library scale.

Full plugin startup/reinstallation, accepted imports after window closure,
live-service reads, manual pointer/theme/scaling checks and sustained performance
remain outside this record.
