# Handoff

Updated 2027-01-02 (lead Claude Opus 5.6). Written anew at each breakpoint; earlier ones are in Git
(`git log -- handoff.md CODEX_HANDOFF.md`). The plan is [ROADMAP.md](ROADMAP.md).

## Position

- **Current item:** [`paper-reading`](ROADMAP.md#paper-reading). [Its design](doc/design/PAPER_READING_DESIGN.md) stands; the first step, the rules for a reader and the bases (R1 to R6), is built.
- **Before it:** the user tried "Choose papers" on 2027-01-02. What they found in the search field and in the table is corrected
  (decisions 17 and 18 of [the design of the window](doc/design/PAPER_DATA_VIEW_DESIGN.md)). Of `choose-data` the second round is left, which comes with the first readings.
- **Next step:** the picture of a page (a tool released like the text of the page, D24, so critical): design it with Codex, tests before the code.
  How long Zotero takes to quit is measured with the script in `paper-data\reading-1\quit\` of the records.
- **Not shown yet:** how a reader keeps to the new rules (which results, contradictions, M²). The next readings of the trial show it; its own store holds no reading.
- **For the table of misses of agent-craft** (not entered yet): the hang at every quit was seen by no test, and the scripts of the trial always ended Zotero by force; the user's closing showed it (7d44639).
- **Open findings:** over the papers of a dataset ("What the AI may read"), types that are not chosen are still listed, with "Read anyway"
  (decisions 24 and 26 of the window): told to the user. What the twenty papers of the trial showed waits for `paper-reading` and `paper-data`:
  `paper-data\package-5\cross-check\result.md` and `readings\notes.md` of the records.
- **With the next reading:** the papers of the trial are read once more, and how large the data become is measured with them.

## State

- **Tree and delivery:** published is 0.29.0 (2026-12-30); what came after it stands under "Unreleased" in the [changelog](CHANGELOG.md).
  The data of papers are off in every published version.
- **Families** (2027-01-02): Claude usable (09:40: session 13 %, week 45 %, Fable 40 %, reset 2027-01-05 17:00; paid usage off); Codex usable (13:40: 7d 23 %, reset 2027-01-08 10:55).
- Tools, paths, the trial Zotero and the list of records of this computer: `README.md` of the records folder (`%LOCALAPPDATA%\agent-records\zotero-craft\`).
  How tests are run: [the development guide](doc/guides/DEVELOPMENT.md#commands-and-evidence-boundaries).
