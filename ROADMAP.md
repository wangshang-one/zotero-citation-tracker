# Zotero Craft roadmap

The plan of work: the goals, then what remains to be done, in the order in which it is done.
[The handoff](handoff.md) holds the position in it. What became of an item that is no longer
listed is in the commit that removed it (`git log -- ROADMAP.md`).

## Goals

Only what is the user's stands here: the present direction and the limits common to all remaining
work. What they decided on one part stands in the design of that part, under `Decided by the user`,
and binds there; [the map of the documents](doc/README.md#find-documents-by-task) leads to it. Any
other choice in a design is ordinary design, also where the text names the user.

- **`goal`** (2026-12-01, confirmed 2026-12-19). About 5,000 papers are monitored on 2 to 3
  computers within the Supabase Free plan. Citation lists are synchronized, so no computer
  asks OpenAlex again for all of them. A change reaches the others within seconds. There is
  no separate backup beyond Supabase and the computers' own copies. Changing computers needs
  only installing and signing in. [Reasons and boundaries](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#goals-and-boundaries).
- **`one-plugin`** (2026-12-25). One plugin with three parts: the citations, the data of
  papers with their datasets and charts, and an MCP service for AI clients, in place of a
  separate Data Grapher and of zotero-mcp-server, which is paused. The two new parts are off
  by default. An error in one part leaves the others working.
- **`public`** (2026-12-23, last changed 2026-12-24). The plugin is public, so that it updates
  itself across devices. It is for the user's own use, and nobody else is to take part. Whoever
  wants to synchronize sets up a Supabase project of their own.
- **No claim before it is shown.** A test on generated data, a passing suite or a build is no acceptance on the real
  library, and none of them opens a release. Synchronization is not called validated before `storage-sync` ends. What is
  published reaches the user's computers without a further step, because Zotero updates the plugin by itself.

## Work, in order

| #   | Item                                            | What the user gets                                                    | State                  |
| --- | ----------------------------------------------- | --------------------------------------------------------------------- | ---------------------- |
| 1   | [`choose-data`](#choose-data)                   | Choosing papers, kinds of papers and data; nothing is extracted twice | **Current**            |
| 2   | [`paper-reading`](#paper-reading)               | Several models read and check each other                              | Designed               |
| 3   | [`paper-data`](#paper-data)                     | Datasets and charts in the daily Zotero                               | In trial, off          |
| 4   | [`ai-access`](#ai-access)                       | Claude and Codex fill a dataset; citations readable for them          | Built, off             |
| 5   | [`storage-sync`](#storage-sync)                 | Synchronization that may be called validated                          | In use; scenarios open |
| 6   | [`map-acceptance`](#map-acceptance)             | The Map as the user wants it                                          | Waits for the user     |
| 7   | [`desktop-acceptance`](#desktop-acceptance)     | The window judged where tests cannot                                  | Waits for the user     |
| 8   | [`map-details`](#map-details)                   | What the Map still lacks                                              | After 6                |
| 9   | [`maintenance`](#maintenance)                   | Current dependencies, two small faults                                | Open                   |
| 10  | [`center-decomposition`](#center-decomposition) | Code of the window that is easier to change                           | Deferred               |

The data of papers come first (the user, 2026-12-29). The rest of the order is the lead's:
what the goal needs before what supports it, what waits keeps its place.

### `choose-data`

- **Purpose.** The user says what an AI reads, in one window: which papers, which kinds of
  papers, which data. What has been extracted is on record for the paper and is not
  extracted again. Papers deleted or merged in Zotero are followed.
- **Decided by the user:** `choose-papers` ([the window](doc/design/PAPER_DATA_VIEW_DESIGN.md#decided-by-the-user)); `choose-kinds`,
  `choose-fields`, `bound-to-item`, `item-with-its-files`, `version-label`, `linked-collections`, `once-then-add`, `deleted`, `merged`, `duplicate`, `bases` ([the data](doc/design/PAPER_DATA_DESIGN.md#decided-by-the-user)).
- **Left.** The window, in one piece with the main window, in which papers, collections, kinds
  and data are chosen; what it stands on is built, linked collections too. With it the
  table says how many new values a checked result got, the window hears of a changed kind or
  DOI, and the footer of the data view lies over the content.
  Waits for the user, before the trial of it: two items of one paper, one taken out of the dataset and one in it, are
  merged; built is that the paper stays in with all its PDFs (decision 30).
  Design: [decisions 26 to 31](doc/design/PAPER_DATA_DESIGN.md), [the window](doc/design/PAPER_DATA_VIEW_DESIGN.md#part-c-choosing-papers-and-which-kinds-an-ai-reads).
- **Limit.** No more papers are read before it is built.
- **Ends when** the user has chosen papers, kinds and data in the window of the trial Zotero, and a second round extracts only what was missing.
- **Function:** core.

### `paper-reading`

- **Purpose.** Values are right without the user checking them one by one.
- **Decided by the user:** `who-checks`, `not-said`, `rules-for-ais` ([the design](doc/design/PAPER_READING_DESIGN.md#decided-by-the-user)).
- **Remaining.** The rules by role, the picture of a page, the tools of the checker, one
  skill, and the comparison of two ways on papers of the trial.
  [Design](doc/design/PAPER_READING_DESIGN.md).
- **Order.** After `choose-data`, on which its tools build.
- **Ends when** two models and a checker have read papers of the trial, and the user is asked only what they could not settle.
- **Function:** core.

### `paper-data`

- **Purpose.** Values that papers report are kept, checked and drawn: datasets such as the
  power of waveguide lasers over the years, and their charts.
- **Decided by the user:** `results`, `datasets`, `lasers-first`, `unchecked-counts`, `trial` ([the data](doc/design/PAPER_DATA_DESIGN.md#decided-by-the-user));
  `data-view` ([the window](doc/design/PAPER_DATA_VIEW_DESIGN.md#decided-by-the-user)).
- **Limit.** The part stays off in every published version until it is ready for the daily Zotero.
  [Design](doc/design/PAPER_DATA_DESIGN.md).
- **Remaining.**
  - The trial: what the twenty papers showed becomes corrections, and the limits of "doubtful".
  - What only an installed run shows: the save dialog and the clipboard of Windows, a folder
    without the right to write, numbers at the axis that nearly touch, the cost of the second MD5.
  - More fields, for waveguides, single-crystal fibres and amplifiers; then what is taken
    from papers that are not about lasers.
  - Before the daily Zotero: a paper keeps its datasets when the user signs in to Zotero,
    which changes the path of the personal library; a store that is missing although it was there is noticed.
  - The card alone is drawn at a key press when datasets become larger (40 ms with 300 results).
- **Ends when** the user keeps and updates a dataset and its chart with it.
- **Function:** core.

### `ai-access`

- **Purpose.** Claude or Codex reads what `paper-data` needs and writes values marked as not
  checked, over a service of the plugin itself.
- **Decided by the user:** `who-gets-text` ([the data](doc/design/PAPER_DATA_DESIGN.md#decided-by-the-user)).
- **Limits.** Off by default, this computer only, and a key. Reading changes no citation,
  monitoring or synchronization state and asks no network. An AI never changes or marks a value as checked, deletes no
  dataset, and only proposes new fields. Managing the library is not part of it.
- **Remaining.** The acceptance of [the read interface for citations](doc/design/LOCAL_STATE_DESIGN.md#source-owned-mcp-read-interface)
  on the real library with filled caches, old migrations and live monitoring, with the user's permission; the settings group that opens the companion goes.
- **Order.** With `paper-data`.
- **Ends when** an AI client has filled a dataset for the user this way.
- **Function:** support.

### `storage-sync`

- **Purpose.** `goal`: the state in a local database, and one synchronized account.
  [The plan](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md) holds design, stages and criteria.
- **Remaining.**
  - Each scenario of the [cross-device checklist](doc/validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md)
    and the [lifecycle matrix](doc/validation/SYNC_STORAGE_LIFECYCLE_TEST_MATRIX.md) is marked as covered, not
    applicable or open. The plan's own tests do not name: expired or revoked sign-in, key
    rotation, isolation between accounts, long idle runs, the settings in both languages, two items of one work.
  - How long the server keeps overwritten decisions, after its measured growth.
  - Whether an account-wide lease against double requests to OpenAlex is needed: only if a material rate is measured.
  - Whether a new major Zotero still carries the plugin's folder in the data directory.
- **Ends when** the criteria of stage 2 in the plan are met and the user works with it on two computers.
- **Function:** core.

### `map-acceptance`

- **Purpose.** The user judges on real data what is built and not accepted: the moving light
  with the glow and breathing of unread works, whether the comet stays the default, the
  choice In Library, and the free layout (Clusters).
- **Known.** With 200 works a few overlap in the free layout, and about one frame in six is
  late while the canvas is moved; the user knows. If it disturbs, the finished drawing could be shifted as one layer. Not tested: a real library, a screen reader, forced colours by eye.
- **Waits for** the user.
- **Ends when** each part is accepted, or a correction has its item.
- **Function:** core.

### `desktop-acceptance`

- **Purpose.** What tests cannot show is looked at in the user's Zotero. An open point is no
  known defect and holds up no release beyond the release checklist.
- **The points:** [what the user has still to look at](doc/validation/CITATION_CENTER_TEST_CHECKLIST.md#what-the-user-has-still-to-look-at), with the measurements that are missing.
- **Waits for** the user, who looks; the lead prepares an export and the points.
- **Ends when** each point is accepted, fails with an item of its own, or the user drops it.
- **Function:** support.

### `map-details`

- **Purpose.** What the Map still lacks.
- **Remaining.**
  - The direction of a line and the evidence of a disputed relation by keyboard.
  - From the [multi-hop plan](doc/plans/CITATION_MAP_UI_PLAN.md#multi-hop-controls-and-layout): why an
    action is not offered, a command that brings the focus into a large overview, bodies
    that collide, the contour of a branch, limits for large graphs shown by measurement.
  - Every Map keeps its works a little off the year marks, as the Map of both directions does.
- **Order.** After `map-acceptance`, because it can change the same drawing.
- **Ends when** each point is built, or dropped by the user.
- **Function:** support.

### `maintenance`

- **Purpose.** The dependencies are current and small known faults are gone.
- **Remaining.**
  - Five update pull requests, one at a time with their checks: the group of small updates
    (#1, fails in `lint`), mocha 12, TypeScript 7, zotero-plugin-toolkit 7, @types/node 26. Advisories
    that concern development only are met by compatible updates, not by a forced step back.
  - The buttons of the Citations list do not show an import that the card of the same work
    began, and can open a second choice (`citationWorkActions.ts`).
  - When a DOI is removed, its old reference list stays in sight and the footer says only that there is no valid DOI.
  - Optional: helpers out of the large test files ([audit](doc/validation/TEST_SUITE_AUDIT.md)).
- **Ends when** each point is done or closed with its reason. The dependencies come back.
- **Function:** edge.

### `center-decomposition`

- **Purpose.** The code of the window can be changed in parts.
- **Remaining.** Steps 6 and 7 of [the plan](doc/plans/CENTER_DECOMPOSITION_PLAN.md): the detail pane, its
  loading and navigation in `resultsDialog.ts`, with `applyOpenRequest`; the window states the fading of read rows twice.
- **Deferred** until a change needs it.
- **Ends when** the plan's criteria are met.
- **Function:** edge.

### `with-the-user`

Points that wait for the user's word or hand. None holds up other work.

- Their word on the pictures of the surfaces on Mica, at any time.

## Not scheduled

Work that may come and needs a decision of the user, a device or an occasion first.

- **Two lists for one item, by work.** Today the user is told to duplicate an item whose DOI names another work. Keeping
  both lists under one item needs a migration of the store and of the server (run by the user in Supabase) and about
  1,000 to 1,600 lines; worth it if duplicating turns out to be a burden. The outline agreed by Claude Opus and Codex Astra: `doi-corrected\` of the records (`brief-2.md`, `astra-2.md`).
- **Alerts of papers that are no longer monitored or were deleted.** Today ending the monitoring keeps the history, and
  the shared read of citations goes over all stored papers.
- **The collapse of the left pane.** A redesign is not decided; it stays as it is.
- **macOS.** Nothing has been checked there. The user has a MacBook and wants the plugin on it later; a first look needs them.
