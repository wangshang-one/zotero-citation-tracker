# Handoff

Updated 2027-01-02 (lead Claude Opus 5.6). Written anew at each breakpoint; earlier ones are in Git
(`git log -- handoff.md CODEX_HANDOFF.md`). The plan is [ROADMAP.md](ROADMAP.md).

## Position

- **Current item:** [`paper-reading`](ROADMAP.md#paper-reading), its first step: the rules for a reader, and the three bases. [Its design](doc/design/PAPER_READING_DESIGN.md) stands.
- **Before it:** the user tried "Choose papers" on 2027-01-02. What they found in the search field and in the table is corrected
  (decisions 17 and 18 of [the design of the window](doc/design/PAPER_DATA_VIEW_DESIGN.md)). Of `choose-data` the second round is left, which comes with the first readings.
- **Found on the way** (2027-01-02): with the data of papers on, Zotero hung for a minute at every quit and was then ended by force. Corrected
  (decision 20 of [the data](doc/design/PAPER_DATA_DESIGN.md)); real quits were measured with the script in `paper-data\reading-1\quit\` of the records.
- **Next step:** write the rules and the fields as agreed between Claude Opus 5.6 and Codex Sol high (`paper-data\reading-1\` of the records:
  `lead-first.md`, `sol-1.md`, `brief-2.md`, `sol-2.md`): first into the design, then the guide and the fields with their tests.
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
