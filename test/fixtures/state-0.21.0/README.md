# States of 0.21.0

What 0.21.0 left on the disk of its users, for `test/legacyUpgrade.test.ts`: anybody can
update from it at any time and skip every version between, and the first start then has to
take over each decision and each known citation. The code that wrote these files goes, so
the files stay. Never change them or write them anew; `.gitattributes` and
`.prettierignore` keep their bytes.

Each folder is one `citation-tracker/local-state-v1` of a Zotero profile, complete: the
current generation and the one before it, `migration/` and `item-citation-v2-backups/`. Only
`no-folder`, `no-pointer`, `setting-left` and `setting-gone` lack what 0.21.0 had not written
yet. They have a file `zotero.json` beside it: what Zotero itself held then, the plugin's
preferences of the old state and the setting `citationTrackerMonitoring` in its database,
read from it.

## How they were made

On 2026-12-26, on Windows, by the published code (tag `v0.21.0`) in an isolated Zotero 10.0
of its own test tools (`npm run test:selected`). The plugin's own functions did every step:
the start and the end of the local state service, the settings of papers and collections,
the citation check, the marks and the synchronization with its merge worker. After the
last step 0.21.0 opened each state twice more; the second time changed no byte. Only
`two-histories` and `no-pointer` it cannot open: more failed starts there changed no byte.
`setting-left` and `setting-gone` have the files of the moment at which it was stopped.

Made up were only the surroundings: the items, the clock (December 2026), OpenAlex's
answers, the sign-in to Zotero, the rows of the synchronization's server, and the
preferences that `recovery`, `older`, `unbound`, `two-histories`, `large`, `left-history`,
`many`, `no-folder`, `no-pointer`, `setting-left` and `setting-gone` started from: they are
those of an earlier version, which 0.21.0 takes over at its first start. 0.21.0 never writes
them, nor the setting of 0.11.0, so all values in `zotero.json` were written by hand, in the
form that 0.21.0 reads.

A third thing is in Zotero and in no file: the preference `monitoringMigrationVersion`,
which 0.21.0 sets to 1 when it is through with the setting of 0.11.0, and after which it
never reads that setting again. It is 1 in every state but the four with a `zotero.json`,
where it has no value; the test sets it so, by the code of 0.21.0.

Papers, works, DOIs (`10.5555` is for examples), users, groups and computers
do not exist. The IDs of generations and of the synchronized document are random.

## Which kinds of state they hold

| Kind                                                                                                                            | Where                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Nothing tracked                                                                                                                 | `empty`                                                                          |
| Papers and collections on; off in the bundle; off only as missing in a list                                                     | `synced`; `local`                                                                |
| Library with an account, without one, group                                                                                     | `synced`, `local`                                                                |
| A history only here, only in the bundle, in both with works that only one of them has                                           | `synced`: F; J, K; H, L                                                          |
| A history without citations, without a count, without a list of unread ones                                                     | `local`: Z; `older`: A, B                                                        |
| A paper that was found without a history; a history of another work than the last one                                           | `local`: S, R                                                                    |
| More than 1,000 citations of one paper: two parts in the bundle                                                                 | `large`                                                                          |
| OpenAlex has the paper, or not; the three answers of earlier versions about the DOI                                             | all; `older`, `large`                                                            |
| Histories in the first format (version 1), as the generation before the current one                                             | `older`, `recovery`                                                              |
| A bundle without coverage records, and the mark of an unfinished recovery                                                       | `recovery`                                                                       |
| Not taken over: a history without an item; a library that is gone; two works for one paper, here and in the bundle or both here | `unbound`, `left-group`, `conflict`, `two-histories`; all but the last in `many` |
| Two groups that had one number, one after the other: records of both under it                                                   | `number-reused`                                                                  |
| Only a history names a library that is gone                                                                                     | `left-history`                                                                   |
| Preferences without a folder; a folder without `current.json`                                                                   | `no-folder`; `no-pointer`                                                        |
| The setting of 0.11.0 in Zotero: not taken over; taken over; not taken over, and gone with its library                          | `setting-left`; `setting-merged`; `setting-gone`                                 |

What the import does not read has no state of its own: the copies in `migration/` and
`item-citation-v2-backups/`, save that of the setting of 0.11.0, and the other preferences.
0.21.0 itself refuses to write what is beyond its limits.

## What is in them

`P` is the personal library (library 1), `G` a group library (library 2). A number such as
103 stands for the work W9000000103. A paper with one letter has it twice in its key: F is
`PAPERFF7`, and the digit after it only makes the key valid. What the first check of a paper
finds is its baseline and counts as read. All times are 08:00 UTC, save where another is
given.

### local: never signed in, neither to Zotero nor to a synchronization

The personal library has no account, so its papers have no path that others know.

