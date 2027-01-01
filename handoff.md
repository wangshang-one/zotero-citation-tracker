# Handoff

Updated 2027-01-02 (lead Claude Opus 5.6). Written anew at each breakpoint; earlier ones are in Git
(`git log -- handoff.md CODEX_HANDOFF.md`). The plan is [ROADMAP.md](ROADMAP.md).

## Position

- **Current item:** [`choose-data`](ROADMAP.md#choose-data), part 2: papers deleted or merged in Zotero. Critical.
- **Done:** part 1, what is read and what is on record, in the commit that holds this file.
- **Counts already:** [the design](doc/design/PAPER_DATA_DESIGN.md), decisions 29 and 30 with the interface, and decision 32 of
  [the window](doc/design/PAPER_DATA_VIEW_DESIGN.md), discussed and confirmed. Its classification of losses is in the dissection there.
- **Next step:** the brief for the critical tests of part 2 (Codex Sol high), then their review by Claude Fable, the code by Codex Astra, the
  fault check, confirmation and review of the work. Then part 3, the window, with pictures for the user.
- **Open findings:** "Read anyway" for a single paper that the filter leaves out (decision 24 of the window) is the models' addition to
  `choose-kinds`; it is shown to the user with the pictures of part 3. What the twenty papers of the trial showed waits for `paper-reading` and `paper-data`: `paper-data\package-5\cross-check\result.md` and
  `readings\notes.md` of the records.
- **To say to the user once more with the trial:** every PDF of a ticked paper is released now, also where single PDFs were chosen before; the papers
  of the trial are read once more; runs by schedule cost quota of the AI. How large the data become is measured with the papers of the trial.

## State

- **Tree and delivery:** published is 0.29.0 (2026-12-30); what came after it stands under "Unreleased" in the [changelog](CHANGELOG.md).
  The data of papers are off in every published version.
- **Families** (2027-01-02 01:20): Claude usable (session 3 %, week 40 %, Fable 34 %, reset 2027-01-05 17:00; paid usage off); Codex usable (7d 13 %, reset 2027-01-08 10:55).
- Tools, paths, the trial Zotero and the list of records of this computer: `README.md` of the records folder (`%LOCALAPPDATA%\agent-records\zotero-craft\`).
  How tests are run: [the development guide](doc/guides/DEVELOPMENT.md#commands-and-evidence-boundaries).
