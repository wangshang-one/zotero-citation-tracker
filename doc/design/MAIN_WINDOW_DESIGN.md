# Main window design

How the window **Zotero Citation Tracker** looks, and why. It is built in packages, and each one
leaves a working window. Where this document and another one disagree on the look, this one holds for
what is built. What the views do is owned by
[the Center design](CITATION_CENTER_DESIGN.md) and [the Map design](CITATION_MAP_DESIGN.md).

| Package | Content                                                                                                        | State   |
| ------- | -------------------------------------------------------------------------------------------------------------- | ------- |
| A       | Named values and their check, ground, colours of meaning, states, menus, title bar                             | Built   |
| B       | The list: All and Unread, no viewing history, the number of unread citations, its footer, no folding, its rows | Built   |
| C       | The rail: the parts of the program, the state of the synchronization, the settings; the first copied signs     | Built   |
| D       | Toolbar and content: switches, filters, Paper Info, rows of results, wrapping, narrow windows                  | Built   |
| E       | Over the Map: controls, captions, years, footers, focus after Pause or Cancel                                  | Built   |
| Later   | The data part                                                                                                  | To come |

With E the window for the citations is complete. A rule marked **(data)** is decided and not built. Decisions of the user are
marked **user**; they are from 2026-12-26 unless a date says otherwise.

## What it is for

The reader sees at once which work is open, what of it is shown and what a control will do, in dense
lists that stay legible in both tones. The window is one thing from the rail to the chart.

## 1. Zotero is the skeleton

The window follows Zotero's colours through its variables (a chosen theme too), its font and size,
native menus and the window frame of the system. Windows and macOS have the same layout, colours of
meaning, sizes and controls; ground, frame and font are each system's own. What Zotero leaves open
is set once, here. No component of another vendor is copied: no floating glass sidebar, no capsules, no
pill buttons, no wide rail.

## 2. Scale

At Zotero's default size of 13:

| Role                               | Size and line |
| ---------------------------------- | ------------- |
| Details                            | 12/16         |
| Controls and cells                 | 13/18         |
| Title in a list                    | 14/20         |
| Heading of a pane                  | 16/22         |
| Title of the open work             | 18/24         |
| The large numbers of a work's card | 20            |

- Weights 400 and 600. Figures are tabular; numeric columns and their headings are right aligned.
- Spacing 4, 8, 12, 16. The present distances off this scale go with the package that rebuilds their
  part.
- Corners: 4 controls, 6 switches and entries of the rail, 0 rows, 8 surfaces and overlays.
- Rules 1 px. Controls at least 28 high. In a toolbar 8 within a group and 16 between groups.
- Rows at least 32 in a table **(data)**, 56 for a result, 64 for a paper; they grow with
  their text.
- Shadow on overlays only. No motion but a fade of 120 ms, the turning arrows of a check or read
  that runs, the bar in a footer while its length is not known, and the Maps' own. With reduced motion there is no
  fade, and arrows and bar stand still; the word says what runs.
- The ends of a pane: 12 in the list, its head included; 16 in the content, its overlays included,
  counted from the line between list and content.

## 3. One translucent ground

The whole window lies on the window material of the system (user). On Windows 11 this is standard
Mica: not Acrylic, which lets other windows shine through, and not the automatic choice. macOS keeps the
opaque colours until a look on a real one shows that its material works.

- **No box** (user). Title bar, rail and list have the ground as it is. The content has a denser tint of
  it, from the list's edge to the rule above and to the right and bottom edges, square. The Map and the
  chart have no ground of their own.
- **Rules.** One parts the title bar from the window over the whole width, and the lines between
  the panes end at it. One, the splitter, parts list and content. The rule under the head of the list
  and the one under a toolbar of one line are one line at one height, 48 below the title bar and
  more with enlarged type. Rules also stand between rail and list, between the
  entries of the list and before the inspector **(data)**.