| Day | Step                                                                                                                                                                                                                  |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | P: papers A (`PAPERAA2`), B (`PAPERBB3`), C (`PAPERCC4`), D, E, R, S, Z on; collections `SHELFAA2`, `SHELFBB3` on                                                                                                     |
| 2   | G: papers `GRPPAPA2` (the DOI of A) and `GRPPAPB3` on; collection `SHELFCC4` on                                                                                                                                       |
| 3   | First checks: A 101, 102; B 201; C 301; R 2801; Z and `GRPPAPB3` none; OpenAlex does not have D; it has S, and then refuses the list of its citations. E is never checked                                             |
| 5   | New: A 103, 104; B 202, 104; C 302. Read: 103 in A; 104, which is read in A as well                                                                                                                                   |
| 6   | C and `SHELFBB3` off. First check of `GRPPAPA2`: 101 to 104                                                                                                                                                           |
| 8   | New: B 103, unread there although it is read in A, and 202 is listed no longer; `GRPPAPA2` 105; `GRPPAPB3` 701. The DOI of R leads to another work (29 instead of 28): 0.21.0 refuses the check and keeps the history |
| 9   | New: A 105. 701 read and marked as unread again                                                                                                                                                                       |

OpenAlex is asked for D again after 30 days. Without a synchronization 0.21.0 keeps no
"off": C and `SHELFBB3` are only missing in the lists of what is on. The history of C stays.

### synced: synchronized before, with the v2 bundle

The files of the first of two computers. Zotero is signed in on both.

| Day       | Step                                                                                                                                                                                                                                                                                                      |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 10        | First computer: A, B, C, D, L, M, Z, `GRPPAPA2`, `GRPPAPB3` and the collections `SHELFAA2`, `SHELFBB3`, `SHELFCC4`, `SHELFDD5` on. First checks: A 101, 102; B 201; C 301; L 1201, 1202; Z and `GRPPAPB3` none; OpenAlex has neither D nor M                                                              |
| 11        | New: A 103, 104; B 202; C 302; `GRPPAPB3` 701, 702; L 1203. First check of `GRPPAPA2`: 101 to 104. First synchronization                                                                                                                                                                                  |
| 12        | Second computer: synchronizes; `SHELFBB3` off; B off; 702 read and unread again; three papers that only it has: H (first check 801, 802; new 803, 804, 805; 803 read), J (901, then off), `GRPPAPK4` in another group (1001, 1002). New: L 1204; 1203 read. It asks OpenAlex for M again, without success |
| 12, 09:00 | First computer, without knowing of that: B off and on again; 702 read; 103 read in A; C off; `SHELFDD5` off                                                                                                                                                                                               |
| 13        | The second computer synchronizes. L and M are erased in the Zotero of the first computer                                                                                                                                                                                                                  |
| 14, 15    | First computer, not signed in to Zotero: `PAPERFF7` on; first check 601; new 602, 603; 602 read                                                                                                                                                                                                           |
| 16        | Signed in again, it synchronizes. **The conflict:** both computers changed B with the change number 3; the merge took "off", and 702 is unread. It lacks the three papers of the second computer, L and M                                                                                                 |
| 17, 18    | New: A 105; `GRPPAPA2` 105; B 103, unread although it is read in A. Last synchronization                                                                                                                                                                                                                  |
| 19        | Not signed in to Zotero: E on; C on again, new 303, 302 read. `SHELFDD5` on again, `SHELFEE6` on. H comes into this Zotero, and its first check finds 802, 804, 806. None of it reached the bundle                                                                                                        |

`PAPERFF7` and E are the papers without a library account at their time.

### recovery: the recovery of the old synchronization is not finished

The state of `synced` after day 18, as a version before the histories by paper had it in
Zotero's preferences: one history for each OpenAlex work, so none for `GRPPAPA2`; none for
L, because 0.21.0 does not start with a history that differs from the bundle; and a bundle
without coverage records. That input is a rewriting of 0.21.0's own state into the first
format. On day 20 it took it over at its start, completed the histories from the bundle and
set the mark that a manual synchronization has to follow. None did.

### empty: installed on day 21 and never used

### older: the preferences of an earlier version, never synchronized

Input: A on since 1 November, with the history 101, 102 and 103 (unread), checked on 1 and
4 November; B with 201, checked once on 2 November, without a list of unread ones; no
counts; and from 3 November the answers "no DOI" (`PAPERNN2`), "not a kind of item that
OpenAlex has" (`PAPERPP2`) and "not a valid DOI" (`PAPERVV2`). 0.21.0 took it over on day
22 and wrote the histories in its own format after it.

### unbound: a history without its paper

Input: the history of A (101; 102 unread) and one of the work 40 (4001; 4002 unread) that
names no item, as the first versions wrote it. 0.21.0 took both over on day 23 and keeps the
second one under `unboundLegacySeeds`.

### two-histories: two histories of one paper, with which 0.21.0 does not start

Input: the histories of two works, 1 (101; 102 unread) and 41 (4101), that both name A, as
after a corrected DOI. On day 23 0.21.0 stored them in the first format, then refused to
bring them into its own one, and refuses that at every start.

### left-group: the group of a history is gone

Day 24: A (101, 102), and in a third group (library 4) paper `GRPPAPT2` (2001) and
collection `SHELFTT2` on, both papers checked. Day 25: new 2002 in the group; then the group
is erased from Zotero, while the plugin runs. 0.21.0 keeps its papers and their history.

