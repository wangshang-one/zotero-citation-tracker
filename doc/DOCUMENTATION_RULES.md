# Documentation rules

Every rule below exists because something went wrong here. The failure is named
with the rule, because a rule whose reason has been forgotten gets deleted by
the next person who finds it inconvenient.

The structural rules marked **Checked** run through `npm run check:docs`, inside
`npm run lint:check` and therefore in CI. The command also runs the checker's own
fixture regressions. Content and evidence still require human review.

[Change recording workflow](CHANGE_RECORDING_WORKFLOW.md) defines the mandatory
recording triggers, cross-session handover and commit/release guards. `CLAUDE.md`
is an entry link to the shared rules in `AGENTS.md`, not a second rule source.

## 1. Each document answers one question

If you cannot say which question a document answers, do not write it. If two
documents answer the same question, one of them will go stale.

| Document                            | The question it answers                                                  |
| ----------------------------------- | ------------------------------------------------------------------------ |
| `AGENTS.md`                         | What must the next agent not get wrong?                                  |
| `handoff.md`                        | What is the current item, and what is its next step?                     |
| `ROADMAP.md`                        | What is the goal, what remains, and in what order?                       |
| `README.md`                         | What does this plugin do, for someone using it?                          |
| `CHANGELOG.md`                      | What do users notice in a version, and what was validated for a release? |
| `doc/README.md`                     | Which document still binds?                                              |
| `doc/*_DESIGN.md`                   | How does the current repository implementation work, and why that way?   |
| Operational guides in `doc/`        | How do I configure or operate the current implementation?                |
| `doc/*_PLAN.md`                     | What was decided to build, and in what order?                            |
| `doc/*_CHECKLIST.md`, `*_MATRIX.md` | What must be verified, under which conditions, and with what evidence?   |
| `doc/*_REVIEW_*.md`                 | What was found on one version, on one day?                               |
| `doc/archive/HANDOFF_ARCHIVE.md`    | How did we get here, until 2026-10-26? (Later: Git.)                     |
| `artifacts/`                        | The measurements underneath a conclusion.                                |

Discovery is recursive under doc/; nested documents are classified by full relative
path. The maintained artifacts/README.md and assets/README.md entry links are also
checked. File placement is owned by [the layout guide](guides/REPOSITORY_LAYOUT.md).

The index assigns one primary role: rules, operational guides, implemented
designs, validation checklists/audits, plans, or frozen records. Choose by the
main question, not a filename suffix: the preferences UI guide and release
checklist primarily govern contributor actions, so remain rules. Task routes
may link to the same document repeatedly without giving it another owner.

## 2. The handoff states what is true; it never narrates what happened

It reached 1932 lines on 2026-09-18, half of it session records, including a
629-line validation narrative with no headings at all. `AGENTS.md` requires it
to be read before changing code, so the length was not a tidiness problem: it
made a mandatory rule impossible to obey.

It grew again until 2026-12-23 (490 lines: a finished entry stayed because it had an
open tail without another home) and until 2027-01-01 (the roadmap 432 lines: every
decision of the user stayed there for good). So each kind of text has one place, as in
`docs/plan-files.md` of agent-craft:

- **The handoff** holds the current item and its next step, with what that step needs:
  which stages and checks count already, the state of the tree and of the delivery, and
  every open finding. It is written anew at each breakpoint, not added to.
- **`ROADMAP.md`** holds the goals, which are only the present direction and the limits
  common to all remaining work, and the remaining work in order. An item has a stable
  name, a purpose, links to what the user decided on it, what it waits for, when it
  ends, and its function (core, support or edge of the goal). Nothing that is done. A
  sentence that puts work in an order says who decided it.
- **What the user decided** stands once, in the design that owns the part, under
  `Decided by the user` near its top, with its date; what they do not want stands there
  too. Until there is a design it stands on the open item.
- **Facts of one computer** (tools, paths, lists of records) stand in the README of its
  records folder, not in the repository.
- **A part that is done** leaves both files at the next breakpoint, also while its item
  goes on.
- **An item that ends** leaves both files in the commit that says done, superseded
  or dropped, and by whom. Its open tail joins or becomes a roadmap item, a fact
  that later work relies on goes to the document that owns it, and the rest stays in
  Git. There is no history file. Only the user drops or narrows requested work.
- **An item that is paused** gets its resume point in the roadmap before the handoff
  is replaced.

History is searched (`git log -- <file>`, `git blame`), not read through.
Grammatical tense does not determine where a fact belongs.

No check counts lines: a limit makes dropping the remedy, and the one of 1200 lines
prevented nothing.

## 3. A record carries a notice; a current document does not