- **Rows.** A list and a table have the same rows: a rule below each, the selected one tinted over its
  whole width, up to the line between list and content, with a stripe at its leading edge (user).
- **Tint of the content:** `rgba(18,18,21,.34)` dark, `rgba(255,255,255,.5)` light. It is set so that the
  contrast of rule 4 holds on light, dark and colourful wallpapers.

**When the material is missing** the same areas get opaque colours of Zotero's tone, with the same
layout. Three media queries say so, at the opening and while the window is open:
`not (-moz-windows-mica)` (Windows 10, Windows 11 before 22H2, or the preference is off),
`prefers-reduced-transparency` and `forced-colors`. Battery saver and a remote session give no signal;
Windows is expected to draw a flat ground there, as it does for an inactive window, on which the
contrast holds. A tone of Zotero other than the system's needs nothing: title bar and ground follow
Zotero's tone.

**The two preferences are global in Zotero, and no other window of Zotero may change**, its menus
included. [windowMaterial.ts](../../src/modules/windowMaterial.ts) therefore works like this:

- It sets `widget.windows.mica` to true and `widget.windows.mica.toplevel-backdrop` to 1 on the default
  branch only. That branch is not written to the profile, so a crash leaves nothing behind.
- If the user has a value of their own for any of the three `widget.windows.mica` preferences, it
  sets nothing and the window takes the opaque colours. Saving would drop an equal value, and
  the isolation from Zotero's windows is shown for the defaults only.
- `widget.windows.mica.popups` is never set: Zotero's menus are frosted by its default.
- The two stay while a window of the plugin is open. After the last one closes, and at once when the
  plugin is switched off or updated, each original default returns where the value is still the one the
  plugin set. The shutdown does this itself, because the windows' `unload` comes too late.

## 4. Colour

- **Teal is the interaction** in what the plugin draws: selection (light tint and a stripe of 3 px), links,
  focus ring, main button, and on Windows the menus. It is the same on every computer and not
  the system's accent, because blue and orange name relations in the Maps.
- **Meaning:** green unread, gray read, blue in library, amber interrupted or to check, red error. Each is
  carried by its word or sign too. Mark as Read and Mark as Unread are quiet and have no colour of
  a state. Green marks the Unread label, its dot and the list's number of unread citations.
- In the lists of results a dot of 7 px in the colour of the word stands before each state, gray for read
  and for not in the library; the card of a work has the colour of the word alone (user). A screen
  reader passes over the dot, and in forced colours it takes the colour of the text. A work that no library can
  be asked for says why in its place: Unresolved in amber, No DOI in gray.
- The Maps keep orange and blue, orange for the chosen position of a work, and the citation ramp.
  Chart series: ochre circle, violet triangle, rose square; the chosen point has a double ring
  **(data)**.
- **Contrast:** text 4.5:1; signs, focus and lines that mean something 3:1; the years, captions and legend of a Map 4.5:1 with an
  opaque halo of 2 px. It is measured where the text stands: on ground, tint, selection and pointer.
  So in the light tone teal is `#006B62`, green `#176B38`, amber `#854D00` and the years of a Map
  `#535E6B`.
- **Forced colours override all.** Gecko does not recolour chrome documents by itself, so rules of our own
  set the system's colours there, and the styles of ground, tints and menus stand outside them. The fill
  alone shows the selected row there, without the stripe: beside the ground a stripe in the colour of
  the row's text reads as a gap.

## 5. Controls

- One filled teal button, at the end of the toolbar: Refresh in the views of citations, the next step
  in the data. After a read of References that stopped it is **Continue / Retry**; in a Map, where several
  reads can stop, Continue stands in the footer, which names them.
- **States, the same everywhere:** pointer 8 % (none on a selected row, whose text would fall below 4.5:1),
  pressed 14 % with plain text, on a selected control over its tint, disabled at reduced strength, keyboard focus a teal ring of 2 px with a
  gap of 2 px, so that it shows on the teal and the amber button too, the same on a selected entry. The splitter has the ring inside
  its 8 px, and a row that reaches the edges of its list inside the row. A label of a button breaks between words only.
