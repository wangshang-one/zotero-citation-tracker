# Workspace layout optimization plan

> Historical plan, archived 2026-11-10 after the workspace documentation migration.
> Current placement and source-path constraints belong to the
> [layout guide](../guides/REPOSITORY_LAYOUT.md); commands belong to the
> [development guide](../guides/DEVELOPMENT.md). Source-domain refactoring is
> not a remaining task. Retained local evidence is documented in the layout guide.

Requested on 2026-11-10. The directory migration, checker upgrade, guides,
artwork archive and cache configuration are implemented locally. The original
inventory and mapping below record the migration basis. Map, Center and local-state design sections and Map acceptance now have separate
owners with preserved original heading redirects. Source-domain reorganization
remains a separate follow-up. Twenty-three unreferenced logs were moved without
content changes; referenced logs and legacy probes remain at their existing paths. Current local delivery remains in [the handoff](../../CODEX_HANDOFF.md).

## Audit findings and boundaries

The working-tree inventory before this plan contained 18 root files and 16
root directories including hidden/local directories, 45 flat Markdown files in
`doc/` (index plus 44 classified documents), 176 files in `src/modules/`,
128 in `test/`, eight in `scripts/`, and seven in `assets/`.
`.scaffold/` had 92 loose files and seven directories. Counts include local
uncommitted work; they are not a tracked-only inventory or a permanent target.
No credentials or local profile contents were read. The neighboring MCP and
reference repositories in the IDE workspace are outside this change.

The root is mostly legitimate entry/configuration files, not loose documents
that should all be swept into a folder. More significant issues are:

- All current, planned and historical documents share one physical directory,
  despite a useful existing six-category index (4 rules, 1 guide, 6 designs,
  4 validation documents, 10 plans, 19 frozen records).
- The documentation checker enumerates only direct children of doc. Nested
  Markdown would escape discovery unless the checker changes first.
- Product design is approximately 1,698 lines; the Center checklist 827;
  changelog 5,387. Length signals navigation cost, not proof of obsolete content.
- artifacts intentionally mixes executable probes with their evidence. Four
  directories are selected by npm lifecycle names in the scaffold config.
- Some benchmark runners referenced by artifacts/README.md live only in ignored
  .scaffold. Fresh-checkout reproducibility is therefore not established.
- Generated build cache, local diagnostics, manual helpers and rollback material
  coexist in .scaffold. The installation export and baseline directories already
  have explicit contracts and must remain separate.
- Source modules and tests are flat but named by domain. Moving them is a code
  refactor with import/tooling impact; it is not necessary for document cleanup.

## Root placement decisions

| Files/directories                                         | Decision and reason                                                                                                                                                                                        |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| README.md, LICENSE                                        | Keep: public project and license entry points                                                                                                                                                              |
| CHANGELOG.md                                              | Keep: release config and record checker read this exact path; retain version history                                                                                                                       |
| AGENTS.md, CLAUDE.md                                      | Keep: contributor/model discovery; CLAUDE remains a short redirect                                                                                                                                         |
| CODEX_HANDOFF.md, ROADMAP.md                              | Keep: current engineering checkpoint versus direction, distinct ownership; shorten duplicated prose instead of moving                                                                                      |
| package.json, package-lock.json                           | Keep npm manifest and reproducible lockfile together                                                                                                                                                       |
| tsconfig.json, eslint.config.mjs, zotero-plugin.config.ts | Keep conventional tool entry configs; no config/ wrapper merely to reduce root count                                                                                                                       |
| .gitignore, .gitattributes, .prettierignore, .env.example | Keep repository/tool entry configuration                                                                                                                                                                   |
| .env                                                      | Local ignored configuration; do not move, print, publish or clean                                                                                                                                          |
| tsconfig.tsbuildinfo                                      | Generated and ignored; relocate future output to .scaffold/cache/typescript/ through compiler configuration after checking effective inherited options; remove the old cache only after successful rebuild |
| .git, .github, .githooks, .vscode                         | Keep standard tool locations; .git is not cleanup material                                                                                                                                                 |
| .claude                                                   | Local tool directory: inspect purpose/tracking only, retain unless demonstrated disposable; no blanket hidden-directory deletion                                                                           |
| node_modules, .scaffold                                   | Keep tooling locations; reduce Explorer noise selectively rather than move them                                                                                                                            |
| src, addon, test, typings, scripts, supabase              | Keep existing responsibilities and paths                                                                                                                                                                   |
| doc, artifacts, assets                                    | Keep these three distinct: maintained documentation, reproducible evidence/probes, source artwork                                                                                                          |

