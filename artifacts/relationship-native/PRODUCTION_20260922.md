# Production relationship startup evidence

> Recorded on 2026-09-22 against the uncommitted implementation based on `3ad5ea4e`,
> with package version `0.18.2` and Windows Zotero `10.0.3`. This frozen record
> describes a synthetic isolated profile, not the published 0.18.2 release.
> Current behavior belongs to the [product design](../../doc/design/PRODUCT_BEHAVIOR_DESIGN.md);
> validation totals belong to [Unreleased](../../CHANGELOG.md#unreleased).

## Reproduce

Build with `npm run build`, then run:

```powershell
node artifacts/relationship-native/production-lifecycle.mjs 'C:\Program Files\Zotero\zotero.exe'
```

Do not run another build/test command while this probe consumes the XPI. It uses
`.scaffold/build/citation-tracker.xpi`; it does not create a user-facing export.
The runner creates a new timestamped directory under `.scaffold/production-lifecycle/`
for its own profile, data, helper and JSON evidence. It never reads `.env` or an
existing profile, and does not delete prior runs. A temporary helper is installed
through the local debugger protocol, as in the scaffold's test runner. The target
XPI is installed persistently through AddonManager and must report `production`,
not `test`. The helper verifies both profile and data paths before performing work.

Windows may detach the launcher. The runner waits for the helper's result and
actual process exit before the next phase. Successful phases quit only their own
Zotero instance. If loading the helper fails, a detached test instance may remain;
identify it by the exact generated profile path before ending it. Never use a
global Zotero process kill. Original user Zotero processes remained running.

## Reproduced defects

| Boundary                        | Observation before correction                                               | Correction                                                                                         |
| ------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Production Reference entry      | Window opened then closed; console reported `queueMicrotask is not defined` | Schedule through the owned native chrome window                                                    |
| Production collection Map entry | Map opened then closed; console reported `AbortController is not defined`   | Reuse the existing Zotero constructor adapter in the queue and Reference/paper/collection sessions |

Earlier native fixtures import modules into a browser test page, where both
globals exist. That environment could validate behavior while missing bootstrap
compatibility. The new probe invokes the actually installed production plugin
through menus created by Zotero's public menu builder; it does not import a test
copy of the controllers or replace their globals.

## Final observed phases

| Phase                     | Installation and startup                                                | Native entry                                     | Retention                                                  |
| ------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------- |
| First installation        | Persistent XPI, production storage initialized                          | Reference window and collection SVG node present | Synthetic item, collection and sidebar setting established |
| Cold restart              | New process, existing installed XPI loaded                              | Same native entries usable                       | State pointer checksum and component hashes unchanged      |
| Same-version replacement  | AddonManager installed the same XPI; prior runtime and service released | Newly registered entries usable                  | Records, setting and committed state unchanged             |
| Restart after replacement | New process, replacement loaded persistently                            | Same native entries usable                       | Records, setting and committed state unchanged             |

The captured XPI SHA-256 was
`a587e67107b0d127934cf171ebd155ef408ab9669bc93a80d1ca24c60dfc2f0c`.
All phases used production storage revision 3 with seven component files. The
probe compares the committed pointer checksum and component hashes across phases,
checks file lengths, and verifies the synthetic Zotero item's title/membership
and a non-default plugin sidebar preference. It reads plugin-owned files only;
Zotero records are created/read through Zotero APIs, never direct SQLite access.

## Limits

The source item has no DOI and the collection graph has one unresolved local
node. No live OpenAlex, translator, publisher, PDF or hosted sync path is accepted
by this probe. The initial plugin state is generated from an empty profile; no
populated-profile migration, upgrade from 0.18.1, full uninstall/data removal,
crash recovery or long-term storage workload is established. Native menu commands
and DOM readiness do not establish pointer, visual, theme/scaling or large-library
acceptance. The host emits existing column-API deprecation warnings, so this is
not a claim of a warning-free console. Previous frozen test records remain valid
only for their stated scopes.