- An interrupted read marks Refresh amber; the relation keeps its colour in the captions of the combined
  Map. There and in the footer the words that say what stopped are amber.
- **The focus of the keys never falls away with a control.** When Pause, Cancel, Continue, Retry or a message of a
  footer goes while it has the focus, the focus goes to what is there in its place: Continue or Retry; else the main
  button; in a Map whose read is complete the star, or the card over it. Where none of these can be used, as
  in References while Check All runs or once the paper has gone, it goes to the chosen display in the toolbar, else to the open paper in the list. A main button is greyed while its read runs, and keeps the
  focus if it had it. Someone who works elsewhere keeps their place, and a window behind another gets the focus when it comes
  to the front. One rule for all footers, [passFocus.ts](../../src/modules/passFocus.ts).
- Selectors with a frame for filters; the action of a list's head has the same frame, with sign and
  word. Quiet buttons for the rest, without a frame until the pointer is on them.
- Every action in a toolbar, a list's head or a card has sign and word. Exceptions: Mark as Read or
  Unread has the word alone; centre and full view over a Map, and Check All in a narrow head, have the
  sign alone, with a name for a screen reader and a tooltip; the card of a work follows rule 6.
- Check All at work keeps its place and frame, with turning arrows and its word in teal.
- A segmented switch for a choice among few that is always in sight: the lists of
  papers, displays and relations. Its selected entry has weight 600, a count in it 400. Never for actions.

## 6. What lies over other content

- **Frost** for the card of a work, the small controls over a Map and the footers: a tint of 97 %
  (`#2c2c30` dark, `#ffffff` light) with a blur behind it. A lighter tint left 3.7:1 for text under the pointer.
  Where what is below still disturbs the text the tint is raised to opaque. No refraction.
  The card keeps its build and texts. Lists, tables and the inspector are no frosted panes.
- **The controls over a Map** stand in one surface at the top of the trailing side: Orbits or Clusters, Lines and Years with
  sign and word, centre and full view with the sign alone. They are 28 high and 8 apart. They take more lines
  instead of passing the middle, where the years stand. In full view the last one is shown as chosen.
- **The years of a Map** lie over the lines at rest and under the works, with a halo of 2 px at every zoom. The lines of a
  selected work and its light pass over them.
- **Footers** have one build in all panes: rows at least 36 high, the whole text, which wraps, and what can be done at the
  trailing edge. The bar of a read is teal and drawn here, because the bar of Windows is green in the light tone. A footer lies over the end of its pane and moves nothing, also at the end of a
  list (user, 2026-09-27). Every list therefore has a constant room after its last row, which grows with the type: in the content 113 px, enough
  for the two rows that can last together, a condition with its button in two lines and an error in four; on the left 77 px, enough for the open work without a row, with two lines of title and two of the reason. What
  stands there for a time beyond that, as Check All over the open work, can cover the last row until it goes. In a Map the scale and the note on the light stand above the footer, and dragging the Map brings out a work below it.
- **Menus** stay the native element, opaque. On Windows our documents give them their own colours, corner 8,
  a quiet border and shadow, entries of 28 px, a gray entry under the pointer and the chosen one in
  teal behind a column of 16 px for its mark. This goes through the toolkit's properties with
  `appearance: none` in [windowMenus.css](../../addon/content/windowMenus.css), only in our documents,
  because Zotero's own menus never change (user), and not in forced colours. macOS and Linux keep the
  system's look.
- Everything here is opaque with reduced transparency, in forced colours and without support.

## 7. Rail