### left-history: of a group that is gone, only a history is left

Input: the histories of A (101; 102 unread) and of `GRPPAPU3` in a fourth group (library 5:
2101; 2102 unread), and nothing monitored, as from a version before the answers of OpenAlex
were kept. 0.21.0 took it over on day 31; then the group is erased from Zotero.

### no-folder: the first start was refused before it made the folder

Preferences: A on since 1 November; its history 101, 102 and 103 (unread), checked on 1 and
4 November. The disk was full, by a made-up number of free bytes: 0.21.0 asks for that
before it writes anything. The same is there for a user who updates from a version without
the folder and never had 0.21.0.

### no-pointer: the first start was killed after its copy of the preferences

The same preferences. 0.21.0 was stopped at the moment at which it had written
`migration/<hash>/source.json` and read it back, before the first generation. No later start
of 0.21.0 goes on from there.

### setting-left: killed before the setting of 0.11.0 was taken over

The same preferences, and the setting in two libraries, all of 2 November. P: A off, B on,
`SHELFAA2` on. G: `GRPPAPB3` on. 0.21.0 made its first generation from the preferences, and
was stopped when it had written `migration/legacy-synced-monitoring/<hash>/source.json` and
read it back. What only the setting says is not in the generation.

### setting-merged: the next start of 0.21.0 after that

It took the setting over, the later change winning, and cleared it in both libraries. It
kept the history of A, which is off.

### setting-gone: the setting of a group that is gone

The same preferences, and the setting only in a fifth group (library 7), of 2 November:
`GRPPAPM5` on, `GRPPAPN6` off, `SHELFGG7` on. 0.21.0 was stopped where it was for
`setting-left`; then the group was erased from Zotero, and the setting with it. Only
`migration/legacy-synced-monitoring/<hash>/source.json` still has these decisions, and
`zotero.json` holds nothing.

### large: 1,003 citations of one paper, only in the bundle

The second computer, which began with the three answers of `older`: X (`PAPERXX2`) on, first
check on day 26 with the 1,001 works 24001 to 25001; day 27 new 25002 (read) and 25003; then
its first synchronization. 0.21.0 puts at most 1,000 works into one part of a bundle, so
these are the shortest two parts. The files are those of the first computer, which has none
of the papers and synchronized for the first time on day 28.

### conflict: one paper, two works

Day 29: the second computer checked Q (`PAPERQQ2`, the work 17, 1701) and synchronized; the
first one took that over. Day 30: Q comes into the Zotero of the first one with a corrected
DOI, and is checked while nobody is signed in: the work 18, 1801.

### many: all that is not taken over but the decisions of a backup, in one state

Seven papers Y2 to Y8 (`PAPERY22` to `PAPERY88`) in P, and a sixth group (library 6) with the
papers V, W, X4 (`GRPPAPV2`, `GRPPAPW3`, `GRPPAPX4`) and the collections `SHELFVV2`,
`SHELFWW3`.

| Day | Step                                                                                                                                                                                                                                                                                                                                                          |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 32  | Second computer: checks Y2 to Y8 (the works 42 to 48, one citation each) and V (31: 3101); Y2 to Y5 and V stay on, Y8 is off again before it synchronizes. First computer: starts from preferences with the history of A (101; 102 unread) and four that name no item (the works 60 to 63); V, W and both collections on; first checks of V and X4 (33: 3301) |
| 33  | First computer: V 3102 is new. The group is erased from Zotero, then it synchronizes for the first time                                                                                                                                                                                                                                                       |
| 34  | First computer, not signed in: Y2 to Y8 come into its Zotero with corrected DOIs, and are checked: the works 52 to 58. Y6 on                                                                                                                                                                                                                                  |
| 35  | OpenAlex does not have the DOI of Y5 any more. Y8 is erased from Zotero                                                                                                                                                                                                                                                                                       |

### number-reused: the number of a group that is gone went to another one

At each start Zotero counts on from the highest number that a library has, so when the group
that was added last is gone, the next group can get its number. Here both got the number 8
by hand, without such a start between them.

| Day | Step                                                                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 36  | P: A on; first check 101, 102. A seventh group (its id on zotero.org is 980000007) has the number 8: paper `GRPPAPD2` (the work 71) and collection `SHELFHH2` on, first check 7101; `GRPPAPE3` (the work 72) only checked: 7201 |
| 37  | `GRPPAPD2` 7102 is new. The group is erased from Zotero                                                                                                                                                                         |
| 38  | An eighth group (980000008) gets the number 8: paper `GRPPAPF4` (the work 73) and collection `SHELFJJ3` on; first check 7301                                                                                                    |
| 39  | `GRPPAPF4` 7302 is new                                                                                                                                                                                                          |

0.21.0 keeps what it has of both groups under the same number, and no file says that the
first one was another. Only Zotero knows which items the group with that number has now.

### Damaged files

The test cuts a file of `synced`, or changes a byte in it, so there is no folder for them.