## Proposed documentation tree

Retain the name doc, the index path and four rule documents at their existing
paths. This avoids gratuitously breaking AGENTS, CLAUDE, hook diagnostics and
release instructions. Add one level of semantic directories; do not add both
status and topic nesting in the same migration.

```text
doc/
  README.md                       # sole classification and task index
  DOCUMENTATION_RULES.md           # stable rule entry
  CHANGE_RECORDING_WORKFLOW.md     # stable rule entry
  PREFERENCES_UI_GUIDE.md          # stable rule entry
  RELEASE_CHECKLIST.md            # stable rule entry
  guides/                        # doing development or operating the system
  design/                        # current implemented behavior
  validation/                    # maintained checklists and audits
  plans/                         # pending implementation/acceptance plans
  archive/                       # frozen proposals and investigation records
```

Each document retains exactly one classification in doc/README.md. Folder names
must not be inferred solely from suffixes: RELEASE_CHECKLIST is a rule,
ZOTERO_10_COMPATIBILITY_AUDIT is maintained validation, and TYPOGRAPHY_ADAPTATION_PLAN
is frozen. Do not declare pending platform acceptance passed merely to archive a
plan. The new organization plan itself eventually belongs in doc/plans while
active; it is added flat now because nested discovery has not been implemented.

### Exact first-pass document mapping

All destinations below are proposed, not existing installation paths. Preserve
basenames during this pass so layout changes are reviewable independently of
renaming or content splitting.

| Existing file under doc/                   | Destination directory             |
| ------------------------------------------ | --------------------------------- |
| `DOCUMENTATION_RULES.md`                   | `doc/ (retain stable rule paths)` |
| `CHANGE_RECORDING_WORKFLOW.md`             | `doc/ (retain stable rule paths)` |
| `PREFERENCES_UI_GUIDE.md`                  | `doc/ (retain stable rule paths)` |
| `RELEASE_CHECKLIST.md`                     | `doc/ (retain stable rule paths)` |
| `SUPABASE_SYNC_SETUP.md`                   | `doc/guides/`                     |
| `CITATION_DISCOVERY_AND_IMPORT_DESIGN.md`  | `doc/design/`                     |
| `PRODUCT_BEHAVIOR_DESIGN.md`               | `doc/design/`                     |
| `CITATION_WINDOW_FOCUS_DESIGN.md`          | `doc/design/`                     |
| `CROSS_DEVICE_SYNC_DESIGN.md`              | `doc/design/`                     |
| `SYNC_SCHEMA_V2_DESIGN.md`                 | `doc/design/`                     |
| `SYNC_STORAGE_GROWTH_POLICY.md`            | `doc/design/`                     |
| `CITATION_CENTER_TEST_CHECKLIST.md`        | `doc/validation/`                 |
| `CROSS_DEVICE_SYNC_TEST_CHECKLIST.md`      | `doc/validation/`                 |
| `SYNC_STORAGE_LIFECYCLE_TEST_MATRIX.md`    | `doc/validation/`                 |
| `ZOTERO_10_COMPATIBILITY_AUDIT.md`         | `doc/validation/`                 |
| `LOCAL_STATE_STORAGE_MIGRATION_PLAN.md`    | `doc/plans/`                      |
| `SYNC_IMPLEMENTATION_PLAN.md`              | `doc/plans/`                      |
| `LOCAL_STATE_CAPACITY_FOLLOWUP.md`         | `doc/plans/`                      |
| `CITATION_MAP_PLAN.md`                     | `doc/plans/`                      |
| `CITATION_MAP_UI_PLAN.md`                  | `doc/plans/`                      |
| `REFERENCE_CENTER_PLAN.md`                 | `doc/plans/`                      |
| `RELATIONSHIP_IMPLEMENTATION_PLAN.md`      | `doc/plans/`                      |
| `CENTER_DECOMPOSITION_PLAN.md`             | `doc/plans/`                      |
| `STATUS_SYMBOL_DESIGN_PLAN.md`             | `doc/plans/`                      |
| `MAP_THEME_PLAN.md`                        | `doc/plans/`                      |
| `TYPOGRAPHY_ADAPTATION_PLAN.md`            | `doc/archive/`                    |
| `CITATION_CENTER_MIGRATION_PLAN.md`        | `doc/archive/`                    |
| `CENTER_DECOMPOSITION_REVIEW_20260927.md`  | `doc/archive/`                    |
| `CENTER_MERGE_PLAN.md`                     | `doc/archive/`                    |
| `MAP_MERGE_PLAN.md`                        | `doc/archive/`                    |
| `MAP_REGION_PLAN.md`                       | `doc/archive/`                    |
| `CITATION_WINDOW_FOCUS_REVIEW_20260918.md` | `doc/archive/`                    |
| `CITATION_WINDOW_IMPLEMENTATION_PLAN.md`   | `doc/archive/`                    |
| `CITATION_WINDOW_UPGRADE_PLAN.md`          | `doc/archive/`                    |
| `HANDOFF_ARCHIVE.md`                       | `doc/archive/`                    |
| `NEXT_DEVELOPMENT_PLAN.md`                 | `doc/archive/`                    |
| `MULTI_ITEM_CITATION_REPAIR_PLAN.md`       | `doc/archive/`                    |
| `STATE_PROJECTION_REVIEW_BETA6.md`         | `doc/archive/`                    |
| `SYNC_BETA9_DEVICE_LOG_REVIEW.md`          | `doc/archive/`                    |
| `SYNC_BETA10_DEVICE_LOG_REVIEW.md`         | `doc/archive/`                    |
| `SYNC_BETA12_DEVICE_LOG_REVIEW.md`         | `doc/archive/`                    |
| `SYNC_RELIABILITY_REVIEW_BETA12.md`        | `doc/archive/`                    |
| `SYNC_RESTART_CODE_REVIEW_BETA13.md`       | `doc/archive/`                    |
| `SYNC_CORRECTNESS_PERFORMANCE_REVIEW.md`   | `doc/archive/`                    |
| `WORKSPACE_ORGANIZATION_PLAN.md`           | `doc/plans/`                      |