64 px: at the top Citations and Data, at the foot the sync state (a cloud with a tick, two arrows, an amber
exclamation mark, or struck through, with the word) and Settings; an icon of 20 px over its label. The rail
is there from the first version of the new window (user). Until the data part exists its entry stands in
its place, greyed, can be reached with the keys and opens nothing; on pointing, on focus and to a screen
reader it says that it comes in a later version. No second word stands in the 64 px.

- _Width._ An entry's label stays on one line and is never cut; with enlarged type the rail grows to its longest
  label. The words of all states have one place, so that no state changes the width. In a low window the rail scrolls
  in itself.
- _Order._ It comes first for the keys and a screen reader, as a part of the page with the name Main navigation. The open
  part is told as the current page and has the look of a selection.
- _State._ [railSyncState.ts](../../src/modules/trackerStore/railSyncState.ts) derives it from the line that the settings show,
  as the client tells it, and asks for nothing itself. The table there names every line, so that a new one
  does not build without its sign. While a cycle runs the last result stands for 200 ms more, so that a cycle
  that ends at once, without having asked the server, does not flash. A sign-out is told from a server that does not
  answer by the session itself, not by the last problem. A press opens the settings of the synchronization, which
  explain the state and name the papers in conflict.

| Sign and word                     | When                                                                                                                                                                    |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tick, Synced                      | The last look found everything up to date, and no paper is in conflict                                                                                                  |
| Arrows, Syncing                   | A cycle runs, also after one that failed                                                                                                                                |
| Amber exclamation mark, Attention | It goes on only when the user does something: sign in, papers in conflict, another account or project, the setup, a stopped store, no answer when synchronizing by hand |
| Struck through, Unsynced          | It goes on by itself (offline, no look yet), or nothing is known                                                                                                        |
| Struck through, Off               | This computer is not linked, or synchronizes by hand only                                                                                                               |

## 8. List

- Two parts and nothing else (user): **All**, every monitored paper, and **Unread**, those with unread
  citations. With Check All they stand in every view. An ordinary window opens on All, the entry for
  unread citations on Unread.
- Recent goes, and with it the viewing history, without a back arrow in its place. `centerRecentPapers`, `citationCenterRecentPapers`,
  `referenceCenterRecentPapers`, `recentPapersLimit` and `recentPapersDays` are cleared once and nothing is taken over from them; monitoring,
  unread marks, caches and what is open stay.
- A work that is not monitored opens as today from Zotero's menu, a result or the Map, and stays open without a history. When the open work has no
  visible row, the footer of the list shows its title and the reason, until it has one or another work is
  opened: not monitored, not among the unread, or its citations are not confirmed, as after a change of
  its DOI. A part counts the rows that it can show. Choosing All leaves the open work; a row opens its paper in the present view.
- The entries of Zotero's menu that open a paper need exactly one that can be opened, when the menu shows and
  when the command runs. With several chosen they are disabled and say Select one paper. The commands that
  work on several papers stay.
- The number of unread citations stands at the end of a paper's first line (user), green on a light green
  ground, 18 high, at least 20 wide, in full. Without unread citations, or while the state is not known,
  there is none. A screen reader hears it once, in the name of the row. It changes in place, and its
  place is kept free of the title, which wraps before it. A paper with unread works has
  its title in 600, the others in 400.
- A paper has two lines of title and one of place, then an ellipsis, the whole in the tooltip.
- Rows out of view are not laid out and count as high as the style sheet guesses. Those that a jump or the wheel
  brings into view are laid out before they are painted (`layOutInView` in
  [centerSidebar.ts](../../src/modules/centerSidebar.ts)), so that each stands where it stays from the first frame.
- The list is always there (user): the fold button, the folded strip and folding by dragging or keys go. The
  320 px floor, the measured fit and the preferred ratio stay; dragging, Home and Left stop at the floor,
  and End, Right and the double click that resets keep their work. A stored fold is ignored. The splitter changes
  the width, and full view of the Map gives it the whole window.
  Where the head is too narrow, Check All keeps its sign alone, with name and tooltip; where that has no
  room either, with enlarged type and long numbers, it goes to a second line and the head of the list grows.
