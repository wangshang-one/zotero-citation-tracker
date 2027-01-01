# Handoff

Updated 2027-01-02 (lead Claude Opus 5.6). Written anew at each breakpoint; earlier ones are in Git
(`git log -- handoff.md CODEX_HANDOFF.md`). The plan is [ROADMAP.md](ROADMAP.md).

## Position

- **Current item:** [`choose-data`](ROADMAP.md#choose-data), its last part: the window (c2). Normal: what an AI may read is decided by what is built already.
- **Done:** what is read and what is on record (`8bc20ac`); papers deleted or merged in Zotero (`7ef761e`); linked collections, in the commit that holds this file.
- **Counts already:** part c with decisions 23 to 32 and the interface of c2 in [the design of the window](doc/design/PAPER_DATA_VIEW_DESIGN.md), and
  decision 31 with its interface in [that of the data](doc/design/PAPER_DATA_DESIGN.md), discussed and confirmed.
- **Next step:** compare part c with what is built now and name what the window still lacks (`PaperSources.tree` and `watch` are there;
  the footer of the data view over the content and the number of new values at a checked result are not); read the skill `zotero-craft-ui`; then the brief for the tests (Codex Sol high), the
  code by Codex Astra, and pictures for the user.
- **Open findings:** "Read anyway" for a single paper that the filter leaves out (decision 24 of the window) is the models' addition to
  `choose-kinds`; it is shown to the user with the pictures of the window. The question on a merge with an item that was taken out waits for the user (on the
  [item](ROADMAP.md#choose-data); finding F1 of `paper-data\deleted-merged\findings.md`). What the twenty papers of the trial showed waits for `paper-reading` and `paper-data`: `paper-data\package-5\cross-check\result.md` and
  `readings\notes.md` of the records.
- **To say to the user once more with the trial:** every PDF of a ticked paper is released now, also where single PDFs were chosen before; the papers
  of the trial are read once more; runs by schedule cost quota of the AI. How large the data become is measured with the papers of the trial.

## State

- **Tree and delivery:** published is 0.29.0 (2026-12-30); what came after it stands under "Unreleased" in the [changelog](CHANGELOG.md).
  The data of papers are off in every published version.
- **Families** (2027-01-02 07:36): Claude usable (session 6 %, week 44 %, Fable 38 %, reset 2027-01-05 17:00; paid usage off); Codex usable (7d 17 %, reset 2027-01-08 10:55).
- Tools, paths, the trial Zotero and the list of records of this computer: `README.md` of the records folder (`%LOCALAPPDATA%\agent-records\zotero-craft\`).
  How tests are run: [the development guide](doc/guides/DEVELOPMENT.md#commands-and-evidence-boundaries).
