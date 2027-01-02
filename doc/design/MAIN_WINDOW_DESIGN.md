# Main window design

How the window **Zotero Craft** looks, and why. It is built in packages, and each one
leaves a working window. Where this document and another one disagree on the look, this one holds for
what is built. What the views do is owned by
[the Center design](CITATION_CENTER_DESIGN.md) and [the Map design](CITATION_MAP_DESIGN.md).

| Package | Content                                                                                                                         | State                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| A       | Named values and their check, ground, colours of meaning, states, menus, title bar                                              | Built                      |
| B       | The list: All and Unread, no viewing history, the number of unread citations, its footer, no folding, its rows                  | Built                      |
| C       | The rail: the parts of the program, the state of the synchronization, the settings; the first copied signs                      | Built                      |
| D       | Toolbar and content: switches, filters, Paper Info, rows of results, wrapping, narrow windows                                   | Built                      |
| E       | Over the Map: controls, captions, years, footers, focus after Pause or Cancel                                                   | Built                      |
| F       | Details: grounds of what lies over content, one way on after a stopped read, legend, scale, adding from a card, plain sentences | Built                      |
| Data    | Datasets, table, review list and result card                                                                                    | Behind `paperData.enabled` |

With F the window for the citations is complete. The [Data design](PAPER_DATA_VIEW_DESIGN.md) owns the Data view and its acts. Decisions of the user are
marked **user**; they are from 2026-12-26 unless a date says otherwise.

## Decided by the user

Binding until the user changes it, and so is what is marked `(user, <date>)` at its place below; the rest of this document changes under the usual rules.

- **`main-window`** (2026-12-26). One design language for the citations and the data of papers. A rail at the left has the two parts; while the data are off they stand there greyed. Table and chart are two displays of one dataset, as list and Map are of the citations. The ground is
  translucent. Nothing of Zotero's own is changed. The list at the left has All, every monitored paper, and Unread, in
  every view; it does not fold, shows the number of unread citations of a paper, and the history Recent goes. The open
  work has no block of its own; its details come in a card on demand. In the lists each state has a dot, told apart by
  colour; the card of a work has none. The plugin is to run on a MacBook later.