Two plans specified a collection-filing retry and an import notification area
long after both had been deliberately removed. A plan is read as intent and
then implemented, so a stale one does not merely misinform: it commissions work
that was already rejected.

Documents that are history open with a blockquote saying so. Current documents
carry no status marker at all, because `doc/README.md` states the
classification and a fact kept in two places drifts apart. The asymmetry is
deliberate. The dangerous direction is reading a record as an instruction.

**Checked:** every document listed under Frozen records in `doc/README.md`
has a parsed blockquote starting within its first 12 lines. Code examples do not
count as notices. Reviewers must still confirm the notice actually identifies
the record and directs readers to the current authority.

## 4. A completed behaviour change includes its documentation

The import design still told a reader to call Zotero's available-file resolver
after that call had been removed on the user's explicit instruction. `README.md`
promised users a retry with no remnant anywhere in the source. The handoff
described an outcome panel that had been deleted.

None of that was found by reading carefully. It was found by grepping for the
thing that had been removed. Before completing a behaviour-changing task,
search the documents for the removed identifier and for any user-visible label
that changed. `git grep -i` is the entire technique.

The record guard checks whether a changeset includes a record or a justified
maintenance record. Intermediate commits may supply records in a follow-up;
the complete task must include them before completion, merge or direct push to
main. No tool can tell whether a sentence is still true: reviewing
affected documents remains mandatory even when the mechanical check passes.

## 5. A withdrawn requirement is annotated, not deleted

Deleting a historical decision hides why it was rejected, and the next round
can propose it again. Preserve withdrawn proposals in their historical record
with a dated notice identifying the replacement. Correct current instructions
in place and link that decision where useful; do not leave obsolete directions
active or freeze an entire current guide for one corrected requirement.

## 6. Each maintained fact has one authoritative source

`CHANGELOG.md` has one short entry, one to three lines, for each change users
notice, under its version. Test totals and the course of the work belong in the
commit message, and measurements under `artifacts/`. Release validation belongs to the version's
Validation record. The handoff does not maintain another test total. Test totals and
validation results are never copied into `README.md` or `ROADMAP.md`. The document
index classifies documents and describes their scope,
without maintaining another copy of completion dates or validation results.
Entries written before 2026-12-23 are longer and are not rewritten.

Reader-specific summaries are allowed: a README explains how to use a feature,
while its design explains how it works. Link to the authoritative detail instead
of copying changing status or measurements. Repetition of a necessary safety
constraint is not a second source of status.

A release states its maturity in that Validation record, naming which gates
passed and which are open. This replaced the `beta` suffix, which could say
only that something was unproven, never what.

Beside an entry under `Unreleased` stands one short `Validation:` paragraph, one or
two sentences: what was checked on which Zotero version, and what was not. A
release's record may need one for each materially different scope or tested revision;
each names the scope/revision, result, untested boundary and available evidence.
Do not accumulate debugging chronology or copy a full test list. Put durable
diagnostic evidence under `artifacts/` only when readers need it; link existing
tests or CI runs instead of creating an evidence file for every task.
`check:records` reads all top-level `Validation:` paragraphs in the version
section, so later scoped results are checked along with the first paragraph.

Current designs and the working-branch README describe the implementation in
that repository revision, including unreleased changes. They do not establish
what an installed release contains. `Unreleased` holds pending release changes;
dated version sections record release scope and validation, and the handoff
states whether the current work is local, pushed or published. A prepared dated section
alone does not prove publication: confirm the published tag/release when needed.
Use the matching tag's documentation when reviewing an installed version.
Keep this boundary here and in the index rather than adding status headers to
every design. Handoff summaries link to enduring rules instead of duplicating
export formats, commands and procedures owned by `AGENTS.md` or a rule document.

## 7. What never goes into any document

- Credentials, tokens, Supabase session material, `.env` contents.
- Absolute paths into a personal Zotero profile, or the contents of a personal
  library.
- Whole debug logs. Extract the measurement, state it, and cite the file kept
  under `artifacts/`.
- Duplicate commit-by-commit timelines or pasted diffs. Concise change summaries,
  decision reasons, evidence links and necessary current-state context belong in
  their owning documents even when Git contains supporting information.

## 8. A review is written once

A frozen review describes one version on one day. If its findings are fixed
later, update its opening notice and leave the original body alone. The body
is evidence. Maintained audits and checklists follow their classification in
the index: correct their current claims and link dated evidence, without
rewriting past execution results. A filename containing "audit" or "review"
does not by itself freeze a document.

## 9. Every document is reachable

Six documents were linked from nowhere, so the only way to learn what they were
was to open them. Unreachability is what lets a stale document survive: nobody
finds it in order to correct it.

