# Shared project instructions

- At the start of a session read this file, `ROADMAP.md` (what remains, and the
  user's decisions) and `CODEX_HANDOFF.md` (the current item and its next step).
  Read every other document only with the work that needs it;
  `doc/README.md#find-documents-by-task` says which. The past is searched, not
  read through: `git log -- <file>` for what changed a file and why, `git blame`
  for a line.

- Every new chat or model must follow `doc/CHANGE_RECORDING_WORKFLOW.md` for
  resuming work, choosing records, committing and releasing. Enable the local
  record hook with `npm run setup:hooks` once per clone. Before committing,
  review the affected records; ordinary intermediate commits receive reminders.
  Before completing a task, merging or pushing to main, run the strict
  `npm run check:records -- --base <task-start-commit>` on its complete range
  (or the staged check for a single commit). Version/release guards remain strict.
  Refresh `CODEX_HANDOFF.md` when unfinished work or the next action changes;
  a chat response is not a substitute for a repository record. An item that ends
  leaves `ROADMAP.md` and `CODEX_HANDOFF.md` in the same commit, which says done,
  superseded or dropped, and by whom. What is still open of it joins or becomes a
  roadmap item. Only the user drops or narrows what the user asked for.

- The only user-facing local XPI export directory is `.scaffold/build/`.
  Run `npm run export:local` for delivery; filenames must be
  `zotero-citation-tracker_MMDDHHmm.xpi` using local month/day/hour/minute, zero-padded
  and in 24-hour time, without beta/version text. Same-minute exports replace
  the same filename. Standard build/release assets remain `citation-tracker.xpi`.
  Do not create alternate candidate/export directories. Keep rollback evidence
  under `.scaffold/baselines/`, separate from the installation link.

- **A clone from before 2026-12-24 is never pushed from.** Its address now names this public
  repository, and a branch or tag pushed from it would publish the earlier history, which cannot be
  taken back. Such a clone, on any computer, is deleted and cloned again; fetching and
  resetting it is not enough, because its old tags and branches stay. A clone is new when
  `git log --all --max-parents=0 --format=%s` prints this one line and no other:
  `Citation Tracker 0.20.1 and the work after it`.

- Version numbers must be continuous. Only a `release: prepare <version>` commit
  may change the version in `package.json` and `package-lock.json`, and the new
  number is the last published version plus one (0.20.1 was published before the repository
  was started anew on 2026-12-24; it has no tag here). Never bump the version inside a
  feature or fix commit, and never skip a number; the published history already
  has `beta.6 -> beta.10 -> beta.13` gaps from doing so. See
  `doc/RELEASE_CHECKLIST.md`.
- Consult `README.md` for user behavior/setup changes, and read the applicable
  current design before changing its code.
- `doc/DOCUMENTATION_RULES.md` says what each document must record and must
  not, why each rule exists, and which parts `npm run check:docs` enforces.
  Read it before adding a document or writing status into one.
- `doc/README.md` says which document in `doc/` still binds, which describes
  current behaviour, and which is a frozen record of one version. Check it
  before treating anything in `doc/` as an instruction.
- Before changing anything visible, read the skill
  [`citation-tracker-ui`](.agents/skills/citation-tracker-ui/SKILL.md): it leads to the design and to the named values.
- Before changing the settings pane, read `doc/PREFERENCES_UI_GUIDE.md` and
  follow its Zotero-native hierarchy, spacing, localization, and review rules.
- This is a Zotero plugin written in TypeScript. Preserve native Zotero behavior
  and use supported Zotero JavaScript APIs; never modify `zotero.sqlite`.
- Do not modify item metadata, tags, notes, or collection names to store plugin
  state unless the user explicitly approves a documented synchronization design.
- Keep changes small. Validate code, dependency and build-tooling changes with
  `npm run build`, `npm run lint:check` and relevant regressions. Pure Markdown
  changes need formatting and `npm run check:docs`, not a production build.
  Reuse passing checks until subsequent changes affect their scope.
- Preserve the context-menu structure, the monitoring indicator semantics and the
  displayed product name, **Zotero Citation Tracker**, as described in
  `doc/design/PRODUCT_BEHAVIOR_DESIGN.md`. The add-on ID
  `zotero-citation-tracker@wangshang-one` is permanent. Do not add monitoring
  controls to the Center.
- Never silently prune citation baselines: they are the user's state, not a cache.
- Do not silently connect a daily Zotero profile, an account or a real library.
  A test on generated data is not an acceptance on the real library.
- Treat `.env` and local Zotero profiles as machine-specific and never publish
  them.
- The active synchronization is that of the tracker store
  (`doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#sync-protocol`). The v2 per-device
  snapshots are the old state, whose code stays until stage 3 of that plan; never
  reactivate them, the folder writer or a shared-file v1 writer, and add no
  compatibility with `citation-tracker.sync.json`.
- Do not claim cross-device synchronization is validated or production-ready: two
  real computers are linked since 2026-12-25, but the scenarios of
  `doc/validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md` have not been gone through.
  It is opt-in and ships unconfigured, so it gates no release; say what is untested
  rather than blocking work on it.
- `npm run typecheck` covers both `src` and `test`. Keep it in `build` and
  `export:local`; never replace it with a bare `tsc --noEmit`, which silently
  skips every test file.
- Test script names in `package.json` are load-bearing: `zotero-plugin.config.ts`
  picks test entry directories from `npm_lifecycle_event`. Renaming
  `test:status-centering`, `test:local-state-storage`, `test:local-state-worker`,
  `test:tracker-store`, `test:sync` or `test:relationships`
  silently runs the default `test` suite instead of failing. The same file names the
  scripts that test the old state without the tracker store; every other one, builds
  included, has it. Change both places together.
- Prefer Zotero's own UI mechanisms over hand-built equivalents: `Services.prompt`
  for prompts, `Zotero.ProgressWindow` for transient notifications, `openDialog`
  with a real XUL document for anything the user must scroll or choose from, and
  the official tree registration APIs for columns. Build UI by hand only where
  Zotero offers nothing, and say so in a comment at that site.
- `nativePopupMenu.ts` popups are native only when the document provides a
  `popupset` (the chrome-hosted feature windows do). Its HTML-`<body>` fallback
  gets no native popup machinery and cannot scroll. Either way, use it only for
  lists bounded by an item's actual locations; never enumerate a library with it.

## Shared rules (from agent-config)

The user's working rules for every model are in the `agent-config` repository beside this one: `../agent-config`, relative to the folder of this file. Before leading work, read its `AGENTS.md` and every file on its read list, in order. If it is not there, use the location in your global instruction file. If you still cannot tell where it is, do not lead, and tell the user.