- The number's ground is opaque, so that it is as legible in the open row and under the pointer. The footer of
  the list lies over its end, where the list always has room for the open work that it names (rule 6).
- No search and no grouping.

## 9. Content

**Title bar.** It shows the plugin's icon and its name, Zotero Citation Tracker, in every view and never
the open work (user). [windowIdentity.ts](../../src/modules/windowIdentity.ts) sets the icon for our window
alone, from the files of the sizes that Windows asks for, and gives the window a taskbar button of its own
by a group id. Windows names that button Zotero, which a plugin cannot change.
The titles of works stand as published.

**Toolbar.** It is the first row of the content, level with the head of the list, 48 high with controls of
28 on one middle line; directly below it the list, the Map or the data. The open work has no block of its own
there (user): the list names it, or the list's footer when it has no row there. A row scrolled out of sight gets no
second place: a footer would come and go with every scrolling, and Paper Info names the work. The toolbar carries the title of the open work in its
name for a screen reader. The order for keys and screen readers is that of the eye, also when the toolbar wraps, and
a change of the work leaves the focus where it is. A control that is greyed while its read runs keeps the focus
that it had.

- _Views._ List and Map, then Citations, References and Both. Both is a Map only: over a list it is greyed, says
  **Map only** beside it and to a screen reader, and does nothing. List, pressed in the Map of both, leads to the
  list of the citations. Commands of Zotero and what is remembered name the same five views as before.

**Paper Info,** a quiet button before the main button, opens the card of the open work. It replaces the block of
the paper that scrolls with the results.

- _Content._ The same card, in build, texts and rules, as that of the star in the Map, with the dates of
  monitoring added, which the star's card has too. One module builds both,
  [workCard.ts](../../src/modules/workCard.ts). In a Map it says what the star's card says, its position included. A line without content is left out (no DOI, not monitored); the place in the library has its
  present words. Show in Collection moves from the toolbar into it and, like Open, keeps its present conditions. In both cards a state is its word alone.
- _Which work._ After a change of the DOI the card has the new DOI and leaves out the OpenAlex page, the figures and
  the dates until a lookup confirms the work: what is stored belongs to the work of the earlier DOI.
- _Cited by_ is the count in OpenAlex's record of the work where that has been read, else the total of the last check that
  succeeded, else the line is left out. The number of citations in the store is never shown under this name.
- _Dates._ The last check is the last one that succeeded. That a check runs or stopped is said by the button and
  the footer, not by the card. Labels and dates are in the language of Zotero.
- _Live._ What changes in the work while the card is open is brought up to date in place.
- _Place._ It lies over the content without moving it, below its button, in the Map too, where it may cover the
  controls; a click on the star opens it where the card of a work opens today. It is 344 px wide where there is
  room, 16 from every edge of the pane; long names wrap, and it scrolls in itself. One card at a time: opening one
  closes the other.
- _Keys._ Opening it with the keys moves the focus into it. Escape or a second press gives the focus back to what
  opened it, in full view too. A click outside, a change of the open work or the focus leaving the card closes it,
  and the focus stays where the reader put it.
- _Names._ The card has the full title of the work as its name for a screen reader. The button says that the card is
  open through `aria-expanded` and, to the eye, as pressed; without an open work it is disabled.

**Full view** hides toolbar, list and rail. The title of the star stands there in one line at the leading end
of the row of the Map's controls, cut where it meets them and in full on hover and focus. Leaving full view gives
back the layout and the focus.

**A narrow toolbar** takes more lines instead of cutting: its groups (displays, relations, filters, actions) go to
the next line whole, 8 between lines, the actions always at the trailing edge. If the filters alone do not fit, single
filters go on. Its first line stays level with the head of the list; only the toolbar grows, and only then the two
rules part. Where the head of the list itself takes a second line, with enlarged type, the toolbar is at least as high.

