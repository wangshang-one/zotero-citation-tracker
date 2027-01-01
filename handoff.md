# Handoff

Updated 2027-01-01 (lead Claude Opus 5.6). Written anew at each breakpoint; earlier ones are in Git
(`git log -- handoff.md CODEX_HANDOFF.md`). The plan is [ROADMAP.md](ROADMAP.md).

## Position

- **Current item:** [`choose-data`](ROADMAP.md#choose-data), part 1: which data are read and what is on record, without the window. Critical.
- **Counts already:** [the design](doc/design/PAPER_DATA_DESIGN.md), decisions 26 to 30 with its interface, and decision 32 of
  [the window](doc/design/PAPER_DATA_VIEW_DESIGN.md), discussed (independent) and confirmed by Codex Astra medium. Its classification of losses is in the dissection there.
- **Next step:** the critical tests of part 1 by Codex Sol high; the brief is ready (`paper-data\package-6\brief-c1-tests.md` of the records). Then their
  review by Claude Fable, the code by Codex Astra, the fault check, confirmation and review of the work. After that part 2, deleted and merged
  papers, and part 3, the window, with pictures for the user.
- **Open findings:** "Read anyway" for a single paper that the filter leaves out (decision 24 of the window) is the models' addition to
  `choose-kinds`; it is shown to the user with the pictures of part 3. What the twenty papers of the trial showed waits for `paper-reading` and `paper-data`: `paper-data\package-5\cross-check\result.md` and
  `readings\notes.md` of the records.

## State

- **Tree and delivery:** everything is pushed. Published is 0.29.0 (2026-12-30); what came after it stands under "Unreleased" in the [changelog](CHANGELOG.md).
  The data of papers are off in every published version.
- **Families** (2027-01-01 18:36): Claude usable (session 21 %, week 33 %, Fable 26 %, reset 2027-01-05 17:00; paid usage off); Codex usable (7d 5 %, reset 2027-01-08 10:55).
- Tools, paths, the trial Zotero and the list of records of this computer: `README.md` of the records folder (`%LOCALAPPDATA%\agent-records\zotero-craft\`).
  How tests are run: [the development guide](doc/guides/DEVELOPMENT.md#commands-and-evidence-boundaries).
