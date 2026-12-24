# Repository layout

This guide owns file placement and cleanup boundaries. Current work belongs in
[the handoff](../../CODEX_HANDOFF.md), remaining work in
[the roadmap](../../ROADMAP.md); classification belongs in [the index](../README.md).

| Location                                            | Responsibility                                                                        |
| --------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Root README, LICENSE, CHANGELOG                     | Project entry, license, complete release history                                      |
| Root AGENTS, CLAUDE, CODEX_HANDOFF, ROADMAP         | Shared rules, redirect, current item, remaining work with the user's decisions        |
| Root package/config/dotfiles                        | Tool entry points; do not relocate solely to shorten Explorer                         |
| src/                                                | TypeScript runtime; modules retain their paths; see the responsibility map below      |
| addon/                                              | Packaged chrome documents, styles, icons and localization                             |
| test/, typings/                                     | Default native regressions and shared declarations                                    |
| scripts/                                            | Node validation, lifecycle probes and repository tooling                              |
| supabase/                                           | Hosted schema baseline, migrations and SQL checks                                     |
| doc/                                                | Index and four stable rule paths                                                      |
| doc/guides/, design/, validation/, plans/, archive/ | Procedures, implemented behavior, acceptance, pending work, frozen history            |
| artifacts/                                          | Executable probes and their scoped evidence; see its index before moving              |
| assets/                                             | Current source artwork; historical explorations in archive/                           |
| .github/, .githooks/, .vscode/                      | CI, record hooks, editor integration                                                  |
| .scaffold/build/                                    | Sole user-facing local XPI export directory                                           |
| .scaffold/baselines/                                | Retained rollback evidence and migration manifests                                    |
| .scaffold/cache/                                    | Regenerable tool caches, including typescript/                                        |
| .scaffold/logs/, .scaffold/scratch/                 | Future owned logs and temporary probes; legacy paths remain until callers are audited |
| node_modules/, .env                                 | Local dependencies and private machine configuration; never publish                   |

Classify every Markdown document under doc recursively once in doc/README.md.
Use one authoritative owner for each fact; link instead of copying. Frozen
records keep historical prose, with a current-authority notice. Directory moves
rebase links mechanically; they do not authorize rewriting historical conclusions.

Before cleanup, create a manifest of exact paths, purpose, regeneration command
or retained evidence, and disposition. Ignored files are not automatically waste.
Preserve the current export, baselines, unique measurements, .env and profiles.
Only remove generated caches after a successful regeneration. Never recursively
clean .scaffold or alter daily Zotero data. Check process ownership before touching
isolated test profiles. On Windows verify resolved workspace containment and use
literal-path operations. Large source/test reorganization is a separate change.

The 2026-11-10 follow-up moved 23 unreferenced root logs into .scaffold/logs,
retaining their bytes and recording hashes in log-moves.json. The 21 referenced
logs and remaining probes stay at their existing paths. No log was deleted. Its move and cleanup manifests are local rollback evidence in
.scaffold/baselines/workspace-layout-20261110/. No bulk local cleanup is implied.

## Source responsibility map

These groups are navigation aids, not enforced layers or independent packages.
The 2026-11-10 static direct-import review covered 176 modules; counts are a dated
snapshot, not requirements. No runtime code or tests were moved.

| Responsibility       | Files in snapshot | Start here                                                                 |
| -------------------- | ----------------- | -------------------------------------------------------------------------- |
| Hosted sync          | 50                | supabaseSyncTransactionV2.ts, syncApplyV2.ts, syncAutomatic.ts             |
| Citation domain      | 25                | citationState.ts, citationResultCache.ts, citationUiInvalidation.ts        |
| Local state          | 19                | localStateService.ts, localStateStartup.ts, localStateGenerationStore.ts   |
| Center               | 16                | resultsDialog.ts, centerLayout.ts, citationCenterModel.ts                  |
| Host integration     | 15                | mainWindowUi.ts, runtimeLifecycle.ts, nativeTypography.ts                  |
| Monitoring           | 13                | effectiveMonitoring.ts, collectionTreeCitationBadges.ts, trackingColumn.ts |
| Relationships/import | 10                | relationshipService.ts, referenceImports.ts, addToZotero.ts                |
| Preferences          | 8                 | preferenceScript.ts and its controllers                                    |
| Map                  | 7                 | citationGraph.ts, citationGraphSvg.ts, mapPane.ts                          |
| OpenAlex             | 7                 | openalex.ts, openAlexAdmission.ts, openAlexHealth.ts                       |
| Read API             | 6                 | trackerReadAPI.ts, trackerReadRuntime.ts, trackerReadFacade.ts             |

All entries above are under src/modules. Shared utilities stay in src/utils and
worker entry points in src/workers. Consult the current design index for behavior,
rather than inferring ownership only from a filename prefix. For example,
centerMapView coordinates the Center even though it displays a Map.

## Why source and test paths remain stable

Direct import review finds cross-group references, including local-state use of
sync schema/validation and bidirectional citation/relationship dependencies. Folder
creation would not by itself improve those boundaries. Keep business refactoring
separate from workspace/document organization.

Any future source-folder migration must audit these concrete dependencies:

- src/index.ts and both src/workers entry points are explicit scaffold build
  inputs; packaged worker URLs are runtime contracts, not source folder names.
- test/tsconfig.json explicitly includes ./*.ts. Moving tests into subfolders
  requires recursive inclusion and verification of scaffold discovery/order.
- The native localization lifecycle test intentionally runs last, and the
  relationship suite explicitly imports selected default tests.
- scripts/test-tracker-read-facade.mjs embeds a runtime source path and intercepts
  ./monitoringState and ./localStateAccess relative imports. Moving the importer
  requires updating these test ports, not merely TypeScript imports.
- The scheduler regression in artifacts/sync-reliability-review constructs
  src/modules paths from filenames; older measurement JSON preserves historical
  source paths and must not be silently rewritten as new evidence.
- Node production-hook regressions, artifact probes, source links and ignored
  manual scripts can depend on paths outside the normal TypeScript graph.

Do not add barrel re-export files, import aliases or compatibility copies merely
to disguise a move. A future refactor needs an explicit source/destination map,
path-dependent runner verification and applicable native regressions. It is not
an outstanding requirement of this completed documentation organization task.