- **`mica`** (2027-01-01). Everything that lies over content has the material of Windows' own settings (Mica), so that
  the whole interface is one; the frosted glass before it was hard to read. [Rule 6](#6-what-lies-over-other-content).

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
- Corners: 4 controls, 6 switches and entries of the rail, 0 rows, 8 surfaces and overlays, 12 the card of a work.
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
  carried by its word or sign too. Mark as Read and Mark as Unread are quiet; their envelope alone shows the state that
  the work has now, green or gray (user, 2026-12-30). Green also marks the Unread label of a card and the list's number of unread citations.
- In every result and work card the sign takes the colour of its word, including in forced colours.
  Unresolved is amber, Monitored teal, library paths blue, and so is the DOI in a card. In a result authors, date and DOI are gray, as are a work found long after publication
  and a work outside the library (including one since deleted). The words carry the meaning
  for a screen reader, which skips the signs (user, 2026-12-29).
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
  in the data. After a read of References or of a Map that stopped or failed it is **Continue**, in amber, with one word for
  going on and for trying again; Refresh stands before it as an ordinary button, and the footer names what stopped. In full view,
  which hides the toolbar, Continue stands in the footer.
- **States, the same everywhere:** pointer 8 % (none on a selected row, whose text would fall below 4.5:1),
  pressed 14 % with plain text, on a selected control over its tint, disabled at reduced strength, keyboard focus a teal ring of 2 px with a
  gap of 2 px, so that it shows on the teal and the amber button too, the same on a selected entry. The splitter has the ring inside
  its 8 px, and a row that reaches the edges of its list inside the row. A label of a button breaks between words only.
- The relation keeps its colour in the captions of the combined Map. There and in the footer the words that say what
  stopped are amber, in the captions with a sign where the read failed; that a read runs is said in plain text.
- **The focus of the keys never falls away with a control.** When Pause, Cancel, Continue, Retry or a message of a
  footer goes while it has the focus, the focus goes to what is there in its place: Continue or Retry; else the main
  button; in a Map whose read is complete the star, or the card over it. Where none of these can be used, as
  in References while Check All runs or once the paper has gone, it goes to the chosen display in the toolbar, else to the open paper in the list. A main button is greyed while its read runs, and keeps the
  focus if it had it. Someone who works elsewhere keeps their place, and a window behind another gets the focus when it comes
  to the front. One rule for all footers, [passFocus.ts](../../src/modules/passFocus.ts).
- Selectors with a frame for filters; the action of a list's head has the same frame, with sign and
  word. Quiet buttons for the rest, without a frame until the pointer is on them.
- Every action in a toolbar, a list's head or a card has sign and word. Mark as Read and Mark as Unread change their envelopes with their words (user, 2026-12-29): the word says what a press does, the envelope what the work is now (user, 2026-12-30).
  Exceptions: centre and full view over a Map, Check All in a narrow head, and Refresh beside Continue in a short toolbar have the
  sign alone, with a name for a screen reader and a tooltip; the card of a work follows rule 6.
- Check All at work keeps its place and frame, with turning arrows and its word in teal.
- A segmented switch for a choice among few that is always in sight: the lists of
  papers, displays and relations. Its selected entry has weight 600, a count in it 400. Never for actions.

## 6. What lies over other content

- **The same Mica as the window** (user, 2027-01-01, in place of the frosted glass of 2026-12-27, over which text was hard to read) for
  everything that lies over content: the card of a work, Paper Info, the card, the sheets and the questions of the data, the controls over a
  Map and the footers. Nothing of what lies below is seen through them, only the tone of the wallpaper, as in the settings of
  Windows. What makes that legible is not the blur: the material takes the wallpaper alone and fixes its lightness (Microsoft's
  source: tint `#202020` at 0.8 dark, `#F3F3F3` at 0.5 light, luminosity opacity 1.0 in both).
- _How._ Gecko gives a page no way to draw the material, but the window lies on it. So what lies below a surface is cut out at its place:
  one helper, [surfaceGround.ts](../../src/modules/surfaceGround.ts), one for each pane, keeps one SVG with a rounded hole for each surface that is shown, and puts a mask of these holes on
  every layer below (one mask for each layer, because each has its own origin and a surface must not cut itself): the content with its tint, the veil over a Map, and where two overlap the lower surface with its edge and shadow. It follows sizes and
  places before the frame is drawn, so that hole and surface change in one frame. Whatever moves a layer without changing its size tells the helper. A mask changes nothing for the pointer; what a question blocks stays blocked. Measured over 500 works with moving light: 60 frames a second, as without it.
- _It fails legible._ A surface is opaque (`--ct-surface-solid`, `#2c2c2c` dark, `#f9f9f9` light) until the helper has cut its place, and wherever the
  material is missing (rule 3); then there are no holes either. Once cut it takes the layer `--ct-surface`: `rgba(255,255,255,.05)` dark, `rgba(255,255,255,.6)` light.
- _Not these:_ what only names something for a moment (a hint, the label of a point, the whole title of the star) is small and opaque, and menus have the frost of Zotero.
- _Edge and shadow:_ a line of `rgba(255,255,255,.12)` dark and `rgba(0,0,0,.1)` light; `0 8px 24px` of black at .4 and .14. Footers have the
  rule above them and no shadow. Corner 12 for cards, 8 for the rest.
- _Its text_ has the colours of the window and holds 4.5:1, signs and focus 3:1, on the darkest and the lightest ground that Mica gives and on the
  opaque one. Coloured text on a pressed control turns plain (rule 5). Gone are the blur, the darkening behind it, the plates, the mask of the canvas and the stronger colours for text on glass.
- _The card_ has no ring around it, however it was opened (user, 2026-12-27). Opened with the keys, the focus is on the first thing in it that
  can be used, with its ring. The veil over the Map is light, so that the Map stays in sight.
- **The controls over a Map** stand in one surface at the top of the trailing side: Orbits or Clusters, Lines and Years with
  sign and word, centre and full view with the sign alone. They are 28 high and 8 apart. They stay in one line as long as the
  pane has the width, and take more lines only then; in full view they leave a part of the row to the title of the star. In full view the last one is shown as chosen.
- **The years of a Map** lie over the lines at rest and under the works, with a halo of 2 px at every zoom. The lines of a
  selected work and its light pass over them.
- **Footers** have one build in all panes: rows at least 36 high, the whole text, which wraps, and what can be done at the
  trailing edge. What stopped and a message stand in one line where both have room. A message closes with the sign of the card. The bar of a read is teal and drawn here, because the bar of Windows is green in the light tone. A footer lies over the end of its pane and moves nothing, also at the end of a
  list (user, 2026-09-27). Every list therefore has a constant room after its last row, which grows with the type: in the content 113 px, enough
  for the two rows that can last together, a condition with its button in two lines and an error in four; on the left 77 px, enough for the open work without a row, with two lines of title and two of the reason. What
  stands there for a time beyond that, as Check All over the open work, can cover the last row until it goes. In a Map the legend stands above a constant room at the bottom, in which every footer of one row fits, and Fit keeps the works out of
  it: a footer that comes or goes moves nothing.
- **Menus** stay the native element. On Windows our documents give them entries of 28 px, a gray entry under the
  pointer and a column of 16 px before the text, in which a teal dot marks the chosen one, through the toolkit's properties in
  [windowMenus.css](../../addon/content/windowMenus.css). The heading of a group is bold and no entry is; colour, size and place do not
  tell them apart (user, 2026-12-28). A menu with one group has no heading: its button names it. They are frosted as Zotero's own are: the system draws
  material, corner, edge and shadow, and our tint lies on it, 80 % light and 88 % dark. What the material of the system lets
  through is not ours to set, so the tint alone holds the contrast: at least 4.6:1 for every text but a disabled one over white and
  over black. Where the system frosts no menus and with reduced transparency they are opaque, with corner 8, a quiet border
  and shadow. Zotero's own menus never change (user); forced colours, macOS and Linux keep the system's look.
- Everything else here is opaque with reduced transparency, in forced colours and without the material.
- A menu in which several can be chosen marks them with a tick, one in which one is chosen with the dot. Numbers at the end of an entry have the quieter colour of text at full strength.

## 7. Rail

64 px: at the top Papers (the user, 2026-12-28; it holds citations and references, so Citations was too narrow) and Data, at the foot the sync state (a cloud with a tick, two arrows, an amber
exclamation mark, or struck through, with the word) and Settings; an icon of 20 px over its label. The rail
is there from the first version of the new window (user). While the data part is off, its entry is greyed and remains
reachable by keyboard. On pointing, on focus and to a screen reader it says that the data come later. While the
part is on, the rail opens Data on first use and keeps the papers and data in their own places.
No second word stands in the 64 px.

- _Width._ An entry's label stays on one line and is never cut; with enlarged type the rail grows to its longest
  label. The words of all states have one place, so that no state changes the width. In a low window the rail scrolls
  in itself.
- _Order._ It comes first for the keys and a screen reader, as a part of the page with the name Main navigation. The open
  part is told as the current page and has the look of a selection.
- _State._ [railSyncState.ts](../../src/modules/trackerStore/railSyncState.ts) derives it from the line that the settings show,
  as the client tells it, and asks for nothing itself. The table in
  [syncSettings.ts](../../src/modules/trackerStore/syncSettings.ts) names every line, so that a new one
  does not build without its sign, and the settings read the same table. While a cycle runs the last result stands for 200 ms more, so that a cycle
  that ends at once, without having asked the server, does not flash. A sign-out is told from a server that does not
  answer by the session itself, not by the last problem. A press opens the settings of the synchronization, which
  explain the state and name the papers in conflict. The settings show the same sign and word on a line of its own
  above their sentence.

| Sign and word                     | When                                                                                                                                                                    |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tick, Synced                      | The last look found everything up to date, and no paper is in conflict                                                                                                  |
| Arrows, Syncing                   | A cycle runs, also after one that failed                                                                                                                                |
| Amber exclamation mark, Attention | It goes on only when the user does something: sign in, papers in conflict, another account or project, the setup, a stopped store, no answer when synchronizing by hand |
| Struck through, Waiting           | It goes on by itself (offline, no look yet), or nothing is known                                                                                                        |
| Struck through, Manual            | This computer is linked and synchronizes by hand only                                                                                                                   |
| Struck through, Off               | This computer is not linked                                                                                                                                             |

## 8. List

- Two parts (user): **All**, every monitored paper, and **Unread**, those with unread
  citations. A switch keeps the filter and reading place. An unread entry chooses
  Unread on both sides; for a paper that is not monitored neither part is chosen. A request closes cards, menus and full view, even on
  the same paper and view. Lost focus goes to the selected List or Map button.
- A paper opened from Zotero's own window, in any view, chooses the part (user, 2026-12-28): **Unread** when it is monitored and has unread
  citations, else **All**, also while its number is not known. The filter of the results stays as the view has it; only an unread entry narrows both sides.
  An opening without a paper keeps the part, a new window begins on All. A work opened within the plugin, from a result, the Map or a row, keeps the part.
- A paper that is not monitored, opened from Zotero's own window, leaves the list empty (user, 2026-12-28): neither All nor Unread is chosen, no row
  stands there, and at its head stand the title of the paper and Unmonitored, in place of the footer. Nothing is stored for it. Both parts keep their
  numbers and their look of a part that is not chosen, and can be pressed: that shows the part, and the open work stays, named in the footer. The empty list ends as well when the open work
  comes to be monitored, or when another work that is monitored opens, also within the plugin: the part then follows from that work, as above. Another work that is not
  monitored takes its place at the head.
- Recent goes, and with it the viewing history, without a back arrow in its place. `centerRecentPapers`, `citationCenterRecentPapers`,
  `referenceCenterRecentPapers`, `recentPapersLimit` and `recentPapersDays` are cleared once and nothing is taken over from them; monitoring,
  unread marks, caches and what is open stay.
- A work that is not monitored stays open without a history. When the open work has no
  visible row in the part that is chosen, the footer of the list shows its title and the reason, until it has one or another work is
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
- A paper has two lines of title and one of place, then an ellipsis, the whole in the tooltip. The place has its sign before it, as in the results;
  sign and words are gray here (user, 2026-12-30), because the place is no state to look for in this list.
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

**Title bar.** It shows the plugin's icon and its name, Zotero Craft, in every view and never
the open work (user). On Windows the window draws it itself
([windowTitleBar.ts](../../src/modules/windowTitleBar.ts)), 35 high as in VS Code (user, 2027-01-02), the same in every
state of the window; that of the system is about 23 high in a maximized window and cannot be changed. Its buttons have the
sizes, signs and colours of Windows, and Windows opens its choice of layouts over the middle one. They have
their names for a screen reader and are no stop of the Tab key, as the keys and the menu of the system do the same.
The icon is a part of the bar: a press of the other mouse button on it opens the menu of the window, a plain one does nothing. Other systems
keep their own bar. [windowIdentity.ts](../../src/modules/windowIdentity.ts) sets the icon for our window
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

- _Views._ List and Map, then Citations, References and Both. Both is a Map only: over a list it is greyed and does nothing, and on pointing, on focus and to a screen reader it says
  **Map only**. List, pressed in the Map of both, leads to the
  list of the citations. Commands of Zotero and what is remembered name the same five views as before.

**Paper Info,** a quiet button before the main button, opens the card of the open work. It replaces the block of
the paper that scrolls with the results.

- _Content._ The same card, in build, texts and rules, as that of the star in the Map, with the dates of
  monitoring added, which the star's card has too. One module builds both,
  [workCard.ts](../../src/modules/workCard.ts). In a Map it says what the star's card says, its position included. A line without content is left out (no DOI, not monitored); the place in the library has its
  present words. Show in Collection moves from the toolbar into it and, like Open, keeps its present conditions. In both cards
  signs precede the states, the library paths or their explanation, and the DOI when present (user, 2026-12-29), and the authors and the date (user, 2026-12-30).
- _A work in no library_ has **Add to Library** in the first of the three places of its card, in the place of the disabled Show in
  Library (user, 2026-12-27). It adds as the lists do, and the place then shows the work. While the card or References asks where a work goes
  or adds it, the other one shows that too and asks nothing. Each window that asked reports the outcome once in the footer of the view open when Add ends. A work without a DOI cannot be added and keeps the greyed Show in Library.
- _Which work._ After a change of the DOI the card has the new DOI and leaves out the OpenAlex page, the figures and
  the dates until a lookup confirms the work: what is stored belongs to the work of the earlier DOI.
- _Cited by_ is the count in OpenAlex's record of the work where that has been read, else the total of the last check that
  succeeded, else the line is left out. The number of citations in the store is never shown under this name.
- _Dates._ The last check is the last one that succeeded. That a check runs or stopped is said by the button and
  the footer, not by the card. Labels and dates are in the language of Zotero, without seconds, here and in the settings (`shownTime` in
  [locale.ts](../../src/utils/locale.ts)).
- _Live._ What changes in the work while the card is open is brought up to date in place.
- _Place._ It lies over the content without moving or dimming it, in the middle of the pane below the toolbar in both
  directions, in the Map too (user, 2026-12-27). It is 640 px wide where there is room, 16 from every edge, and as high as
  its content, so that a path, the three buttons and each date have one line; long names wrap, and it scrolls in itself. The card of a
  work in a Map, the star's too, stays as it is, 560 wide over the middle of the Map. One card at a time: opening one closes the other.
- _Keys._ Opening it with the keys moves the focus into it. Escape or a second press gives the focus back to what
  opened it, in full view too. A click outside, a change of the open work or the focus leaving the card closes it,
  and the focus stays where the reader put it.
- _Names._ The card has the full title of the work as its name for a screen reader. The button says that the card is
  open through `aria-expanded` and, to the eye, as pressed; without an open work it is disabled.

**Full view** hides toolbar, list and rail. The title of the star stands there in one line at the leading end
of the row of the Map's controls, cut where it meets them and in full on hover and focus. Leaving full view gives
back the layout and the focus.

**Continue takes no line of its own** where the bar had one: Refresh beside it gives up its word, as Check All does,
where that saves a line, and keeps its sign, name and tooltip.

**A narrow toolbar** takes more lines instead of cutting: its groups (displays, relations, filters, actions) go to
the next line whole, 8 between lines, the actions always at the trailing edge. If the filters alone do not fit, single
filters go on. Its first line stays level with the head of the list; only the toolbar grows, and only then the two
rules part. Where the head of the list itself takes a second line, with enlarged type, the toolbar is at least as high.

**A result** ([resultRow.ts](../../src/modules/resultRow.ts)) has its title (600 unread, 400 read) with its count at the end; its details,
one kind to a line, in the order of Paper Info (user, 2026-12-28): the authors, at most six, then "et al."; date and journal; the DOI, or the OpenAlex id of
a work without a title. A line without content is left out, and a long one wraps for itself: a work without a DOI has no line for it (user, 2026-12-30),
nor one for a place, which only the DOI could tell, unless it is known to have been in the library. Then its place, on a line of its own; and last, in a line of
their own at the leading edge, its actions (user, 2026-12-27):

- Every line has its sign (user, 2026-12-30). The signs, those of the first actions included, stand in one column of 16 px and all words begin at
  one edge, 24 from the title's. Below the title there is one size of type, that of the actions, and one pitch, 13/22; 4 px part the title from the
  lines and the lines from the actions, which are 28 high. A line without a sign (versions, a reason) begins where the words do.
- Whether a work is read is not written (user, 2026-12-30): the weight of the title and the envelope of its mark show it, and a screen reader hears the
  word. The dates of an old work stand on a line of their own before the place.

- A mark changes the word, the button and the weight of the title in place: the row and its buttons stay the same elements,
  so the focus stays. Under the title lies a hidden copy in the heavier weight, here and in the list on the left, so
  neither this row nor the rows below move where the heavier title needs one line more.
- A long place wraps beside its sign, which stays at its first line. A screen reader is told the state that a mark leaves.
- The actions: Mark as Read or Unread; Show in Collection or Add to Library; **Official Page**; **OpenAlex**; and in
  References **Open in** (the user, 2026-12-28; before Views) with the sign for related and an arrow, a menu with the four views of the work. A page that the work does not have is greyed and keeps its place;
  an action that a row does not offer (no mark, no copy to show and none to add) takes no room, and the others move up. The official
  page is the landing page or, where that is no address of the web, the page of the DOI, here and in the card of a work.
- They stand in columns that rows with the same actions share, each as wide as its widest whole label in the language, with sign,
  gap and padding. They are quiet, 12 apart, 28 high. The sign of the first action stands in line with the title in every
  row, so its ground under the pointer begins 7 from the edge of the pane.
- In a pane too narrow for all columns of the list on one line, in a narrow window or with enlarged type, each action has its own
  width; only the mark keeps that of its widest word, so that a mark still moves nothing. What does not fit then goes to the next
  line whole, and only an action that is wider than the pane wraps its words.
- Authors and count come with the check of a paper. A list that 0.24.0 or an earlier version checked shows neither until the next check.

**The combined Map:** its two captions stand at one height, 8 below the controls, also where these take more lines, with
enlarged type and in full view. Both read alike: name, number, state, with the arrow at the outer end. A list that is not complete says how much of it is there,
as 14 of 90. A read that runs is plain, one that was paused amber, and one that failed has a sign as well. On the light ground the orange, on the
dark one the blue of a caption is a shade stronger than that of its lines, for the contrast of rule 4.

## 10. Data (data)

The order of rule 9: a toolbar with Table | Chart of one dataset, then rule, fields or chart; below it
the table or the chart. The selected row of the list names the dataset and has its summary; Table and Chart
carry the name for a screen reader. The heading of a table stays while
it scrolls, and the sorted column shows its direction. In a chart lines lie under the points, points have a halo of
the ground, and the chosen one has two rings of 2 px, 2 apart. The card at a point has the form of the card of a work. The words of a count
say what they count, the dataset or what is shown. An inspector of 256 px (224 to 336) for a chart only.

## 11. Narrow windows

Since the user's request of 2026-12-27, **Window size** on this computer sets the
outer size of new windows of the plugin. **Auto** first uses 90% by 88% of the usable
screen, at least 1044 by 720 where possible. It then restores the last ordinary
shares and maximized state. **80%** and **90%** use that share on both axes. **100%** (user, 2026-12-30) opens
the window maximized and keeps the ordinary size for Restore. The last ordinary or maximized
close counts under any setting. Snapped counts as ordinary. Each new window opens
centered on Zotero's screen within the usable area. Reuse keeps size and position.

The list goes down to its floor of 320 first, as it does since B, then the content below its 620 to 480 with its toolbar on more
lines; below that the window scrolls sideways. The inspector of a chart comes over the trailing edge where the
content would fall below 620.

**Theme** in the settings, below Window size, is Auto, Light or Dark (the user, 2026-12-28), on this computer.
It holds for the plugin's own windows, their title bar, material and menus, and changes an open one at once
([windowTheme.ts](../../src/modules/windowTheme.ts)). Auto is Zotero's theme, which follows the system unless the user chose
otherwise in Zotero. Zotero's windows, the plugin's page in its settings and the signs in its lists keep Zotero's theme.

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

Signs come chiefly from two sets, in the rail, the head of the list, the content and its cards, and over a Map: Zotero's own where it has one (Settings, refresh, folder, add, open, export, pause, the globe of an official page, the linked rings of Open in), so that they match the program around them, and Fluent UI
System Icons (MIT; files of the plugin, each named in [the notices](../../addon/THIRD_PARTY_LICENSES.txt), which the build checks) for the rest (Papers, Data and Table, the four sync states,
List, Map as connected points, Chart, centre, full view and back, Lines, Years, Save Version, Check, PDF). The plugin's rings stand for the layout Orbits and the position of a work only. 20 px in the
rail, 16 at the actions, in the colour of their text.

In the list on the left and beside the states and places of a card signs are 14 px square (user, 2026-12-29), before the lines of a result and
of the head of a card 16. A filled envelope says Unread, an open one Read. A person stands before the authors, a sheet of a calendar before the date. Zotero's library stands before a path, with a slash
for Not in Library or a circled minus for Once in library, but deleted later. A question in a circle says Unresolved,
a clock with an arrow marks the publication and discovery dates of an old work. The document with Zotero's eye
says Monitored. DOI in a thin frame precedes a DOI (user, 2026-12-30:
the filled label stood out too much); there is no sign for a missing one.

The mark of OpenAlex stands on the buttons that open its page of a work, in a row, in the card of a work and in Paper Info (user,
2026-12-27). Its shape is not altered, and it has its own two colours, black on light and white on dark, not that of the text, but in forced colours. It stands
in the same way before the OpenAlex id of a work without a title and DOI. Only
in the column Monitor of Zotero's list, with a question mark for a paper that OpenAlex does not have, it follows the text of its row like the other signs there (user, 2026-12-28).

## Not tried on a real system

The switch for transparency, a contrast theme, battery saver, a remote session, Windows 10, a light
Windows, a scaled screen and macOS. The first two are covered by tests that give Gecko the same signal, for what lies over a Map too.
