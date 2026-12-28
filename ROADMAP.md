# Zotero Craft roadmap

What remains to be done, in order, and the user's decisions that bind it. The
position is in [the handoff](CODEX_HANDOFF.md). An item that ends leaves both files;
the commit that removes it says what became of it (`git log -- ROADMAP.md`).

What the plugin does today is in the [designs](doc/README.md#designs-the-code-implements-today),
what a version changed in the [changelog](CHANGELOG.md), and what a release needs in
the [release checklist](doc/RELEASE_CHECKLIST.md).

## Decisions of the user

Only what is the user's stands here: goals, what the plugin does for them, spending,
accounts and permissions. It holds until the user changes it. A choice of another kind
is ordinary design, also where the document that owns it names the user, and may be
changed on evidence.

**Direction**

- **`goal`** (2026-12-01, confirmed 2026-12-19). About 5,000 papers are monitored on 2
  to 3 computers within the Supabase Free plan. Citation lists are synchronized, so no
  computer asks OpenAlex again for all of them. A change reaches the others within
  seconds. There is no separate backup beyond Supabase and the computers' own copies.
  Changing computers needs only installing and signing in. The reasons: Zotero stalls
  during sync, the local store has a limit of 32 MiB (reached at about 1,250 papers),
  and the data was lost with the profile on 2026-11-25.
  [Goals and boundaries](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#goals-and-boundaries).
- **`present-version`** (2026-12-20). The present version is not repaired for the stall
  of Zotero's start while the plugin is on. Only the new version goes on.
- **`public`** (2026-12-23, last changed on 2026-12-24). The user makes both Zotero plugins
  public, because updating them across devices is too cumbersome. This one becomes public
  under its own name, as a new repository that starts with the present files; the earlier
  commits, pull requests and releases are not needed in it. The plugin is for the
  user's own use, and nobody else is to take part. Whoever wants to synchronize registers
  at Supabase and sets up a project of their own. Done on 2026-12-24 with 0.21.0.

- **`one-plugin`** (2026-12-25). In the end there is one plugin with three parts: the
  citations as today, the data of papers with their datasets and charts, and an MCP
  service for AI clients. It takes the place of a separate Data Grapher and of
  zotero-mcp-server, which is paused. Development of the two new parts begins after the
  switch of `storage-sync`. Both are off by default, and the parts are independent, so
  that an error in one leaves the others working.
- **`name`** (2026-12-26, changed 2026-12-28). The plugin is called Zotero Craft from 0.26.0 on, also in the
  title bar of the window. On 2026-12-26 the user had wanted to wait until it is more than the citations; on
  2026-12-28 the user proposed to change it now. Zotero is a registered trademark; its
  [terms](https://www.zotero.org/support/terms/trademark), read again on 2026-12-28, neither name plugins nor clearly
  allow the word in their names, and README says that the plugin is independent. The same day the user had the
  GitHub repository and the local folder renamed too, to `zotero-craft`; the installation file is `zotero-craft.xpi`.
  GitHub leads the old addresses to the new ones: never make another repository under the old name.
  Later the same day the user had every other name changed too, for 0.26.0: the folders of the data, the ID, the
  prefix of the settings and the names on the Supabase server. They have two computers, change both by hand and need nothing for older
  versions ([design](doc/design/NEW_NAMES_DESIGN.md), [folders](doc/design/ONE_STATE_DESIGN.md#the-names-of-the-folders)).
  **After the release, step by step, each after a look at both computers:** the code that knows a former name goes, as the two
  designs say; the reader of the former log header last. ZOTERO MCP Server has to know the new names before it is used again.
- **`paper-data`** (2026-12-25, agreed for now). One record is one result, not one paper.
  The library has one list of fields, which can be extended at any time; datasets choose
  from it. New data are found by the rule of a dataset and count only when the user has
  confirmed them. An AI extracts values as drafts and need not draw. Datasets and their
  charts are kept and can be updated at any time, by hand or by AI. They are kept in a
  database like the citations, not in notes or files of Zotero (the user leans to it).
  Values that follow from others are computed. A paper has a record for the best result of
  each way of operation; the highest power and the shortest pulse are one record each. A
  new result enters a dataset by itself, and what does not fit is taken out by hand.
  Collections and single papers can be linked to a dataset. A paper that is in the library
  twice (the same DOI) is shown as a duplicate and gets no data of its own. A value links
  to its place in the PDF instead of keeping the text. The user can see and edit the data
  as a table inside the plugin.

**Storage and synchronization**

- **`supabase-place`** (2026-12-20, last changed on 2026-12-25). Zotero Craft has an
  organization of its own at Supabase with one project; Lingo Craft was moved to another
  one by the user. The connection details are stored locally and never read by a model,
  and the user types the password into the isolated test window.
- **`read-state`** (2026-12-20). A citing work marked read in one list is read in every
  list, also where it is found later. Versions of one work count as one, and a later
  version of a read work does not remind again. Buttons that mark many works as read
  were not asked for.
  [Design](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#read-state-belongs-to-the-citing-work).

**Zotero versions**

- **`stable-only`** (2026-12-22). Tests run on the stable Zotero release only, here and
  in CI, never on a beta.
- **`zotero-10-and-11`** (2026-12-22). Zotero 10 stays supported, and for now all tests
  run on it. When the new version is stable and the user has upgraded to Zotero 11, the
  plugin is adapted to it, so that both work: item `zotero-11`.

**The Map**

- **`map-lines`** (2026-12-22). The Map offers static arrows and a moving flow from the
  cited work to the work that cites it. In flow the user chooses between a soft glowing
  point and a comet with a fading tail; a line carries one. The point is a small round
  light without a rim, and stays beside the comet only if the user likes its last form.
  There are two palettes, aurora (the default) and ice. Unread works have a smaller glow
  and a breathing that can be seen. The models settle colour, glow, speed and the like.
  Changed on 2026-12-25: the one list of looks is split into the state (Dynamic, Static),
  the style (light point or comet when dynamic, arrows when static) and the colour
  (aurora, ice). Point and comet both stay.
- **`map-scope`** (2026-12-22, changed 2026-12-25). Both Maps can show only the works
  saved in the library. The choice stands in one dropdown together with All, Unread and
  Not in Library, no longer as a switch beside a filter.
- **`map-layouts`** (one layout: 2026-09-28; changed 2026-12-22 and 2026-12-25). The year rings stay one
  set, always centred on the paper of the Map, now its star, and depth gets no rings of its own. Beside them
  stands a second, free layout by citation relations, freely switchable. The two are
  chosen in a dropdown that stands first in the corner, each with a symbol; they are
  called Orbits (轨道) and Clusters (星团).
  [Multi-hop design](doc/plans/CITATION_MAP_PLAN.md#multi-hop-year-map-redesign).
- **`map-views`** (2026-12-22, changed 2026-12-26). Citations Map and References Map stay views of
  their own with the same logic and the same style. A third one shows both lists at once, Level 1
  only, with the references and the citing works told apart by colour, on the arrows and on the
  light; the models settle the details. Since 2026-09-23 the Map is a view of the one Citation
  Tracker window, without a window of its own and without Maps of collections.

**The interface**

- **`map-positions`** (2026-12-26). A work in the Map is its star, a planet or a moon, and can be moved
  freely between the three, but there is always one star. Three buttons with symbols set the
  position: a centre and two orbits with the own place in orange. The Map has at most three levels.
  The years on the rings can be shown or hidden.
- **`main-window`** (2026-12-26). The window is designed anew, in one design language, for the
  citations and later the data of papers. A rail at the left has the two parts; the data stand there
  greyed until they come. Table and chart are two displays of one dataset, as list and Map are of the
  citations. The ground is translucent. Nothing of Zotero's own is changed. The list at the left has
  All, every monitored paper, and Unread, in every view; it does not fold, shows the number of unread
  citations of a paper, and the history Recent goes. The open work has no block of its own; its
  details come in a card on demand. In the lists each state has a dot, told apart by colour; the card
  of a work has none. The plugin is to run on a MacBook later.
- **`palette`** (2026-11-10). The colours of the indicators stay as they are; the user
  accepted them in their environment, the green of unselected rows included. A
  selected or forced-colour collection mark may look the same for unread and current. Since
  2026-12-28 the mark is the collection's icon, in the user's choice of signs and colours. No colour work starts without new evidence or a
  request.

**Withdrawn or deferred**

- **`pdf-retrieval`** (withdrawn 2026-09-21). The expansion of PDF retrieval starts again
  only when the user raises it.
  [Present scope](doc/design/CITATION_DISCOVERY_AND_IMPORT_DESIGN.md).

## Limits for every item

- Citation baselines are product state, not a cache. They are never pruned. Compacting
  them needs an exact copy, a migration, mixed versions, hashes and the merge across
  devices to be settled first.
- Synchronization is optional and ships unconfigured. Its present form has not been
  validated on two real devices; older partial runs do not count. That holds up no
  release, but it must not be called validated or ready for production.
- Zotero updates the plugin by itself since 0.21.0, the first public release. What is
  published reaches the user's computers without a further step.
- The test of a digit's place in its status ring is retired: unread numbers have
  no ring since 2026-11-10. Its strict criteria were never met, and the user accepted
  the look. Its centring is not taken up again
  ([evidence](artifacts/status-centering/REPORT.md)).
- A test on generated data, a passing suite or a build is not an acceptance on the real
  library, and none of them opens a release.

## Work, in order

The stages of `storage-sync` go in this order: the local store, then the
synchronization against a local PostgreSQL, then the hosted measurements and the final
merge of v2 on the real account, before any real data moves.
The packages inside stage 2 and the places of all other items are the lead's.

### `storage-sync`

- **Purpose.** The goal above: the state in a local database by rows, and one
  synchronized account in place of whole snapshots per device.
  [The plan](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md) holds the design, the stages and
  their completion criteria.
- **State.** Stages 1 and 2 are built, measured on a hosted scratch project (2026-12-25,
  640,000 relationships, [numbers](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#capacity-at-5000-papers))
  and in use: the user's two computers are linked since 2026-12-25 with a package of 0.22.0
  built by hand. The old state was taken over without a question (291 papers), a read mark
  reaches the other computer at once, and the first full check pass ended without an error
  on 2026-12-26 (about 9 minutes). The store is on in every build for users, and 0.22.0 is
  published and accepted (2026-12-26, [changelog](CHANGELOG.md)); 0.23.0 followed the same day.
  0.24.0 and 0.25.0, with the new main window, are published and accepted since 2026-12-27 (the user on 0.25.0:
  "最新插件测试了，流畅太多了").
  The order from here is the user's (2026-12-27): the clean-up, then `window-details`; `doi-corrected`, `zotero-11` and the data of papers follow.
- **Stage 3, the clean-up, is done** (2026-12-28): the hosted v2 tables went on 2026-12-26 by the user, with the
  [script](https://github.com/wangshang-one/zotero-craft/blob/v0.25.0/doc/design/OLD_TABLES_REMOVAL_DESIGN.md) (the old decisions stay in one small table), then the old way from the code, by its
  [design](doc/design/ONE_STATE_DESIGN.md), and with it the taking over of data of 0.21.0 and older. The old local files stay on
  the disk. It reaches the user with the version of `window-details`. What remains is the next point and the open ones below.
- **Before it is called validated,** go through the scenarios of the
  [cross-device checklist](doc/validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md) and the
  [lifecycle matrix](doc/validation/SYNC_STORAGE_LIFECYCLE_TEST_MATRIX.md) and mark each
  as covered, not applicable or open. The plan's own tests do not name expired or revoked
  sign-in, key rotation, isolation between accounts, long idle runs, the settings in both
  languages, and two items of one work.
- **What the user will see at the switch.** Old read states make no read mark, because
  the old data does not say whether the user clicked. A work read before can alert once
  more in another list.
- **Also open here:** how long the server keeps the history of overwritten decisions
  (after its measured growth); whether each new major Zotero still carries the plugin's
  folder in the data directory; whether an account-wide lease against double OpenAlex
  requests is needed (only if 2b measures a material rate). Codex Sol was missing for
  the specifications of the server and the client (participation reduced).
- **Ends when** the criteria of stages 2 and 3 in the plan are met and the user works
  with it on two computers.
- **Function:** core.

### `window-details`

- **Purpose.** What the user met in 0.25.0 on 2026-12-27, in one version, with pictures for the user before it. All of it is the user's wish, except where the lead is named:
  - **The actions of a result** stand in a line of their own, the last one, under its state and at the left edge, in Citations and References alike.
  - **Open is taken apart:** Official Page and OpenAlex are buttons with a sign each, for OpenAlex its own mark.
  - **One window:** what is opened from Zotero's own window goes to the window of the plugin used last. A new one comes only when none is open, or through Open in New Window.
  - **The size of the window is a setting:** Auto (the size at the last closing), 80 %, 90 % or 100 %, which opens the window maximized (the user, 2026-12-28: the choices read Auto and 100%, the behaviour stays). It replaces the decision of 2026-09-22, no memory of the size.
  - **Paper Info** is larger and stands in the middle of the content.
  - **The part of the list follows the paper** that Zotero opens (the user, 2026-12-28): Unread with new citations, All without. For a paper that is not
    monitored no part is chosen and the list is empty but for its title and Unmonitored; no button more, nothing recorded. All and Unread can still be pressed (the lead).
  - **The details of a result** have a line for each kind: authors; date and journal; DOI (the user, 2026-12-28: sorted and with line breaks).
  - **Menus** (the user, 2026-12-28): no heading Years on the rings; the headings bold and the choices not, without another colour or an indent; a dot marks the choice, not a tick.
  - **Signs** (the user, 2026-12-28): the column is called Monitor and has an eye at its head; each of its seven states has a sign, a green bell with the number for unread
    citations; no tick. In the tree of the collections the state stands on the icon itself: a folder with an eye for a collection monitored as a
    whole, a document with an eye where only papers inside are, blue as Zotero's own; a bell for new citations, turning arrows during a check, an
    exclamation mark after a failed one, as in the column. Zotero's own icons come back when the plugin is off.
  - **The marks of the collections come back** when Zotero's main window is closed and opened again while a window of the plugin stays open. Until then it helps to close all windows of Zotero.
  - Faults that the tests of the clean-up found on the store (the lead, 2026-12-27; each test says which expectation returns with the repair,
    `old-way-out\step2\register.md`, last section): a paper that comes to be monitored while Zotero cannot be asked gets no first check, no
    repetition and no bar with Retry until the next change; under Unread a card just marked read leaves when the index of the library is rebuilt,
    against the user's decision of 2026-09-24; a waiting request to open a paper can replace one that the user chose meanwhile; cards of works
    without facts all say "Untitled work".
  - From the acceptance of 0.25.0 (the lead): the count in the card of a work has no separator, a work without DOI is called "Unresolved" in the Map and "No DOI" in the list, and a login that is written twice at once shows an error.
- **State.** The current item. All of it is built. The user saw the pictures, finished the changes on 2026-12-28 and asked for the version
  ("推送并发布新版本把"). Published as 0.26.0 on 2026-12-29. What remains: the installation on both computers by the user, and a look at both.
- **Records:** `%LOCALAPPDATA%\agent-records\zotero-craft\window-details\design.md`, `lost-marks\diagnosis.md`.
- **Order.** After the clean-up of `storage-sync` (the user, 2026-12-27).
- **Ends when** it is published and the user has accepted it.
- **Function:** support.

### `doi-corrected`

- **Purpose.** A paper whose DOI is changed in Zotero to that of another work can be checked again.
  Today the Center does not list it, and each check refuses the other work, so that no
  citations are mixed; its old list stays in the store. Found on 2026-12-26 by the review of the tests of
  `storage-sync` (`import-leave-out\astra-review-tests-20.md`); it arises without a sign-in too.
- **Also here** (found by Codex Sol, 2026-12-27, by reading): the DOI is corrected and looked up on one computer, and
  the history of the old work arrives from another before the first check. Then the present lookup and the old work stand
  beside each other without a conflict, and the checks go on with the old work.
- **Limits.** The old list and its marks are not dropped without a word.
- **Order.** After `storage-sync`, because the store's form for two lists of one paper comes from there.
- **Ends when** such a paper gets the list of its new work, or the user is told what to do.
- **Function:** support.

### `map-acceptance`

- **Purpose.** The user has judged the new parts of the Map in Zotero, on real data. They
  are built, not accepted: the moving light with the glow of unread works, the choice In
  Library, and the free layout (Clusters). The look of the three controls (`map-scope`,
  `map-lines`, `map-layouts`) is accepted by the user on pictures, 2026-12-25.
- **To be judged.** The look and the speed of the light. Whether the comet stays the
  default, the lead's choice until then.
  The breathing of unread works. The free layout beside the year rings.
- **Known.** With 200 works a few overlap in the free layout. With 200 works about one frame in six
  is late while the canvas is moved, since the light goes on (before one in sixteen; the user knows).
  If that disturbs, the finished drawing could be shifted as one layer.
- **Not covered by a test:** a real library, a screen reader, forced colours by eye.
- **Records:** `%LOCALAPPDATA%\agent-records\zotero-craft\map-flow\`
  (`design4-flow.md` to `design9-layout-menu.md`, `user-decisions.md`; pictures `controls-*.png`).
- **Waits for** the user.
- **Ends when** the user has accepted each part, or a correction has its item.
- **Function:** core.

### `desktop-acceptance`

- **Purpose.** What tests cannot show is looked at in the user's Zotero. The changes are
  built and pass their tests. An open check is not a known defect and holds up no
  release beyond the release checklist.
- **Waits for** the user, who looks; the lead prepares an export and the points.
- **New in 0.24.0 (2026-12-27),** published and accepted by tests: a click on the notice of new citations opens them;
  the marks of the collections and the window stay still when an item or a mark changes; the buttons of the card
  in the Map; the Map with one star, planets and moons, the menu Years, and references and citing works in one Map. The
  pictures of the Map are accepted by the user (2026-12-26).
- **Open since 0.20.1 and the work after it:**
  - the native dropdowns for View, Filter, Year and Level: the user's look at all four, a
    screen reader, choosing the same entry again by keyboard, and fast switching while a
    read is delayed ([audit](doc/validation/NATIVE_UI_REUSE_AUDIT.md));
  - the status symbols and their size
    ([plan](doc/plans/STATUS_SYMBOL_DESIGN_PLAN.md)); the present size is a starting
    point, not a proven best;
  - text size and scaling
    ([checklist](doc/validation/CITATION_CENTER_TEST_CHECKLIST.md#native-typography-and-scaling)),
    and the status marks and collection icons in forced colours and in each combination of
    scaling and theme (same checklist; untested, not defects);
  - the thin scrollbars in Zotero's colours; the inset of the selected row in the left
    list; the balance of the arrows and the camera symbol in the corner of the Map;
  - the light and the dark theme for the shared buttons, their focus and their hover;
  - the merged window and the Map in it: drag, zoom, Fit View, growing the graph, the
    card of a work, the region's size on a real graph;
  - the [Map theme](doc/plans/MAP_THEME_PLAN.md) and the
    [Map checklist](doc/validation/CITATION_MAP_TEST_CHECKLIST.md): sparse and dense Maps
    at Level 2 and 3, crossing lines of a selected work, core marks, pause, continue,
    refresh and kept views;
  - the fold of a read paper in the left Unread list, reversing read and unread on a
    card, and View New Citations in a fresh and in a reused window;
  - the divider (shrinking, reset, keyboard, an interrupted drag), folding and reopening,
    maximize and restore, the Map in fullscreen, native menus, focus, large trees of
    import destinations, several monitors
    ([checklist](doc/validation/CITATION_CENTER_TEST_CHECKLIST.md#layout-accessibility-and-themes),
    [outstanding scenarios](doc/validation/CITATION_CENTER_TEST_CHECKLIST.md#outstanding-desktop-scenarios));
  - switching the plugin off while it still starts, as Zotero itself schedules it: only an
    isolated test of the hooks covers it;
  - recovery of the automatic check after a restart, offline, after a rate limit and after
    a corrected key (README, Known limitations).
- **Measurements that are missing:** cold and warm opening, scrolling and changing papers,
  and a long run of change notices, on a large library that may be thrown away. They come
  before any redesign for speed. That the user found it smoother is an impression, not a
  measurement. Painting, memory and long use of dense Maps are not measured either: the
  drawing budgets, motion limits and data limits are safeguards, not proven capacity.
  Completeness and scale of the Map are claimed only after the coverage of the source, the
  shared request budget, cancelling and the drawing have been checked.
- **To see a local update of the same version,** restart Zotero completely first.
- **Ends when** each point is accepted, fails with an item of its own, or the user drops
  it.
- **Function:** support.

### `zotero-11`

- **Purpose.** The plugin works on Zotero 10 and 11 (`zotero-10-and-11`). Zotero 11.0
  became the stable release on 2026-12-22. The manifest allows up to `10.0.*`, so Zotero
  11 refuses the plugin, and CI runs 10.0.11, the newest stable release it allows.
- **Remaining.** The suite runs on both versions in CI. Check the code that assumes one
  main window with one library view
  ([Zotero 11 for developers](https://www.zotero.org/support/dev/zotero_11_for_developers)).
  Settle the damage check of the local store: on 11.0-beta.15 (SQLite 3.53.2)
  `PRAGMA integrity_check` no longer reports a wrong count of free pages, which it reports
  on 10.0.11 (SQLite 3.49.2), and six tests failed for this and no other reason. Check
  that the data directory still carries the plugin's folder. Zotero 11 reads and writes
  saved logins only asynchronously and `findLogins` throws, so the OpenAlex key
  (`openAlexCredentialStore.ts`) and the saved sign-in (`supabaseCredentialStore.ts`) need
  another way that works on both versions. An attribute such as `hidden` counts by being
  there, `hidden="false"` included; the same holds for `disabled` and `checked`. The icon of a menu
  entry is an `<html:img>` (`--menuitem-icon`), `CheckboxStateChange` is gone, the built-in objects are
  frozen, and `loadSubScript` has another form. Zotero 11 stands on Firefox 153, Zotero 10 on 140. Then raise `strict_max_version` to `11.*`, not higher.
- **Order.** After the switch of `storage-sync`; the user stays on Zotero 10 until then
  (2026-12-25).
- **Ends when** both versions pass in CI and the user works with Zotero 11.
- **Function:** support.

### `map-details`

- **Purpose.** What the Map still lacks.
- **Remaining.**
  - The direction of a single line and the evidence of a disputed relation can be reached
    with the keyboard (from the discussion of 2026-12-22, for later).
  - From the [multi-hop plan](doc/plans/CITATION_MAP_UI_PLAN.md#multi-hop-controls-and-layout):
    why an action is not offered, a command that brings the focus into a large overview,
    bodies that collide, and the contour of a branch. Safe limits for large graphs need
    native evidence; no present guard counts as measured capacity.
  - Every Map keeps its works a little off the year marks, as the Map of both directions does already, so that
    a year is not written under a work (seen in the details of the main window, 2026-12-27; works of late December
    and early January move a little).
- **Order.** After `map-acceptance`, because it can change the same drawing.
- **Ends when** each point is built, or dropped by the user.
- **Function:** support.

### `paper-data`

- **Purpose.** The values that a paper reports (type of laser, power, energy and the like)
  are kept, checked and drawn: datasets such as the power of waveguide lasers over the
  years, and charts of them. A point is a paper of the Map in another place, so its card,
  its citation lines and the choice of works are those of the Map (`one-plugin`,
  `paper-data` above).
- **State.** Designed, and confirmed by two participants (Claude Opus and Fable; Codex
  missing). Nothing is built. The values stand in the plugin's database beside the
  citations, as entries that are only added and never changed, with a synchronization lane
  of their own. The evidence of a value is a place in the PDF; no text of a paper is
  stored. A dataset is a rule with linked collections and papers added by hand. The chart
  has a small renderer of its own, which shares parts with the Map. The first list of
  fields comes from zotero-mcp-server (`docs/notebook-dictionary.md` there) and is extended
  for waveguides, single-crystal fibres and amplifiers. The table inside the plugin
  (section 8a of the design) was added last and is confirmed too.
- **Records:** `%LOCALAPPDATA%\agent-records\data-grapher\` (`design.md`,
  `architecture-notes.md`). The design goes into this repository with the first commit
  that builds on it.
- **Waits for** the switch of `storage-sync` before any code. The design can go on before.
- **Ends when** the user keeps and updates a dataset and its chart with it.
- **Function:** core.

### `ai-access`

- **Purpose.** Claude or Codex reads the citations and the papers that `paper-data` needs,
  and writes values as drafts, over an MCP service of the plugin itself. It replaces the
  item `mcp-read`, in which zotero-mcp-server was to read the records
  ([design of the read interface](doc/design/LOCAL_STATE_DESIGN.md#source-owned-mcp-read-interface),
  built and part of 0.21.0, never accepted).
- **Limits.** Off by default, this computer only, and a key. Reading changes no citation,
  monitoring or synchronization state and asks no network. An AI never changes a value the
  user has checked, never marks one as checked, and deletes no dataset; new fields it only
  proposes. Managing the library (tags, collections, metadata) is not part of it.
- **To show first.** That an MCP service over HTTP runs inside a Zotero plugin and that
  both clients connect to it.
- **A guide for the AI** (the user's need, 2026-12-27: the same instructions should not have to be given again on every
  computer and to every model, and be understood alike). How it is kept and what it says is not decided; many papers are about methods, not
  lasers. First thoughts: `%LOCALAPPDATA%\agent-records\data-grapher\ai-guide.md`.
- **Remaining from `mcp-read`.** The acceptance on the real library with filled caches, old
  migrations and live monitoring, with the user's permission. The settings group that
  opens the companion goes with this item.
- **Order.** With `paper-data`, after the switch.
- **Ends when** an AI client has filled a dataset for the user this way.
- **Function:** support.

### `center-decomposition`

- **Purpose.** The code of the window can be changed in parts. Steps 0 to 5 of
  [the plan](doc/plans/CENTER_DECOMPOSITION_PLAN.md) are done.
- **Remaining.** Steps 6 and 7, the detail pane and its loading and navigation in
  `resultsDialog.ts`; `applyOpenRequest` moves with step 7. The parked finding: the window
  states the fading of read rows twice.
- **State.** Deferred. The reviews of September are evidence, not instructions to apply
  their proposals again.
- **Ends when** the plan's criteria are met.
- **Function:** edge.

### `maintenance`

- **Dependencies.** Five update pull requests are open since 2026-12-24 (four of them new major
  versions: mocha 12, TypeScript 7, zotero-plugin-toolkit 7, @types/node 26); the queue in
  the [archive](doc/archive/HANDOFF_ARCHIVE.md) is old. Update one dependency at a time,
  with its checks. Advisories that concern development only are met by compatible updates,
  not by a forced step back. The group of small updates fails in `lint` (run 52074294803).
- **Test files** ([audit](doc/validation/TEST_SUITE_AUDIT.md)): taking helpers out of the
  large files and renaming the startup files are optional.
- **Two small things from the check of package F** (2026-12-27): the buttons of the Citations list do not show an import
  that the card of the same work began and can open a second choice (`citationWorkActions.ts`); when a DOI is removed, its
  old reference list stays in sight and the footer says only that there is no valid DOI.
- **Ends when** each point is done or closed with its reason. The dependencies come back.
- **Function:** edge.

## Not scheduled

Each needs a decision of the user, a device or an occasion first.

- **The collapse of the left pane:** a redesign is not decided. It stays as it is.
- **Alerts of papers that are no longer monitored or were deleted:** a decision about the
  product is open. Today ending the monitoring keeps the history, and the shared read of
  citations goes over all stored papers.
- **Adding a work that is already in Zotero to another collection:** out of scope unless
  the user takes it up again.
- **The connection between two papers** that do not cite each other, over the works between them: tried on
  2026-12-26 (records: `connection\trial.md`); the user does not want it for now.
- **Similarity graphs and ranked recommendations:** outside the scope of the Map.
- **The migration to `RuntimeSession`:** dropped on 2026-11-10, because a review of the
  source found no need for it. It is not taken up again from old records.
- **macOS:** nothing has been checked there, neither the look, the migration of the old
  state nor the new store. There is no Mac here; the user has a MacBook and wants the plugin on it
  later, so a first look there will need the user.
- **The present synchronization (v2) on two real devices:** its present form has not been
  validated there ([checklist](doc/validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md),
  [matrix](doc/validation/SYNC_STORAGE_LIFECYCLE_TEST_MATRIX.md)). The later stages of its
  [improvement plan](doc/plans/SYNC_IMPLEMENTATION_PLAN.md) are not done either.
  The lead's conclusion: they are not taken up, because `storage-sync` replaces this path
  and is to take over the scenarios that still apply.
