# Handoff

Updated 2027-01-03 (lead Claude Opus 5.6). Written anew at each breakpoint; earlier ones are in Git
(`git log -- handoff.md CODEX_HANDOFF.md`). The plan is [ROADMAP.md](ROADMAP.md).

## Position

- **Current item:** [`paper-reading`](ROADMAP.md#paper-reading). [Its design](doc/design/PAPER_READING_DESIGN.md) was changed by the first trial and is confirmed by Codex Sol (high):
  the course, a run (K1 to K10) and [an open value](doc/design/PAPER_READING_DESIGN.md#an-open-value) (O1 to O8). Built: the rules for a reader (R1 to R5), the picture of a page,
  and the two small faults that the first trial showed.
- **The plan,** each part with its tests before the code:
  1. an open value through store, checks, service and window (critical; what the window shows is normal);
  2. the comparison, the pairs and the settling as pure functions (critical);
  3. the file of a run, the codes, the four tools and the act of entering (critical);
  4. the skill; then the trial with the tools ("The next trial" of the design).
- **Roles for part 1:** tests Codex Sol high, code Claude Opus 5.6, reviews of tests and work Codex Astra, which took no part since the first design.
- **Next step:** the types of an open value in `contract.ts`, then the critical tests from O1 to O8.
- **Records:** `paper-data\first-trial`, `checker-2` (the discussion; `thread.txt` is Sol's thread), `package-1`, `package-2`.
- **For the user** (told, not urgent): three places of the key of the first trial that the papers leave open (`first-trial\findings.md`).
- **The trial:** the user allowed `see_page` for the twenty papers on 2027-01-02 ([`trial`](doc/design/PAPER_DATA_DESIGN.md#decided-by-the-user)); so far it was tried with a made paper alone.
  The trial Zotero has the plugin of cb286b5; in a copy of it the first page of each paper of both datasets was drawn (no AI saw them).
- **Of `choose-data`** the second round is left, which comes with the first readings.
- **For the table of misses of agent-craft** (not entered yet): the hang at every quit was seen by no test, and the scripts of the trial always ended Zotero by force; the user's closing showed it (7d44639).
- **Open findings:** over the papers of a dataset ("What the AI may read"), types that are not chosen are still listed, with "Read anyway"
  (decisions 24 and 26 of the window): told to the user. What the twenty papers of the trial showed waits for `paper-reading` and `paper-data`:
  `paper-data\package-5\cross-check\result.md` and `readings\notes.md` of the records.
- **Open finding, seen once** (2027-01-02, full run again, `paperLinksZotero`, "pressed remove"): right after a paper had left a linked collection, the list of the dataset still had it.
  The list asks Zotero's collection for its items (`getChildItems`), which Zotero keeps in memory; the cause is not shown. What goes to an AI asks the paper itself (`only` in
  `zoteroPapers.ts`), so nothing more is released. Six runs of the file alone passed. If it comes again: find out whether the memory of Zotero stays wrong.
- **With the next reading:** the papers of the trial are read once more, and how large the data become is measured with them.

## State

- **Tree and delivery:** published is 0.29.0 (2026-12-30); what came after it stands under "Unreleased" in the [changelog](CHANGELOG.md).
  The data of papers are off in every published version.
- **Families** (2027-01-03 00:20): Claude usable (2027-01-02 23:39: session 14 %, week 56 %, Fable 49 %, reset 2027-01-05 17:00; paid usage off); Codex usable (7d 29 %, reset 2027-01-08 10:55).
- Tools, paths, the trial Zotero and the list of records of this computer: `README.md` of the records folder (`%LOCALAPPDATA%\agent-records\zotero-craft\`).
  How tests are run: [the development guide](doc/guides/DEVELOPMENT.md#commands-and-evidence-boundaries).