### Content and navigation gaps

Add only two maintained guides, with distinct responsibilities:

1. `doc/guides/REPOSITORY_LAYOUT.md`: directory responsibilities, where a new
   file belongs, tracked/local/generated boundaries, artifact retention and
   cleanup decisions. It owns the lasting layout rules after this plan retires.
2. `doc/guides/DEVELOPMENT.md`: fresh-clone prerequisites, .env.example setup
   without secrets, hook setup, build/typecheck/lint/native test commands,
   disposable-profile constraints, production versus local export and how to
   locate results. Link release rules instead of duplicating them. Distinguish
   default CI tests, opt-in native suites and manual Node/benchmark commands.

Link these from README and the task index. Do not add CONTRIBUTING, a second
architecture overview and multiple per-folder indexes that repeat the same guide.
Expand artifacts/README.md with runner availability and reproducibility status;
expand assets/README.md with current versus historical asset paths. Existing
Supabase setup/schema documentation can remain its authority: a new supabase
README is unnecessary unless navigation remains poor after the guide is added.

After directory migration is stable, review a separate content split of
PRODUCT_BEHAVIOR_DESIGN into current UI/window, local-state, relationship and MCP
sections. Preserve a concise product overview and stable section-anchor redirects
where external/root links rely on them. Do not duplicate existing sync/import/focus
authorities. Split the large Center checklist by matching behavior owner only
with a clear navigation index. This is a second pass, not automatic line-count
based fragmentation. Leave CHANGELOG history in place because release tooling
and historical links depend on it.

## Artifacts, artwork and generated files

Keep active probe/evidence directories in artifacts in the first pass, including
local-state-stage-a, local-state-worker, relationship-native and status-centering.
The last is intentionally skipped historical testing, not an orphan to remove.
Do not alter npm lifecycle names or test entry routing for cosmetic layout.

For benchmark runners existing only in .scaffold, determine whether reproducing
current evidence still matters. If yes, review/redact machine-specific paths and
promote a reproducible runner beside its benchmark in artifacts, with prerequisites
and inputs documented. If no, label the evidence historical/non-reproducible from
a fresh checkout; do not invent missing runners or delete its evidence.

