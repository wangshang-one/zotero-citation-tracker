# Document index

Use the task routes below to find what to read. The six classification sections
assign each document one primary role; filenames alone do not establish whether
it still applies. Classification lives here rather than in repeated status
headers. Frozen records also open with a notice directing readers to the current
authority, so historical proposals cannot be mistaken for instructions.

Current designs describe this repository revision, including unreleased code.
They are not a claim about the latest installed or published release. Consult
[the changelog](../CHANGELOG.md) for version scope and validation, and
[the handoff](../handoff.md) for the state of the tree and the last published
version; a prepared
version section alone does not prove publication. For an installed version,
read the documentation at its matching release tag.

Where code and a current design disagree, inspect both the implementation and
the intended requirement before deciding whether code or prose needs correction.
[Documentation rules](DOCUMENTATION_RULES.md) define ownership and format.

## Find documents by task

These routes are navigation, not additional classifications. Read the relevant
route rather than every document; the recording workflow owns what to update.

- **Set up development or place files:** [development guide](guides/DEVELOPMENT.md) and [repository layout](guides/REPOSITORY_LAYOUT.md).
- **Start a session, resume work or change models:** [shared instructions](../AGENTS.md),
  [roadmap](../ROADMAP.md) and [current handoff](../handoff.md), then only the
  relevant route below.
- **Work on the tracker store (the local store) or its synchronization:**
  [the redesign plan](plans/STORAGE_SYNC_REDESIGN_PLAN.md), then the specification
  that the handoff names.
