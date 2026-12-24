# Citation Tracker roadmap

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
  commits, pull requests and releases are not needed in it. The old repository is deleted
  by the user once the new one is checked. The plugin is for the
  user's own use, and nobody else is to take part. Whoever wants to synchronize registers
  at Supabase and sets up a project of their own. Item `public-release`.

**Storage and synchronization**

- **`supabase-place`** (2026-12-20). The account can hold Citation Tracker alone. Both
  free projects are in use. Lingo Craft leaves the account only by the user's own
  action, after its data has been saved; its place then serves the scratch project. The
  connection details are stored locally and never read by a model, and the user types
  the password into the isolated test window.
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
- **`map-scope`** (2026-12-22). Both Maps have a visible switch between In Library (only
  the works saved in the library) and All.
- **`map-layouts`** (one layout: 2026-09-28; changed 2026-12-22). The year rings stay one
  set, always centred on First Core, and depth gets no rings of its own. Beside them
  stands a second, free layout by citation relations, freely switchable.
  [Multi-hop design](doc/plans/CITATION_MAP_PLAN.md#multi-hop-year-map-redesign).
- **`map-views`** (2026-12-22). Citations Map and References Map stay two views with the
  same logic and the same style. Since 2026-09-23 the Map is a view of the one Citation
  Tracker window, without a window of its own and without Maps of collections.

**The interface**

- **`palette`** (2026-11-10). The colours of the indicators stay as they are; the user
  accepted them in their environment, the green of unselected rows included. The centre
  of a collection mark is solid in every state, and a selected or forced-colour dot may
  look the same for unread and current. No colour work starts without new evidence or a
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
- Zotero updates the plugin by itself from the first public release on (item
  `public-release`). Until then every installation is by hand.
- The test of a digit's place in its status ring is retired: unread numbers are plain
  native text since 2026-11-10. Its strict criteria were never met, and the user accepted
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
- **State.** Stage 1 is built: the store, the import of the old state, and the lists,
  checks, Map and read interface on it. It stands behind a build switch that is off in
  every build the user gets (`src/utils/trackerStoreSwitch.ts`). Of stage 2 the server's
  part (package 1), what the client needs from both sides (delivery 2a) and the cycle of
  the client (delivery 2b-1) are built.
  Nothing has run on a hosted project.
- **Remaining, in this order:**
  1. **Package 2, delivery 2b-2, when the client runs:** the current step, in
     [the handoff](CODEX_HANDOFF.md).
  2. **Package 3, the cutover, built and tested on generated data only:** the final v2
     merge and the first push; the fence that
     refuses clients of v2, with the account's sync schema version; the device list with
     renaming and retiring; the restore of overwritten decisions, with the function that
     reads the history; the settings page with the button that links a computer. The page
     shows the states the client only reports until then: another account or document, a
     refused input, `differs`, and papers that two computers bound to different OpenAlex
     works. For the last the user needs a way out; as the server never replaces a
     binding, it can only end on the server's.
  3. **Package 4, the hosted measurements,** in a scratch project: PostgreSQL 16 or
     newer, the default rights, Realtime with the policy (its real messages are seen here
     for the first time), the statement timeout, the speed, compression and egress, the
     number of Realtime messages, and time and memory of the final v2 merge on the real
     account (it stalled at 44 MiB before). CI runs `test:tracker-store` from here on;
     until then these tests run on this computer only. Nothing reaches the user before
     this package.
  4. **The switch.** The cutover on the user's real account, the build switch on, and the
     delivery to the user. No real data moves before package 4 is done.
  5. **Stage 3, the clean-up:** the snapshot path of v2 goes. The old local generations
     and the hosted tables go only when the user confirms it.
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
- **Waits for** the user before package 4: a free project place in Supabase
  (`supabase-place`).
- **Ends when** the criteria of stages 2 and 3 in the plan are met and the user works
  with it on two computers.
- **Function:** core.

### `public-release`

- **Purpose.** The plugin updates itself on every computer of the user. Zotero can only
  fetch an update from an address that needs no sign-in.
- **Decided by the user:** `public`, above.
- **Prepared on 2026-12-24.** The present files were searched: no key, password, project
  address, e-mail address, name of a computer, and no person, collection or article of the
  real library. The README says that the plugin is for personal use, without support, and
  that synchronization needs a Supabase project of one's own. The licences of what the
  add-on contains come with the installation file. The commits, pull requests and releases
  from before are kept outside this repository, on the user's computer.
- **Old clones.** Every clone from before 2026-12-24, on every computer, is deleted and
  cloned again, and nothing is pushed from it ([rule](AGENTS.md)).
- **Version.** It goes on from 0.20.1, because an installed copy takes only a higher number:
  the first public release is 0.21.0. `1.0.0` waits for the first version that is no longer
  a preview.
- **Remaining, in this order.** The new repository is checked in a fresh clone; the user
  deletes the old one; the new one becomes public, with issues and projects off and
  workflows of outsiders only after approval; then the release, whose notes come from the
  long section `Unreleased` of the changelog (the release checklist says how older evidence
  is kept out of them); then the update on a second computer. The address of the update
  names this repository already (`updateURL` in `zotero-plugin.config.ts`).
- The release does not wait for `storage-sync`: the code of it is switched off in the
  installation file.
- **Order.** zotero-mcp-server is public since 2026-12-24; its releases follow later.
- **Ends when** a new version arrives on a second computer by Zotero's own update.
- **Function:** support.

### `map-acceptance`

- **Purpose.** The user has judged the three new parts of the Map in Zotero, on real
  data. They are built, not accepted: the moving light with the glow of unread works,
  the switch In Library | All, and **Arrange by Citations**.
- **To be judged.** The look and the speed of the light. Whether the comet stays the
  default, and whether the point stays beside it; both are the lead's choice until then.
  The breathing of unread works. The free layout beside the year rings.
- **Known.** In a window 1,300 px wide the menus of the button row are a few pixels short
  under All; the row clips. With 200 works a few overlap in the free
  layout.
- **Not covered by a test:** a real library, a screen reader, forced colours by eye.
- **Records:** `%LOCALAPPDATA%\agent-records\zotero-citation-tracker\map-flow\`
  (`design4-flow.md`, `design5-scope.md`, `design6-free.md`, `user-decisions.md`).
- **Waits for** the user.
- **Ends when** the user has accepted each part, or a correction has its item.
- **Function:** core.

### `desktop-acceptance`

- **Purpose.** What tests cannot show is looked at in the user's Zotero. The changes are
  built and pass their tests. An open check is not a known defect and holds up no
  release beyond the release checklist.
- **Waits for** the user, who looks; the lead prepares an export and the points.
- **Open since 0.20.1 and the work after it:**
  - the native dropdowns for View, Filter, Year and Level: the user's look at all four, a
    screen reader, choosing the same entry again by keyboard, and fast switching while a
    read is delayed ([audit](doc/validation/NATIVE_UI_REUSE_AUDIT.md));
  - the status symbols and their size
    ([plan](doc/plans/STATUS_SYMBOL_DESIGN_PLAN.md)); the present size is a starting
    point, not a proven best;
  - text size and scaling
    ([checklist](doc/validation/CITATION_CENTER_TEST_CHECKLIST.md#native-typography-and-scaling)),
    and the status marks and collection dots in forced colours and in each combination of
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
  - a clean installation, a restart, the context menus, and the upgrade over 0.20.0
    ([release checklist](doc/RELEASE_CHECKLIST.md#verify-the-published-release)); a later
    release replaces this point by its own;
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
  that the data directory still carries the plugin's folder. Then raise
  `strict_max_version`.
- **Waits for** a stable new version and the user's upgrade.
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
- **Order.** After `map-acceptance`, because it can change the same drawing.
- **Ends when** each point is built, or dropped by the user.
- **Function:** support.

### `mcp-read`

- **Purpose.** The companion zotero-mcp-server reads the plugin's records on a real
  library. The interface is built and unreleased
  ([design](doc/design/LOCAL_STATE_DESIGN.md#source-owned-mcp-read-interface)).
- **Limits.** The interface stays here, and consent, pairing and revocation stay with the
  companion. A read changes no citation, monitoring or synchronization state and asks no
  network. Generated data alone does not accept it. It authorizes no other storage or
  lifecycle work.
- **Remaining.** The acceptance on the actual product and the real library: filled caches,
  old migrations, live monitoring. Until now it ran with generated items and an empty
  record.
- **Waits for** the item `native-acceptance` of zotero-mcp-server and for the user's
  permission to use the real library.
- **Ends when** that acceptance has passed; the interface is delivered as accepted only
  then.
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

- **Dependencies.** Look at the present state of the update pull requests; the queue in
  the [archive](doc/archive/HANDOFF_ARCHIVE.md) is old. Update one dependency at a time,
  with its checks. Advisories that concern development only are met by compatible updates,
  not by a forced step back.
- **Test files** ([audit](doc/validation/TEST_SUITE_AUDIT.md)): taking helpers out of the
  large files and renaming the startup files are optional.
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
- **Similarity graphs and ranked recommendations:** outside the scope of the Map.
- **The migration to `RuntimeSession`:** dropped on 2026-11-10, because a review of the
  source found no need for it. It is not taken up again from old records.
- **macOS:** nothing has been checked there, neither the look, the migration of the old
  state nor the new store. There is no Mac here.
- **The present synchronization (v2) on two real devices:** its present form has not been
  validated there ([checklist](doc/validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md),
  [matrix](doc/validation/SYNC_STORAGE_LIFECYCLE_TEST_MATRIX.md)). The later stages of its
  [improvement plan](doc/plans/SYNC_IMPLEMENTATION_PLAN.md) are not done either.
  The lead's conclusion: they are not taken up, because `storage-sync` replaces this path
  and is to take over the scenarios that still apply.