In assets retain the canonical citation-tracker-final-master-v2.png, production
mask and README at the current paths. Move the four explicitly historical PNGs
(final-master, icon-master-alpha, icon-master, logo-source) to assets/archive/
after checking references. Update the artwork index; archive, do not delete.
Runtime icons remain in addon/content/icons and packaging must be unchanged.

Introduce .scaffold/logs and .scaffold/scratch for future owned logs and temporary
probes only after auditing callers. Do not move files that existing manual runners
still reference. .scaffold/build is the only local delivery directory;
.scaffold/baselines retains rollback evidence and must never be blanket-cleaned.
Native test/production-lifecycle profiles and cache directories require ownership
and process-use checks before cleanup. Never touch daily Zotero profiles.

Cleanup categories:

- Safe candidates after regeneration is verified: obsolete root tsbuildinfo,
  duplicate generated bundles and superseded routine logs with no unique evidence.
- Review individually: temporary probes, copied bootstrap/config backups, release
  note drafts and historical exports. Check references, reproducibility and whether
  they are the only recovery/evidence copy before proposing removal.
- Retain: canonical assets, referenced reports/measurements, active test inputs,
  current XPI, rollback baselines, .env, tooling instructions and local profiles.

Do not treat ignored/untracked as disposable. Produce an explicit cleanup manifest
(path, purpose, regeneration command or retained evidence, proposed action) before
any deletion. For Windows recursive operations resolve absolute paths and verify
workspace containment; use native PowerShell literal paths without shell mixing.

Optionally hide node_modules and **/*.tsbuildinfo in this repository's VS Code
Explorer. Keep .scaffold visible for installation exports and diagnostics; do not
hide .env or all dotfiles. Explorer visibility is not a substitute for organization.

## Dependency-aware migration sequence

1. Record a checkpoint preserving the current uncommitted UI/lifecycle changes
   and current export. Review the complete diff; no reset, blanket clean or
   automatic commit/push. Capture the source/destination manifest.
2. Upgrade check-docs discovery to recursive doc Markdown enumeration with full
   relative paths, one-category enforcement, nested local links/anchors and
   frozen notices. Add regressions for nested missing/duplicate classifications,
   duplicate basenames, moved relative links, missing targets and escaping paths.
   Validate links from artifacts/README and assets/README as maintained entry
   documents too; frozen historical bodies retain their existing exemption.
3. Move documents according to the mapping in one reviewable structural batch.
   Update root instructions, all current Markdown links, source/config/test path
   references and checker fixtures. Audit frozen-body relative links: rebase only
   mechanical links to moved existing targets, preserve historical prose, and
   record genuinely unavailable historical references without inventing replacements.
   Git history lookup must follow renames; don't leave duplicate authoritative files.
4. Add the two guides and update navigation/ownership rules. Keep the six logical
   categories; adapt documentation rules from flat doc/*.md wording to recursive
   classification. Reconcile mixed plans against implementation individually.
5. Separate historical artwork, relocate generated TS cache, and then perform only
   manifest-approved local cleanup. Keep optional Explorer changes separate.
6. Consider large-document splitting and source/test domain folders as separate
   follow-ups after the first layout is accepted. src/modules' 176 files merit
   a domain map, not an immediate import rewrite in a documentation task.

## Validation and delivery

For a docs-only mapping, formatting and check:docs must pass, including broken
links and unique classification. Changes to the checker/build/cache configuration
require their regression tests, lint:check and build (which includes src AND test
typechecks). Test routing changes, if any, require proof the intended suite was
selected, not simply a green default-suite result. Avoid rebuilding solely to
check prose; builds clear the local installation export.

Compare before/after tracked-file manifests: every removed tracked path must have
an intentional destination or approved cleanup rationale. Check that no .env,
profile, generated output or machine-specific path enters version control. Verify
production bundle checks and unchanged package/lock version. Run strict record
checks over the entire task and update handoff/Unreleased with actual results.
This planning task exports no XPI and claims no completed migration or platform
validation. The implementation task should finish with an index newcomers can
navigate, functioning tools and preserved evidence, not just a smaller root listing.
