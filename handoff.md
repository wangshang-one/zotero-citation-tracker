# Handoff

Updated 2027-01-02 (lead Claude Opus 5.6). Written anew at each breakpoint; earlier ones are in Git
(`git log -- handoff.md CODEX_HANDOFF.md`). The plan is [ROADMAP.md](ROADMAP.md).

## Position

- **Current item:** [`choose-data`](ROADMAP.md#choose-data). Everything is built, the window "Choose papers" too, as the user shaped it on 2027-01-02;
  what is left is the user's own trial.
- **Counts already:** decisions 23 to 32 with the interface of c2 in [the design of the window](doc/design/PAPER_DATA_VIEW_DESIGN.md), and
  decision 31 with its interface in [that of the data](doc/design/PAPER_DATA_DESIGN.md).
- **Next step:** bring the trial Zotero to this state (the script and its paths are in the `README.md` of the records folder), then the user chooses
  papers, kinds and data in it. Then `paper-reading`.
- **Open findings:** over the papers of a dataset ("What the AI may read"), types that are not chosen are still listed, with "Read anyway"
  (decisions 24 and 26 of the window): told to the user. What the twenty papers of the trial showed waits for `paper-reading` and `paper-data`:
  `paper-data\package-5\cross-check\result.md` and `readings\notes.md` of the records.
- **To say to the user once more with the trial:** every PDF of a ticked paper is released now, also where single PDFs were chosen before; the papers
  of the trial are read once more; runs by schedule cost quota of the AI. How large the data become is measured with the papers of the trial.

## State

- **Tree and delivery:** published is 0.29.0 (2026-12-30); what came after it stands under "Unreleased" in the [changelog](CHANGELOG.md).
  The data of papers are off in every published version.
- **Families** (2027-01-02): Claude usable (09:40: session 13 %, week 45 %, Fable 40 %, reset 2027-01-05 17:00; paid usage off); Codex usable (13:40: 7d 23 %, reset 2027-01-08 10:55).
- Tools, paths, the trial Zotero and the list of records of this computer: `README.md` of the records folder (`%LOCALAPPDATA%\agent-records\zotero-craft\`).
  How tests are run: [the development guide](doc/guides/DEVELOPMENT.md#commands-and-evidence-boundaries).