**A result** ([resultRow.ts](../../src/modules/resultRow.ts)) has its title (600 unread, 400 read) with its count at the end; its details, in one line where they
fit, else wrapped between their parts, with at most six authors, then "et al."; and a last line:

- A mark changes the word, the button and the weight of the title in place: the row and its buttons stay the same elements,
  so the focus stays. Under the title lies a hidden copy in the heavier weight, here and in the list on the left, so
  neither this row nor the rows below move where the heavier title needs one line more.
- State and place in the library, each with its dot. The places of all rows begin at one line, and a long place wraps
  for itself.
- At the end the actions in columns that all rows share, each as wide as its widest whole label in the language, with
  sign, gap and padding, the content at the leading edge: Mark as Read or Unread; Show in Collection or Add to Library;
  Open, a menu with the pages of the work, and in References with its four views. They are quiet, 12 apart, 28 high.
- Where the actions leave the place less than a third of the row they go to the next line together. If they do not
  fit one line even alone, with enlarged type, single actions go on and the row grows.
- Authors and count come with the check of a paper. A list that 0.24.0 or an earlier version checked shows neither until the next check.

**The combined Map:** its two captions stand at one height, 8 below the controls, also where these take more lines, with
enlarged type and in full view. What a side's read is at stands beside its number, in amber where it is not complete. On the light ground the orange, on the
dark one the blue of a caption is a shade stronger than that of its lines, for the contrast of rule 4.

## 10. Data (data)

The order of rule 9: a toolbar with Table | Chart of one dataset, then rule, fields or chart; below it
the table or the chart. The selected row of the list names the dataset and has its summary; Table and Chart
carry the name for a screen reader. The heading of a table stays while
it scrolls, and the sorted column shows its direction. In a chart lines lie under the points, points have a halo of
the ground, and the chosen one has two rings of 2 px, 2 apart. The card at a point has the form of the card of a work. The words of a count
say what they count, the dataset or what is shown. An inspector of 256 px (224 to 336) for a chart only.

## 11. Narrow windows

The list goes down to its floor of 320 first, as it does since B, then the content below its 620 to 480 with its toolbar on more
lines; below that the window scrolls sideways. The inspector of a chart comes over the trailing edge where the
content would fall below 620.

## 12. One file of values

[windowValues.css](../../addon/content/windowValues.css) holds every value as a named role, with its form for
the dark tone, the material and forced colours. The other style files of the window use only these names;
`npm run check:styles`, part of `npm run lint:check`, refuses raw colours, sizes of type and corners there and
names that are not defined. It looks through the code for raw colours too, which has the names as well. Its few exceptions stand in
[the check](../../scripts/check-window-styles.mjs) with their reasons. A new part brings only its list,
displays, filters, main action and an optional inspector.

The exceptions in the code are what it computes with, the citation ramp of a Map, and what it paints outside our
windows: the badges in Zotero's list of collections, the column of its list of items and the notification.

## 13. Signs

Signs come from two sets and are not drawn by hand, in the rail, the head of the list, the content and its cards, and over a Map: Zotero's own where it has one (Citations,
Settings, refresh, folder, add, open, export, pause), so that they match the program around them, and Fluent UI
System Icons (MIT; files of the plugin, each named in [the notices](../../addon/THIRD_PARTY_LICENSES.txt), which the build checks) for the rest (Data and Table, the four sync states,
List, Map as connected points, Chart, centre, full view and back, Lines, Years, Save Version, Check, PDF). The plugin's rings stand for the layout Orbits and the position of a work only. 20 px in the
rail, 16 elsewhere, in the colour of their text.

## Not tried on a real system

The switch for transparency, a contrast theme, battery saver, a remote session, Windows 10, a light
Windows, a scaled screen and macOS. The first two are covered by tests that give Gecko the same signal, for what lies over a Map too.
