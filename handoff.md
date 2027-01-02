# Handoff

Updated 2027-01-02 (lead Claude Opus 5.6). Written anew at each breakpoint; earlier ones are in Git
(`git log -- handoff.md CODEX_HANDOFF.md`). The plan is [ROADMAP.md](ROADMAP.md).

## Position

- **Current item:** [`paper-reading`](ROADMAP.md#paper-reading). [Its design](doc/design/PAPER_READING_DESIGN.md) stands. Built: the rules for a reader and
  the bases (R1 to R6), and the picture of a page (V1 to V7, critical; its stages are done, its findings closed:
  `paper-data\page-picture\findings.md` of the records).
- **The first trial is done** (2027-01-02, six papers): `paper-data\first-trial\result.md` and `findings.md` of the records. 79 of 113 values pass without the checker, none wrong, two not certain
  (the paper leaves the sample open); what both readers left out before, they have now. The checker with the differences alone found all four made omissions, twice; so it did with the list,
  at twice the tokens, and there it withdrew two right values both times.
- **Next step:** discuss with Codex what this changes in the design, then design the tools of the checker (risk classes, tests first). To settle:
  the list (step 2) goes; what both readers leave empty is shown to the checker; whether equal values from a figure pass (23 were held back, all right); pairs by numbers and names.
  For the interface the two first answers (`paper-data\checker\lead-first.md`, `sol-1.md` of the records; Sol's thread `paper-checker-sol`):
  they agree on a run with a code for each role, drafts apart from readings, one submission under D9 at the end; both hold critical what writes the store and what
  releases; Sol also what lets a value pass, which is open.
- **Open findings of the first trial,** to be corrected with the tools: `read_paper` refuses a whole call as "not-available" when one page is past the end and does not say how many pages there are
  (a reader guessed, and left out two papers); `submit_readings` returns the id of the entry, `list_papers` that of the result, and the guide does not say that additions need the second.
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
- **Families** (2027-01-02): Claude usable (20:04: session 0 %, week 54 %, Fable 45 %, reset 2027-01-05 17:00; paid usage off); Codex usable (21:45: 7d 27 %, reset 2027-01-08 10:55).
- Tools, paths, the trial Zotero and the list of records of this computer: `README.md` of the records folder (`%LOCALAPPDATA%\agent-records\zotero-craft\`).
  How tests are run: [the development guide](doc/guides/DEVELOPMENT.md#commands-and-evidence-boundaries).