**Checked:** every `doc/**/*.md` except the index itself has exactly one entry in
the first column of a classification table in `doc/README.md`. Repeated entries
fail even within the same category; prose links do not classify a document.
The six category headings in the index are recognized explicitly by the
checker. A deliberate category rename must update both the index and script.
Task navigation uses prose or lists, not additional classification tables.

## 10. Use a structure suited to the document

Use one descriptive top-level heading and a short scope statement. Group the
remaining content by the reader's task. These are content requirements, not
mandatory section names; short documents need no empty template sections.

- Designs explain current behaviour, invariants and decisions, with links to
  implementation and verification where useful.
- Operational guides give prerequisites, steps, expected outcomes and relevant
  failure/recovery instructions. Link to the owning design or rule instead of
  duplicating protocol definitions and release gates.
- Active plans separate goals and boundaries, stages and completion criteria,
  and unresolved questions. An API or module's existence alone does not prove
  that a stage's acceptance criteria passed.
- Checklists and matrices state applicability, prerequisites, checks and how
  to record evidence. Say which checks, if any, gate a release. Hosted sync
  validation remains optional and does not gate a release.
- Frozen records retain their original body and open with a notice linking to
  the current authority. Correct their interpretation in that notice rather
  than rewriting historical findings.

Do not add repeated version/date/status headers to current documents. Use links
for cross-document references, code formatting for identifiers and commands,
tables for comparisons, and lists for parallel or sequential items. The existing
Prettier configuration owns Markdown formatting; avoid manual alignment rules.

**Checked:** root Markdown documents, the index and current `doc/**/*.md` documents
have exactly one top-level H1 title. Both ATX (`#`) and Setext titles count;
headings in code examples or quotations do not count as the document title.
Frozen bodies are exempt so formatting checks never require rewriting evidence.
The other content requirements above are reviewed by people.

## 11. Current local links must resolve

**Checked:** Markdown links and images in root `*.md` and current `doc/**/*.md`
documents resolve to existing repository files or directories. Links to Markdown
headings must resolve as well, including Chinese text, formatted heading text,
percent-encoded fragments and numbered duplicate-heading anchors. Inline and
reference-style links are parsed with the existing Prettier Markdown parser;
code examples and comments are ignored.

Historical records are checked only for links in their opening notices. Their
original bodies may refer to removed artifacts. Linked documents outside this
scope can supply heading targets but are not recursively audited. Repository-root
links begin with `/`; relative links must stay inside the repository. External
URLs are not fetched. Non-Markdown fragments such as source line numbers and raw
HTML links/custom anchor IDs are outside this checker's scope; use Markdown
headings and links for current documentation navigation.

Missing targets and anchors report the source file and line. A passing link
check proves reachability, not that the target supports the sentence citing it.

## Match rule strength to the risk

Choose enforcement by the consequence of failure, not by document category
alone. A checklist can contain both strict integrity checks and observational
timing checks. When changing a requirement, explain its scope, failure meaning
and recovery path in the owning document; no extra form or approval is needed
for routine corrections within the agreed scope.

| Requirement                                                                                     | Appropriate treatment                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Identity/account isolation, data integrity, destructive cleanup, immutable published assets     | Reject unsafe input or actions at the affected boundary. Preserve verified state; do not bypass validation, guess identities or delete evidence to proceed.                                                        |
| Network interruption, recoverable conflicts, expired access tokens or uncertain write responses | Follow the implemented retry, refresh or authoritative confirmation path. Bound immediate retries and use recovery backoff; never equate a missing response with proof that nothing committed.                     |
| Scheduling delay, performance, visual behavior or environment-dependent acceptance              | State mode, workload and environment. Use measured expectations and a defined observation window; investigate overruns rather than inventing a universal deadline or repeatedly extending the window until a pass. |
| Intermediate work and low-impact documentation maintenance                                      | Keep records proportional, group one logical change and reuse unaffected validation. Completion/release records and truthful evidence remain required; a new chat does not require a new document.                 |

Observed data loss or isolation violations remain failures even when later
retries succeed; rejecting deliberately invalid fixture data is an expected pass. A timing
overrun alone does not prove data corruption; record it as a timing issue or
incomplete observation as appropriate. Missing hardware or service access means
not run, never passed. Optional acceptance gates a validation claim only where
specified; it does not silently become a release gate. This guidance changes
neither runtime limits nor existing automated guards.

## What the checks cannot do

They verify structure, never truth. A document can pass every check and still
describe behaviour removed a month ago. Rule 4 is what prevents that, and it
costs one `git grep` per behaviour change.