- **Fix or extend behavior:** [product design](design/PRODUCT_BEHAVIOR_DESIGN.md), the
  relevant specialist design below, and its test checklist. Use the
  [recording workflow](CHANGE_RECORDING_WORKFLOW.md#choose-the-record-by-the-change)
  to choose records. What the user decided on a part stands in its design under
  `Decided by the user`; a change of direction goes into [the roadmap](../ROADMAP.md).
- **Change settings:** [preferences UI rules](PREFERENCES_UI_GUIDE.md), then the
  applicable product or sync design and validation checklist.
- **Configure hosted sync:** [setup guide](guides/SUPABASE_SYNC_SETUP.md); for sync code,
  start with [the redesign plan](plans/STORAGE_SYNC_REDESIGN_PLAN.md#sync-protocol). The [old checklist](validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md) records the scenarios for versions through 0.21.0.
- **Commit or release:** [recording workflow](CHANGE_RECORDING_WORKFLOW.md#before-committing),
  then [release checklist](RELEASE_CHECKLIST.md) when preparing publication.
  [CHANGELOG.md](../CHANGELOG.md) owns version scope and validation.
- **Investigate a past decision:** use Frozen records below and the
  [evidence index](../artifacts/README.md); confirm current applicability in a
  maintained design before acting on an old requirement. Finished work is searched
  in Git (`git log -- <file>`, `git blame`), not read through; so are earlier
  handoffs and roadmaps.

## Rules that bind the next change

| Document                                                     | What it governs                                                                                                              |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| [DOCUMENTATION_RULES.md](DOCUMENTATION_RULES.md)             | What every document here must record and must not, and which of those rules `npm run check:docs` enforces.                   |
| [CHANGE_RECORDING_WORKFLOW.md](CHANGE_RECORDING_WORKFLOW.md) | When every contributor/model must update records, classify documents, hand over unfinished work, and check commits/releases. |
| [PREFERENCES_UI_GUIDE.md](PREFERENCES_UI_GUIDE.md)           | Mandatory before touching the settings pane. Zotero-native hierarchy, spacing, localization, review rules.                   |
| [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md)                 | The release procedure: version scheme, continuity, the tag gate, and what the open gates actually block.                     |

## Operational guides

These explain how to complete a task against the current implementation. Rules
and release gates remain in their owning rule documents, linked from guides.

| Document                                                | Task                                                          |
| ------------------------------------------------------- | ------------------------------------------------------------- |
| [REPOSITORY_LAYOUT.md](guides/REPOSITORY_LAYOUT.md)     | Directory responsibilities and cleanup boundaries.            |
| [DEVELOPMENT.md](guides/DEVELOPMENT.md)                 | Fresh checkout, validation commands and local delivery.       |
| [SUPABASE_SYNC_SETUP.md](guides/SUPABASE_SYNC_SETUP.md) | Set up the project, start synchronizing, go over from 0.21.0. |

## Designs the code implements today

| Document                                                                                  | Scope                                                                                                                 |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| [CITATION_DISCOVERY_AND_IMPORT_DESIGN.md](design/CITATION_DISCOVERY_AND_IMPORT_DESIGN.md) | Discovery, local matching, import and the action button.                                                              |
| [CITATION_MAP_DESIGN.md](design/CITATION_MAP_DESIGN.md)                                   | Current graph model, rendering and interaction.                                                                       |
| [CITATION_CENTER_DESIGN.md](design/CITATION_CENTER_DESIGN.md)                             | Center views, UI ownership and native typography.                                                                     |
| [MAIN_WINDOW_DESIGN.md](design/MAIN_WINDOW_DESIGN.md)                                     | How the main window looks: scale, ground, colours, states, menus, title bar; what is built and what comes by package. |
| [LOCAL_STATE_DESIGN.md](design/LOCAL_STATE_DESIGN.md)                                     | Store identity, startup and the read API.                                                                             |
| [ZOTERO_11_DESIGN.md](design/ZOTERO_11_DESIGN.md)                                         | What Zotero 11 asks of the plugin: commands, logins, library tabs, the check of the database, updates.                |
| [ONE_STATE_DESIGN.md](design/ONE_STATE_DESIGN.md)                                         | Store startup and recovery, and every name of the plugin.                                                             |
| [PAPER_DATA_DESIGN.md](design/PAPER_DATA_DESIGN.md)                                       | Data of papers: store, checks, service for the AI; being built, not in a release.                                     |
| [PAPER_DATA_VIEW_DESIGN.md](design/PAPER_DATA_VIEW_DESIGN.md)                             | The view "Data": table, card and what the user changes; being built, not in a release.                                |
| [PAPER_DATA_CHART_DESIGN.md](design/PAPER_DATA_CHART_DESIGN.md)                           | The chart of a dataset: which value counts, marks, axes, the figure and its export; being built, not in a release.    |
| [PAPER_READING_DESIGN.md](design/PAPER_READING_DESIGN.md)                                 | How AIs read and check the data of papers: roles, course, rules, one skill; designed, not built.                      |
| [PRODUCT_BEHAVIOR_DESIGN.md](design/PRODUCT_BEHAVIOR_DESIGN.md)                           | Current repository behavior: lifecycle, status and coverage, checks, monitoring, the Zotero Craft, the result cache.  |
| [CITATION_WINDOW_FOCUS_DESIGN.md](design/CITATION_WINDOW_FOCUS_DESIGN.md)                 | Window focus contract and its acceptance evidence.                                                                    |
| [SYNC_SCHEMA_V2_DESIGN.md](design/SYNC_SCHEMA_V2_DESIGN.md)                               | The v2 schema contract, up to 0.21.0; 0.25.0 was the last importer.                                                   |

## Test checklists and audits

| Document                                                                          | Scope                                                                                |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [NATIVE_UI_REUSE_AUDIT.md](validation/NATIVE_UI_REUSE_AUDIT.md)                   | Native/custom control inventory, dropdown findings and scoped reuse recommendations. |
| [CITATION_MAP_TEST_CHECKLIST.md](validation/CITATION_MAP_TEST_CHECKLIST.md)       | Multi-hop Map and theme acceptance.                                                  |
| [CITATION_CENTER_TEST_CHECKLIST.md](validation/CITATION_CENTER_TEST_CHECKLIST.md) | Manual checks for the Zotero Craft, indicators and entry points.                     |
| [ZOTERO_10_COMPATIBILITY_AUDIT.md](validation/ZOTERO_10_COMPATIBILITY_AUDIT.md)   | Maintained API compatibility audit and remaining manual checks.                      |

## Plans and deferred proposals

These describe intended stages or deferred proposals, not a verified backlog.
`ROADMAP.md` says which of them are work that remains, and in what order;
`handoff.md` holds the current item. Before resuming a plan,
check its acceptance criteria against implementation and evidence.

| Document                                                                             | Scope                                                                                                                                        |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [LOCAL_STATE_STORAGE_MIGRATION_PLAN.md](plans/LOCAL_STATE_STORAGE_MIGRATION_PLAN.md) | Storage migration stages, recovery boundaries and acceptance criteria.                                                                       |
| [STORAGE_SYNC_REDESIGN_PLAN.md](plans/STORAGE_SYNC_REDESIGN_PLAN.md)                 | Row-level local database and account-wide incremental sync for 5,000 papers on the Free plan; what is built: `storage-sync`, in the roadmap. |
| [LOCAL_STATE_CAPACITY_FOLLOWUP.md](plans/LOCAL_STATE_CAPACITY_FOLLOWUP.md)           | Deferred capacity analysis; authorizes no capacity increase or migration.                                                                    |
| [CITATION_MAP_PLAN.md](plans/CITATION_MAP_PLAN.md)                                   | Graph semantics, shared data contracts and acceptance; its window, handoff and collection passages are historical since 2026-09-23.          |
| [CITATION_MAP_UI_PLAN.md](plans/CITATION_MAP_UI_PLAN.md)                             | The graph's visual encoding, input details and state table; its window composition and handoffs are historical since 2026-09-23.             |
| [REFERENCE_CENTER_PLAN.md](plans/REFERENCE_CENTER_PLAN.md)                           | The reference list's semantics, shared-service reuse and import boundaries; its standalone window merged into the Center on 2026-09-23.      |
| [RELATIONSHIP_IMPLEMENTATION_PLAN.md](plans/RELATIONSHIP_IMPLEMENTATION_PLAN.md)     | Dependency order, priorities, implementation steps and completion criteria across References Center and Map.                                 |
| [CENTER_DECOMPOSITION_PLAN.md](plans/CENTER_DECOMPOSITION_PLAN.md)                   | The order, contract and acceptance for taking the Zotero Craft window's 3,100-line closure apart.                                            |
| [STATUS_SYMBOL_DESIGN_PLAN.md](plans/STATUS_SYMBOL_DESIGN_PLAN.md)                   | Native numbers plus a unified SVG status family, confirmed symbol mapping, optical sizing and cross-platform validation.                     |
| [MAP_THEME_PLAN.md](plans/MAP_THEME_PLAN.md)                                         | Map theme trial rationale, scoped repairs and remaining native visual acceptance.                                                            |

## Frozen records

Historical plans, reviews and session evidence kept to explain decisions. They are not
descriptions of current behaviour and must not be read as instructions.

| Document                                                                                     | Records                                                                                                                                                 |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [TEST_SUITE_AUDIT.md](validation/TEST_SUITE_AUDIT.md)                                        | The test inventory and findings of 2026-11-10.                                                                                                          |
| [SYNC_IMPLEMENTATION_PLAN.md](plans/SYNC_IMPLEMENTATION_PLAN.md)                             | The stages once proposed for the per-device snapshots.                                                                                                  |
| [CROSS_DEVICE_SYNC_TEST_CHECKLIST.md](validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md)        | Scenarios for the old per-device snapshots.                                                                                                             |
| [SYNC_STORAGE_LIFECYCLE_TEST_MATRIX.md](validation/SYNC_STORAGE_LIFECYCLE_TEST_MATRIX.md)    | Test coverage of the old snapshot transport.                                                                                                            |
| [SYNC_STORAGE_GROWTH_POLICY.md](design/SYNC_STORAGE_GROWTH_POLICY.md)                        | Retention of the old per-device snapshots.                                                                                                              |
| [CROSS_DEVICE_SYNC_DESIGN.md](design/CROSS_DEVICE_SYNC_DESIGN.md)                            | The per-device snapshot protocol through 0.21.0.                                                                                                        |
| [WORKSPACE_ORGANIZATION_PLAN.md](archive/WORKSPACE_ORGANIZATION_PLAN.md)                     | Completed workspace migration plan; current placement and source-path constraints are in the layout guide.                                              |
| [TYPOGRAPHY_ADAPTATION_PLAN.md](archive/TYPOGRAPHY_ADAPTATION_PLAN.md)                       | Original native typography audit and implemented proposal; current rules and remaining platform acceptance are linked in its notice.                    |
| [CITATION_CENTER_MIGRATION_PLAN.md](archive/CITATION_CENTER_MIGRATION_PLAN.md)               | Implemented chrome-host and stylesheet migration; later merges supersede the separate-window structure, with remaining acceptance linked in its notice. |
| [CENTER_DECOMPOSITION_REVIEW_20260927.md](archive/CENTER_DECOMPOSITION_REVIEW_20260927.md)   | Decomposition and spacing review snapshots, native reassessment and progress-window count diagnosis; later proposals await authorization.               |
| [CENTER_MERGE_PLAN.md](archive/CENTER_MERGE_PLAN.md)                                         | The decided design and staged merge of the two Centers into one window, completed 2026-09-23; current behaviour is in the product design.               |
| [MAP_MERGE_PLAN.md](archive/MAP_MERGE_PLAN.md)                                               | The decided design and staged merge of the Map window into the Center as two graph views, completed 2026-09-23.                                         |
| [MAP_REGION_PLAN.md](archive/MAP_REGION_PLAN.md)                                             | The bounded Map region, corner camera buttons with in-window fullscreen and the ring layout by level, built 2026-09-23; desktop acceptance open.        |
| [CITATION_WINDOW_FOCUS_REVIEW_20260918.md](archive/CITATION_WINDOW_FOCUS_REVIEW_20260918.md) | Original focus proposals, withdrawn alternatives and Windows observations.                                                                              |
| [CITATION_WINDOW_IMPLEMENTATION_PLAN.md](archive/CITATION_WINDOW_IMPLEMENTATION_PLAN.md)     | Historical window implementation plan and withdrawn requirements.                                                                                       |
| [CITATION_WINDOW_UPGRADE_PLAN.md](archive/CITATION_WINDOW_UPGRADE_PLAN.md)                   | Historical window and reading-continuity review.                                                                                                        |
| [HANDOFF_ARCHIVE.md](archive/HANDOFF_ARCHIVE.md)                                             | Superseded handoff snapshots and decision context until 2026-10-26; later ones are in Git. Nothing is added.                                            |
| [NEXT_DEVELOPMENT_PLAN.md](archive/NEXT_DEVELOPMENT_PLAN.md)                                 | A completed plan. It redirects to `handoff.md` for anything current.                                                                                    |
| [MULTI_ITEM_CITATION_REPAIR_PLAN.md](archive/MULTI_ITEM_CITATION_REPAIR_PLAN.md)             | beta.8 identity/migration repair and its historical observations; current rules and remaining acceptance are linked in the opening notice.              |
| [STATE_PROJECTION_REVIEW_BETA6.md](archive/STATE_PROJECTION_REVIEW_BETA6.md)                 | beta.6 state derivation review.                                                                                                                         |
| [SYNC_BETA9_DEVICE_LOG_REVIEW.md](archive/SYNC_BETA9_DEVICE_LOG_REVIEW.md)                   | Two-device log analysis, beta.9.                                                                                                                        |
| [SYNC_BETA10_DEVICE_LOG_REVIEW.md](archive/SYNC_BETA10_DEVICE_LOG_REVIEW.md)                 | Two-device log analysis, beta.10.                                                                                                                       |
| [SYNC_BETA12_DEVICE_LOG_REVIEW.md](archive/SYNC_BETA12_DEVICE_LOG_REVIEW.md)                 | Two-device scale baseline, beta.12.                                                                                                                     |
| [SYNC_RELIABILITY_REVIEW_BETA12.md](archive/SYNC_RELIABILITY_REVIEW_BETA12.md)               | Transactions, scheduling, recovery, beta.12.                                                                                                            |
| [SYNC_RESTART_CODE_REVIEW_BETA13.md](archive/SYNC_RESTART_CODE_REVIEW_BETA13.md)             | Restart recovery, beta.13. Its findings were fixed in beta.14.                                                                                          |
| [SYNC_CORRECTNESS_PERFORMANCE_REVIEW.md](archive/SYNC_CORRECTNESS_PERFORMANCE_REVIEW.md)     | The review that produced `SYNC_IMPLEMENTATION_PLAN.md`. Conclusions, not fixes.                                                                         |

Supporting measurements and probes for several of these live under
[../artifacts/](../artifacts/README.md), which has its own index.
