# Change recording workflow

This is the recording procedure for every contributor and AI model, across
sessions, commits and releases. [Documentation rules](DOCUMENTATION_RULES.md)
own document responsibilities; this procedure owns when to update them.

## Start or resume work

1. Read [AGENTS.md](../AGENTS.md), [ROADMAP.md](../ROADMAP.md) and
   [handoff.md](../handoff.md). Read any other document only with the work
   that needs it, for example [README.md](../README.md) for user behavior or setup
   changes. Claude enters through
   [CLAUDE.md](../CLAUDE.md), which redirects to the same rules.
2. Inspect `git status`, the relevant working/staged diff and recent commits.
   Preserve unfinished changes. Chat history is context, not the project record.
   Compare the roadmap and the handoff with the commits since they were written: an
   item that ended but is still listed, or unfinished work without a resume point,
   is corrected first.
3. When editing documents, read [the rules](DOCUMENTATION_RULES.md). Use
   [the task routes](README.md#find-documents-by-task) to find applicable guides,
   current designs and checklists.
   Reuse already-read guidance in the same session unless it changed.
   Frozen records are evidence, not
   instructions. Resolve discrepancies against code and the user's decisions.
4. Run `npm run setup:hooks` once per clone. It enables this repository's
   commit-message check and its check before a push, and refuses to replace an existing
   custom hook setup. With custom hooks, integrate `.githooks/commit-msg` and
   `.githooks/pre-push` into that setup explicitly.

Do not create a document for each chat or model. Before editing, identify the
documents affected by the intended behavior and the evidence needed to verify it.
Earlier validation applies only to its recorded scope and revision; distinguish
inherited evidence from checks run in the present work.

## Choose the record by the change

| Change                                                    | Required record                                                                                                                                                                                                                           |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Feature, bug fix or changed behavior                      | One short entry in `CHANGELOG.md` → `Unreleased`; affected current design, user instructions and checklist where their statements change.                                                                                                 |
| Refactor or dependency change                             | `Unreleased` when behavior, compatibility or release expectations change; internal maintenance may explain its purpose and verification in the commit message.                                                                            |
| Test, tooling, CI or formatting only                      | An informative maintenance commit message with relevant verification; optionally update existing validation evidence without adding a release bullet.                                                                                     |
| Documentation governance or substantive correction        | Update the owning rule/design and index if classification changes; use `Unreleased` when the change affects contributor or user expectations.                                                                                             |
| Typo, formatting or link-only documentation correction    | The corrected document and an informative commit message are sufficient.                                                                                                                                                                  |
| Decision of the user, new direction, deferral, withdrawal | The design that owns the part, under `Decided by the user`, with the date; without one the open item in `ROADMAP.md`, and a goal there; the relevant plan for actionable scope; retain a dated withdrawal notice on historical proposals. |
| Work stopped, chat/model changed, or next action changed  | Refresh `handoff.md` before handing over; before other work replaces it, write the resume point on the item in `ROADMAP.md`.                                                                                                              |
| An item of the roadmap ended                              | Remove it from `ROADMAP.md` and `handoff.md` in one commit that says done, superseded or dropped, and by whom; what is still open gets its item.                                                                                          |
| Release preparation or later release acceptance           | The version's dated changelog section and its validation, following the release procedure below.                                                                                                                                          |

Each changelog bullet states in one to three lines what users notice. Beside it
stands one short `Validation:` paragraph, one or two sentences: what was checked on
which Zotero version, and what was not. `check:records` asks for both. Test
counts, reviews and the course of the work belong in the commit message. Maintenance
that users do not notice needs no entry: its subject or a `Record-Reason:` trailer
records it (below). A feature behind a build switch gets one short entry that says
so. Old entries are not rewritten.
Separate prefixed `Validation:` paragraphs for distinct scopes/revisions are for a
release's record; the checker reads all of them.
Follow [the ownership rule](DOCUMENTATION_RULES.md#6-each-maintained-fact-has-one-authoritative-source)
for evidence detail and the implementation/release boundary. Never turn an
inspection into a passed test or copy old totals as new results.

Apply [risk-based rule strength](DOCUMENTATION_RULES.md#match-rule-strength-to-the-risk)
when choosing acceptance requirements. Consecutive corrections to one unfinished
documentation task can update its existing change bullet and scoped validation;
do not append a new ledger entry for each review turn. Keep materially different
test scopes and published evidence distinct.

The handoff states the current item, its next step or blocker, what is open in that
step, evidence links and delivery state (local, pushed, published). Later work,
open acceptances of finished work stand in the roadmap, the user's decisions in the designs
([rule 2](DOCUMENTATION_RULES.md#2-the-handoff-states-what-is-true-it-never-narrates-what-happened)).
It is not a session transcript, a second
test ledger or a copy of Git history. A final chat response alone is insufficient
for unresolved work. If the user postpones documentation, leave an explicit
pending-record item and identify it in the handoff response; do not claim the
changes are ready to commit or publish.

## Classify and maintain documents

Before adding a file, name the question it answers and check whether an existing
document owns it. Reuse that document unless the question is distinct. Each
`doc/**/*.md` receives exactly one index entry under rules, operational guides, implemented designs,
test checklists/audits, plans/deferred proposals, or frozen records.

Classification follows content, not filename. A proposal becomes an implemented
design only after checking the implementation. When a plan is finished or
withdrawn, move its index entry to frozen records and add an opening notice
linking to the current authority. Preserve the original body. Before freezing a
plan, reconcile enduring rules with the implementation and transfer them to the
owning current design; transfer unresolved acceptance to the relevant maintained
checklist, and remaining implementation work to an active plan. Where follow-up
remains, a roadmap item links these destinations, and so does the opening notice.
Archiving a plan retires its instructions; it does not declare its untested
acceptance criteria passed. Do not label a partly validated plan complete merely
because code exists.

## Before committing

1. Review the diff and search current documentation for removed identifiers,
   renamed labels and changed behavior. Update each affected owner.
2. Record one logical change once. Prefer code and records together, but allow
   follow-up records during development. Complete the records before marking a
   task finished, merging a PR, pushing directly to `main`, or publishing.
   Intermediate local commits may carry pending-record reminders.
3. Match verification to the change. Markdown-only changes need formatting and
   `npm run check:docs`; they do not require a production build. Code, dependency
   or build-tooling changes need `npm run lint:check`, `npm run build` and relevant
   regressions. Reuse passed checks if no subsequent edit affects their scope.
   Record failures and checks not run honestly, in the commit message with the
   counts; passing the record check alone does not make a change validated.
4. Inspect the staged diff: unstaged documentation cannot accompany a commit.
   The installed `pre-push` hook runs the strict check on what a push adds to `main`, as CI
   does. It leaves other branches and tags to CI.
   The installed `commit-msg` hook reminds about missing ordinary records while
   allowing intermediate commits. It still blocks version violations and
   incomplete release preparation. Before completing a multi-commit task, run
   `npm run check:records -- --base <task-start-commit>`; for a single staged
   change use `npm run check:records` (with a message file if relying on a
   maintenance message). These commands and CI remain strict.

Behavior changes require a changed `Unreleased` bullet and refreshed
`Validation:` evidence across the complete changeset. Existing evidence can be
explicitly retained with its scope, but must not silently stand in for new checks.
Release preparation instead requires an updated dated
record for the package version. A fix to a prepared, untagged version may update
that version's notes and validation together instead of `Unreleased`, without
changing the package version. The checker requires a version-changing
`release: prepare <version>` commit in available history and no local
`v<version>` tag. Refresh remote tags before using this exception; missing local
tags alone do not prove that a version is unpublished. A tagged version's new
fixes belong in `Unreleased`; later acceptance uses the addendum described below.
For historical range checks, a dated record remains valid when the checked
endpoint is at or before its version tag. If a range crosses that tag, check new
changes and records from the tag onward separately from the earlier preparation;
an old preparation subject cannot exempt later work. A tag on a divergent branch
does not authorize dated records for new work on this branch.
Markdown-only commits still require the review
above; the automatic check does not decide their semantic significance.

An internal maintenance change with no release-note impact may explain that
decision in exactly one commit-message trailer:

```text
Record-Reason: Adjust fixture formatting only; no behavior or validation scope changes.
```

The reason must explain why release notes are unnecessary; no minimum character
count applies. Empty or standalone placeholder reasons fail.
Feature/fix changes must not use this exception; `feat:` and `fix:` subjects
are mechanically rejected when relying on it. Other subject names do not waive
the semantic rule. For manual checking of the exception, pass
`npm run check:records -- --message-file <file>` with the intended full message.

For a changeset confined to Markdown, `test/`, `scripts/`, `.github/` and
`.githooks/`, informative `test:`, `ci:`, `build:`, `chore:`, `docs:` or `style:`
messages can serve as the record, without a special trailer. Alternatively,
refresh the existing validation paragraph for test-only work. Path/subject
checks cannot prove intent: behavior changes still require release notes.

CI runs `check:records --base <commit>` over the full PR/push range, independently
of local hooks. A changeset outside those maintenance paths needs changed notes
and validation, or a maintenance reason on each non-Markdown commit. Package and lockfile versions must
agree; a version change requires `release: prepare <version>` as its exact
commit subject. Range checks include merge commits and the final package/lockfile
state. A merge may inherit an existing parent version, but may not lower a
three-part version below any parent. Introducing a new version during merge
resolution still needs the release subject; a subject alone does not establish
release preparation without an actual version transition. Merge-only
changes participate in the record check as well. The last published version
and allowed increment still require the release checklist; local tags are a
conservative guard for prepared-version records, not proof of publication state.

## Before and after publication

Follow [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md). Move completed `Unreleased`
notes to `## <version> - YYYY-MM-DD`, retaining unfinished notes in `Unreleased`.
Include change bullets and scoped `Validation:` paragraphs distinguishing passed,
failed and untested applicable checks. Do not leave TODO/TBD placeholders in
any release bullet or an empty `Validation:` paragraph alongside complete ones;
normal prose mentioning TODO labels is allowed. Run
`npm run check:records -- --release` before tagging.
The release workflow and the `prerelease` npm command repeat this guard.

After publication, record acceptance results as a dated addendum in that
version's section, with evidence and outstanding checks. Preserve the original
release-time claims rather than silently turning them into later results.
Update the handoff and the roadmap if delivery, next actions or open acceptances
change. Do not bump the
package version merely to record acceptance. These rules authorize no push,
tag or publication beyond the user's requested scope.

## What enforcement proves

`check:docs` checks classification, notices, titles and local Markdown links.
`check:records` checks staged/range record presence, release-record structure
and version-field/commit-subject consistency. Neither verifies the truth or
completeness of prose, reasons or validation evidence.

Hooks are local, must be enabled on each clone and can be bypassed. CI supplies
an independent check after pushing; required branch protection must be configured
on the host to prevent merges on failed checks. Repository files alone do not
establish that protection. Reviewers remain responsible for content, including
whether the handoff and current design need an update.
