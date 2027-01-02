# Changelog

The repository was started anew on 2026-12-24, with the files as they were and without the
earlier commits. Commit ids in the entries before that day belong to the earlier history,
and so do the tags, releases, pull requests and runs up to 0.20.1.

## Unreleased

- Cards, Data sheets and questions, Map controls and footers now show the same Windows material as the window. Text and lines underneath no longer show through. Without the material these surfaces are opaque.
- On Windows the title bar of the window is 35 pixels high, as in VS Code, also when the window is maximized.
- Menus mark multiple choices with ticks and a single choice with a dot. Counts are easier to read.

- **A paper whose DOI now names another work says so.** When the DOI of a monitored paper was changed to that of another work, each check failed with a technical
  sentence. Now the paper says that its list belongs to the earlier DOI, that the list is kept and comes back with that DOI, and how to get a list of the new
  work: **Duplicate Item** in Zotero, then monitor the copy. No further check asks for it by itself. The same holds when the list came from another computer
  after the DOI was changed here; before, the checks went on with the earlier work.
- **OpenAlex gives a DOI another record:** the list stays, and the check says so in plain words.

- **A long entry of the change log is safe on the disk as a whole.** Of an entry over 64 KB only its last part was forced onto the disk before the database
  took the change. After a sudden loss of power the log could have lacked the rest; the database had it.

- **A working sign-in for the synchronization is kept until another one stands in its place.** Signing in again removed the saved sign-in first, so that a
  wrong password or a missing connection left you signed out. Now the synchronization goes on until the new sign-in is saved.
- **When a renewed sign-in could not be saved, Zotero Craft tries again,** before the next renewal and when the plugin is stopped. Before, you had to sign in
  again at once. If Zotero ends before it could be saved, you may still have to.

- **Prepared, not usable yet:** the data of papers and a service on this computer through which Claude Code or Codex reads the papers of a dataset
  and submits values. Both settings are off and stand in no window.

Validation: On 2026-12-31, with Zotero 11.0 and made-up data in isolated profiles: the tests of the store, with one that watches every write of a long entry; the tests of the service over the real socket; reading by a real Codex. A real loss of power and a submission by a real client were not tried. On 2027-01-01, for the changed DOI: every test on Windows 11 (two files failed beside other test runs and passed by themselves), 2,778 on Ubuntu and 315 of the synchronization against a throwaway PostgreSQL; a real change of a DOI in the user's library was not tried. For the sign-in: every test on Windows 11 (seven files ran out of time while the computer was busy and passed by themselves), 2,811 on Ubuntu and 315 of the synchronization against a throwaway PostgreSQL; the real account of the user was not tried. For the surfaces: every test on Windows 11 (4,052; five ran out of time while the computer was busy and passed by themselves), and every test on Ubuntu; pictures on the real material in both tones, looked at before the last small correction. The look in the daily Zotero was not tried. On 2027-01-02, for the title bar and the window in which papers are chosen, which is off as the data of papers are: 4,419 tests on Windows 11, those of other parts before the last corrections; some ran out of time while the computer was busy and passed afterwards; 4,381 on Ubuntu, none failed, and 312 of the synchronization, with three groups that ran out of time and passed by themselves. Pictures of the window were looked at in Chinese. macOS, and the title bar in the daily Zotero, were not tried.

## 0.29.0 - 2026-12-30

It needs Zotero 11. Zotero installs it by itself, or through **Tools > Plugins > gear > Check for Updates**.

- **Window size 100% opens the window maximized.** It went back to the last ordinary size as soon as it was shown, and so did a window
  that Automatic should have opened maximized. The setting itself was saved.
- **The place of a paper in the list on the left has its sign,** as beside the results. Sign and words are gray there.
- **The results are easier to read.** Authors, date, DOI and place have a line each, with a sign before it; all signs stand in one column, all words begin at one
  edge, and the lines have one size and one distance. The DOI has a new sign, and a work without one has no line for it.
- **Read and unread are shown once.** The words Unread and Read are gone from the results: the envelope of Mark as Read or Mark as Unread shows what the
  work is now, green for unread, and the title of an unread work is bold as before.

Validation: On 2026-12-30, with Zotero 11.0 and made-up papers in isolated profiles: 2,992 tests of the window, the settings and the store on
Windows 11, none failed, 2 not run; three groups failed beside another test run and passed by themselves. 1,797 on Ubuntu, none failed. Pictures of the lists
and of Paper Info were looked at in both tones and languages. The synchronization is not touched and its tests were not run.
Not tried: a real library, and the maximized window on a second screen.

Acceptance after publishing (2026-12-30): Claude Opus 5.6 tried the published files with made-up papers in throwaway profiles of Zotero 11.0. 0.28.0 is
offered 0.29.0, installs and starts it on the same store, also after a restart, and a key typed while Zotero closes is there at the next start. The hash in the
update manifest is that of the published file.

## 0.28.0 - 2026-12-30

It needs Zotero 11. In Zotero 10 no update is offered; after the step to Zotero 11 the plugin is off until it is updated, through
**Tools > Plugins > gear > Check for Updates** or by itself. The data stays where it is.

- **Zotero 11 only.** This version runs on Zotero 11.0 to 11.x and no longer on Zotero 10; 0.27.0 is the last one for Zotero 10. Update Zotero
  first, then the plugin. Monitoring data, settings, the saved OpenAlex key and the sign-in stay as they are.
- **It works in every library tab and window of Zotero 11.** Signs of the collections, the Citation Status column and the menus belong to the tab
  they stand in, and a command changes the papers its menu was opened for, also when another tab or window has come to the front meanwhile.
- **Saved key and sign-in** go through the new login store of Zotero 11. When no usable one can be read, or two different ones are there, the
  settings say so and nothing is overwritten.
- **An update shows its new look at once.** After an update in a running Zotero the window kept the old signs until a second restart (0.27.0).
- The check for a damaged store finds on Zotero 11 what it found on Zotero 10. The new SQLite of Zotero 11 leaves part of it out when a database has views.

Validation: On 2026-12-30, with Zotero 11.0 and made-up papers in isolated profiles: 2,988 tests of the window, the settings and the store on
Windows 11, none failed, 3 not run; 315 of the synchronization; 51 of the server on PostgreSQL 17; 1,796 on Ubuntu, none failed. The update was tried with the built
package in a throwaway profile: Zotero 10.0.11 with 0.27.0 is not offered this version; Zotero 11.0 turns 0.27.0 off, finds this one, installs
and starts it on the same store, and a key typed while Zotero closes is there at the next start. Not tried: a real library, and the live connection to a real project.

Acceptance after publishing (2026-12-30): Claude Opus 5.6 tried the published files the same way, with made-up papers in a throwaway profile. Zotero 10.0.11
with 0.27.0 is offered nothing; Zotero 11.0 turns 0.27.0 off, is offered 0.28.0, installs and starts it on the same store, also after a restart, and the key
typed while Zotero closed is there. The signs and both tones look right.

## 0.27.0 - 2026-12-29

It needs Zotero 10; 0.28.0 will need Zotero 11. Zotero installs it by itself, or through
**Tools > Plugins > gear > Check for Updates**.

- **Fewer reminders that are none.** A citing work that is in your library already no longer counts as unread, and neither does one that was
  published more than a year before it was found: OpenAlex often lists old works late. This also clears the reminders of that kind that you have
  now. Nothing disappears: such works stand under **All**, and **Mark as Unread** brings a reminder back. What you marked yourself stays as it is.
- An old work says **Published 2015, first found 2026** in place of Unread. One that you had saved and deleted again says
  **Once in library, but deleted later**.
- **The notification names only what is still unread,** counts a work that cites two of your papers once, and speaks of newly found citing works.
- **Signs in place of the dots:** in lists, Maps and Paper Info an envelope says read or unread, the house of Zotero whether a work is in your library,
  a label whether it has a DOI. A monitored paper, an old work and one that could not be identified have signs too, and so have
  **Mark as Read** and **Mark as Unread**.
- **What knew the former name is gone.** Only 0.26.0 takes over the data, settings and sign-ins of Zotero Citation Tracker, and only its setup SQL
  gives the tables of 0.25.0 their new names. Both of these are done on the computers in use. The setup SQL now stops with an error where the tables are there.
- Files of version 0.21.0 or earlier without a newer store no longer send you to 0.25.0: the plugin asks about the missing store and leaves
  every file as it is until you answer. It asks too when
  every folder of the plugin is gone from a computer that this version has run on once.

Validation: On 2026-12-29, with Zotero 10.0.11 and made-up papers in isolated profiles: 2,831 tests of the window, the settings and the store on
Windows 11, none failed, 3 not run; 301 of the synchronization, of which one failed beside other runs and passed alone; 51 of the server on
PostgreSQL 17; 1,694 on Ubuntu, none failed. Among them: the first start with a store, a receipt, both, neither and every folder gone, on real files;
reminders for works that are saved, deleted again, old, or saved while a check runs, against Zotero's own database and a recorded answer of OpenAlex;
one fault per invariant, each detected. The signs were looked at in the running Zotero in both tones and languages, at the narrowest width and
in forced colours. Not tried: the clean-up of the present reminders on real data, a high-contrast theme of Windows itself and macOS.

Acceptance after publishing (2026-12-29): Claude Opus 5.6 tried the published files in Zotero 10.0.11 on Windows, with made-up papers and a stand-in for
OpenAlex: a clean installation, and the update from 0.26.0 through Check for Updates. Saved and old works stopped counting as unread and stand under All; new
works and those marked unread by hand still count; no other monitoring data changed, also after a restart. If the window was opened before the update, it lacks
the new signs until Zotero, with every window of Zotero Craft, is closed completely and started again. Synchronization and the real OpenAlex were not tried.

## 0.26.0 - 2026-12-29

Zotero Citation Tracker is now called **Zotero Craft**. It needs Zotero 10; Zotero 11 refuses it for now.

- **This one time it does not update by itself,** because to Zotero it is a new plugin. Remove **Zotero Citation Tracker** under
  **Tools > Plugins**, install `zotero-craft.xpi` and restart Zotero. It takes over your data, settings, OpenAlex key and Supabase sign-in.
  Only the place and the width of its column start anew. The new icon is five connected points.
- **If you synchronize with Supabase,** run the setup SQL of this version once in your project (**Settings > Copy Setup SQL**). It gives the
  tables the new name and keeps everything in them. Until then synchronization waits, and nothing is lost.
- **Signs in place of words.** The column in Zotero's list has an eye at its head and one sign for each state: a green bell with the number of
  unread citations, two turning arrows for a check in progress, an exclamation mark for a failed one. The same signs stand on the icons of
  the collections that you monitor.
- **One window for all papers.** Every entry shows its paper in the window you used last. **Settings > Window size** and **Theme** say how it opens
  and whether it is light or dark.
- **Results are easier to read:** authors, journal and date, and DOI each on a line, and the buttons **Official Page** and **OpenAlex** below them.
- A paper opens on **Unread** when it has unread citations. For a paper that you do not monitor the list says **Unmonitored**.
- Data from 0.21.0 or earlier is no longer taken over. If you still need it, install 0.25.0 first.

Validation: On 2026-12-28 and 29, with Zotero 10.0.11 and made-up papers in isolated profiles: 2,853 tests of the window, the settings and the store on
Windows 11, none failed, 2 not run; 296 of the synchronization, of which one failed beside other runs and passed twice alone; 54 of the server on
PostgreSQL 17, among them the renaming of the tables; the change from 0.25.0 in one Zotero, also killed at five moments; on Linux what CI runs.
Pictures of the running Zotero in the light and the dark tone were looked at by the user. Not tried: the change on a computer and in a Supabase
project with real data, a high-contrast theme of Windows, a second screen and macOS.

<!-- github-release-notes-end -->

### In detail

- Open a paper from Zotero to see **Unread** when it has unread citations, **All** otherwise. For a paper you don’t monitor,
  the list shows its title and **Unmonitored** until you choose a part.
- In both lists of results the authors, the date and journal together, and the DOI each have their own line.
- In Zotero's list the column now has an eye at its head instead of words; Zotero's menu of columns calls it **Monitor**. A green bell marks a paper with unread citations, with their number beside it, a gray outline
  one a paper without. New signs also stand for a check in progress, a failed one, a paper that waits for its first and one that OpenAlex does not have.
- The plugin is now called **Zotero Craft**; it was Zotero Citation Tracker. To Zotero it is a new plugin, so this one time it does not update by itself:
  remove **Zotero Citation Tracker** under **Tools > Plugins**, install Zotero Craft and restart Zotero. It takes over your data and settings, the OpenAlex key and
  the Supabase sign-in, and gives its folders the new name. Only the place and the width of its column start anew.
- If you synchronize with Supabase, run the setup SQL of this version once in your project (**Settings > Copy Setup SQL**). It gives the
  tables the new name and keeps everything in them. Until then, and with a computer that still has the former plugin, synchronization waits; nothing is lost.
  The project's address is now github.com/wangshang-one/zotero-craft (the old one leads there), and the installation file is called `zotero-craft.xpi`.
- **Settings > Theme** gives the plugin's window a theme of its own: Auto, as Zotero has it, Light or Dark. An open window changes at once. How often citations
  are checked is now set under the OpenAlex connection, and the group Window stands last.
- The plugin has a new icon: five connected points, white on black.
- The first part at the left edge of the window is now called **Papers**, with a sign of its own (Data has a new one too), as it holds a paper's citations and its references.
- The dots at the right of Zotero's collections are gone; the icon at the left says it instead, with the signs of the
  column with the eye. A folder stands for a collection that you monitor as a whole, also through one above it, a document for
  one where only papers inside are monitored. In its corner an eye means nothing new, a green bell unread citations, two
  turning arrows a check in progress, and an orange exclamation mark that the last check of a paper inside failed, so
  that new citations may be missing. Other icons stay Zotero's, also those of My Library and of groups, and all are
  Zotero's again when the plugin is off.
- In the menus the headings are bold, and a dot marks what is chosen. **Years** has no heading any more.
- Going back to a paper with more than 20 citations brings you to where you were in its list, not to the top.

Validation: On 2026-12-28 and 29, with Zotero 10.0.11 and made-up papers in isolated profiles: 2,853 tests of the window, the settings and the store on
Windows 11, none failed, 2 not run; 296 of the synchronization, of which one failed beside other runs and passed twice alone; 54 of the server on PostgreSQL 17, among them the
renaming of the tables; the change from 0.25.0 in one Zotero, also killed at five moments; on Linux what CI runs. A test for each fault that was found, seen to fail before
its repair. Pictures of the running Zotero in the light and the dark tone. Not tried: the change on a computer and in a Supabase project with real data, and a
high-contrast theme of Windows.

- **One window for all papers.** Every entry shows its paper in the window you used last; another one opens only when none is open, or by Open in New
  Window. **Settings > Window size** says how it opens on this computer: Auto, as you closed it last, 80%, 90% or 100% (maximized).

Validation: On 2026-12-28, with Zotero 10.0.11 on Windows 11 and made-up papers in isolated profiles: every way that opens a paper, with no, one and two
windows open, and each size on one screen. Not tried on a second screen. The whole suite, also on Linux, follows with the version.

- **The actions of a result have a line of their own**, last and at the left, in both lists. **Official Page** and **OpenAlex** are buttons with a
  sign each in place of the menu Open; in References the menu **Open in** opens the work in a list or a Map. Official Page opens the page of the DOI
  where the stored address is of no use. **Paper Info** is wider and opens in the middle of the content.

Validation: the rows and the card measured in a running Zotero in both languages and tones, in wide and narrow windows; the whole suite follows with the version.

- Collection marks return when you reopen the main window. Monitoring retries a failed lookup and read cards stay under Unread through library scans.
  Untitled citations show their ID. Map counts and DOI labels match the lists. Saving a key while testing the connection keeps the later key.

Validation: On 2026-12-28, with Zotero 10.0.11 and made-up data in isolated profiles: a test for each fault, seen to fail before the repair, and the
main window closed and opened again with 0.25.0 (marks gone) and with this version (marks there). Windows 11; Linux runs what CI runs.

- This version no longer takes over data from 0.21.0 or earlier. If you still need that data, install 0.25.0 first. It is the last version that can take it over.

Validation: On 2026-12-28, with Zotero 10.0.11 and made-up data in isolated profiles: the whole test suite on Windows 11, and on Linux what CI
runs, among them starts that are killed, refused access and lost files. Not tried on a computer with real data of 0.21.0 or earlier.

- The download is smaller. Removing the old synchronization code leaves your settings, data and synchronization as they were.

Validation: On 2026-12-27, with Zotero 10.0.11 on Windows 11 and made-up papers in isolated profiles: 2,753 tests of the
window, the settings and the store and 290 of the synchronization, none failed, 2 not run; 47 of the server and 77 of the removal of the old
tables; on Linux the 1,838 that CI runs. Each of the 206 names that went from the tests has its reason or the test that shows the same. A start with
the settings of the old synchronization, signed in and not, keeps the sign-in, asks no server and links nothing.

Acceptance after publishing (2026-12-29): Claude Opus 5.6 tried the published files in Zotero 10.0.11 on Windows, with made-up papers and a stand-in for
OpenAlex. 0.25.0 was removed and 0.26.0 installed through the Plugins window: 5 monitored papers, the monitored collection, 61 citation relationships, all read
marks, the settings and the OpenAlex key were the same after two restarts, and also when 0.26.0 was installed before 0.25.0 was removed. The change with a
sign-in to a made-up Supabase project, killed at five moments, passed with the published file too. A clean installation worked after a restart, and turning the
plugin off gave Zotero its own folder icons back. If 0.26.0 is installed while the Plugins window still shows the removal of the old plugin, it asks once more to
remove it; a restart is enough. Not tried: a real Supabase project, the real OpenAlex, real data and other systems.

## 0.25.0 - 2026-12-27

The window of Citation Tracker is designed anew. It needs Zotero 10; Zotero 11 refuses it for now.

- **A new look.** On Windows 11 the window is translucent and its cards, menus and the controls over a Map are frosted
  glass, in the light and the dark theme. Elsewhere, and when Windows reduces transparency or uses a contrast theme, its
  colours are opaque. The other windows of Zotero do not change.
- **The list on the left has two parts, All and Unread,** in every view, with **Check All** beside them. All was called
  Monitoring. The list can no longer be folded away. **Recent is gone:** the stored history of the papers you opened is deleted once. What you monitor, what is
  unread and what has been read from OpenAlex stay.
- **A rail at the left edge** shows how this computer's synchronization stands, and opens the settings. Its part Data is
  grey and comes in a later version.
- **A toolbar** takes the place of the menu View: choose **List** or **Map**, then **Citations** or **References**, and in the Map
  also **Both**. The filters, **Paper Info** and **Refresh** stand beside them. Paper Info shows what stood above the
  results, and has **Show in Collection**. After a read that stopped, **Continue** stands there in amber.
- **A result is one row** with its authors and how often it is cited; both appear with the next check of a paper. **Open** is
  a menu with the official page and OpenAlex.
- **Add to Library** stands on the card of a work with a DOI that none of your libraries has, in the Map and in Paper Info.
- **The Map** names its lights and its colour bar, and its controls stand together. The tooltip of **Lines** says which way the light travels.
- **The settings of the synchronization are in order:** first the account, then Manual or Automatic with **Synchronize Now**
  beside it, then one line that says how it stands.
- **The commands in Zotero's menu that open a paper need exactly one selected paper;** with several they are greyed.
- **With the keyboard you keep your place** when a read ends or stops.
- Fixed: a paper whose DOI changed says so and what to do; a window that is being closed does nothing more after the
  plugin has stopped.

Validation: On 2026-12-27, with Zotero 10.0.11 on Windows 11 and made-up papers in isolated profiles: 2,945 tests of the
window, the settings and the store and 290 of the synchronization, none failed, 2 not run (one of them a measurement of time); on Linux the 2,024 tests that CI runs. Pictures of the real window in both tones and
languages were looked at by the user. Not covered: the switches of Windows themselves, a contrast theme of Windows, Windows 10,
a remote session, a scaled screen, macOS and a look at the window on Linux. What was tested for each part stands in the changelog.

<!-- github-release-notes-end -->

### In detail

- **The Citation Tracker has a new look.** On Windows 11 the window lies on the translucent material
  of the system, in the light and the dark theme; elsewhere, and when Windows reduces transparency or
  uses a contrast theme, its colours are opaque. Teal marks what is selected and what a button does,
  the Map has no box around it any more, and the menus of the window are frosted as Zotero's are. The title bar shows the
  icon of the plugin and its name in every view, and the taskbar has a button for the window. The
  other windows of Zotero do not change.
  - **The list on the left has two parts, All and Unread,** in every view, with **Check All** beside them.
    All, which was called Monitoring, holds every monitored paper whose citations are confirmed, and
    its number is that of its rows. A paper with unread citations shows their number in green. Rows
    with a line below them take the place of the cards.
  - **Recent is gone,** and with it the history of the papers you opened and its two settings; the
    stored history is deleted once. What you monitor, what is unread and what has been read from OpenAlex stay.
    A work that is not monitored opens as before. While the open work has no row in the list, the foot
    of the list names it and says why: not monitored, not among the unread, or its citations are not
    confirmed, as after a change of its DOI.
  - **A rail stands at the left edge:** Citations, the open part; Data, which is greyed and comes in a
    later version; and at its foot whether this computer is synchronized, at work, waiting, needs you (also
    for papers in conflict), synchronized by hand only or off, and the settings. A press on the state opens the sync settings. Full
    view of the Map hides the rail.
  - **A toolbar over the content** has two switches, **List | Map** and **Citations | References |
    Both**, in place of the menu View, then the filters, and at its end **Paper Info** and Refresh, the
    one filled button. After a read that stopped it is an amber **Continue**, in the list and in a Map, with Refresh beside it, and the bar grows by no line for it at the usual width. In a narrow window it takes more
    lines and nothing is cut, and the content can be as narrow as 480 pixels.
  - **Paper Info** opens a card about the open work, the same as that of the star in a Map, now
    with the dates of its monitoring. After a change of the DOI it leaves out what belongs to the earlier work. The block about the paper above the results is gone, and Show in
    Collection has moved into the card. In full view of a Map the title of the star stands beside its controls.
  - **A result is one row** with its authors and how often it is cited; places and buttons stand below each other in all
    rows, and marking one as read or unread moves nothing. **Open** is a menu with the official page and OpenAlex, and in References with the
    four entries of the former More. Authors and count appear with the next check of a paper.
  - **The card of a work, Paper Info, the controls over a Map and the feet of the panes are frosted glass** on Windows 11: what lies
    below shows through blurred, and their text stays legible over the fullest Map. The card has no colored ring any more.
  - **Add to Library** stands in the card of a work that none of your libraries has, in the Map as in Paper Info. While it is added there, References shows it too, and the other way round.
  - **The Map says what its marks mean:** the lights for Unread and In Library, and a number in the middle of the colour bar.
    Which way the light travels stands in the tooltip of Lines alone; the sentence about it is gone from the Map.
    A read that stopped shows all that it had brought, and Fit View leaves room for the foot of the pane.
  - **The texts of the window say plainly what happens and what you can do,** in English and in Chinese, with one
    word for a thing everywhere: Map, Loaded Works, 14 of 90, Waiting for a computer that synchronizes later. Dates have no seconds.
  - **The settings of the synchronization are in order:** what concerns the account below its fields, then Manual or Automatic with
    Synchronize Now beside it, then one line that says how it stands, with the sign of the rail. Check Now stands beside its mode, too. What cannot be undone stands beside its
    button, and notes that belong in the setup guide are gone. The names of the fields stand at the left, and all fields begin at one edge.
  - A paper without any citation says so, instead of blaming a filter.
  - Fixed: an answer about a paper's availability that comes after the plugin was switched off asks and stores nothing any more.
  - **The controls over a Map** stand together on one surface, with signs beside Orbits, Lines and
    Years. In the Map of Both the captions of its two sides stand at one height below them and name a
    stopped read in amber. They, the legend and the years on the rings stay legible over lines and works.
  - **The foot of every pane** has one form, and what stopped stands there in amber. The last
    row of a list can be scrolled clear of what lasts there, and a foot that comes or goes moves nothing.
  - **With the keyboard you keep your place when a read ends or stops:** the focus goes from Pause or
    Cancel to Continue, Retry or Refresh, in a complete Map to the star, and to the chosen view where
    none of these can be used.
  - A paper whose DOI changed says so and what to do, instead of "This item or collection is no
    longer available"; the settings name papers in conflict as the rail does.
  - The list no longer slides in the first moments after a jump to a paper.
  - Fixed: a window that is being closed does nothing more after the plugin has stopped, and one that
    was still to open then does not.
  - **The list can no longer be folded away** and is at least 320 pixels wide. Where its head is
    narrow, Check All shows its sign alone, and with large type and long numbers it goes to a
    second line.
  - **The commands in Zotero's menu that open a paper need exactly one paper.** With several selected they
    are greyed and say **Select one paper**; before, the first one opened and the others went to Recent.
    They and View Unread Citations look again at what is selected when they run.
  - The tooltip of the column Citation Status says "1 unread citation" instead of "1 unread citations".

Validation: The new look (2026-12-27, Zotero 10.0.11 on Windows 11, made-up papers, isolated
profile): tests of the ground and its change to opaque colours while the window is open, of the two
preferences (two windows, switching off, values of the user, nothing in the profile), of Zotero's
main window and its menus, of contrast on light, dark and colourful wallpapers by calculation, of
forced colours, menus, title and icon, and the tests of the window around them. Pictures of the real
window with the list and the Map, dark and light, in English and Chinese, opaque and with open menus.
The list (2026-12-27, the same surroundings): tests that the five stored values of the history are
cleared once from a profile of 0.24.0 and nothing else; of an open work without a row, with each reason;
of a mark that changes a number while no row is built anew and scroll and focus stay; of several papers
selected in Zotero, when the menu shows and when the command runs; of the numbers and the foot after a
changed DOI, a lookup without a result and a deletion; of the narrowest width by dragging, keys, a
stored width and a small window; of the head with long numbers; of the constant room below the last row, with every reason in both languages and with larger type; of the
sizes with a wider font. Pictures of the real window with both parts, the foot for each reason, the
narrowest list and the Map.
The rail (2026-12-27, the same surroundings, no server): tests of each state of the synchronization with its
sign and word, changing in an open window, with papers in conflict, a sign-out after a server that did not
answer, a retry, and a state that cannot be read; of what a press opens; of Data by pointer, keys and name; of
full view, the widths, enlarged type, both languages and forced colours; of contrast, the focus ring and Tab in
both tones; of the first painted frame after a jump in the list. Pictures of the real window with
each state, the list and the Map.
The toolbar and the content (2026-12-27, the same surroundings, works of OpenAlex made up): tests that every view is
reached with its filters; of the lines of the toolbar and the columns of the results from 480 to 760 pixels, at two sizes of
type, in both languages and with a wider font; of Paper Info for each kind of open work, its place, keys, focus and what closes
it, after a changed DOI and with each source of its count; of marks that move nothing, with titles that wrap only while unread; of a read that was stopped; of forced colours; of lists stored without authors. Pictures of the
real window with the list, the Maps, the card, a stopped read, 480 and 620 pixels, large type and forced colours.
Over the Map (2026-12-27, the same surroundings): tests of the controls, captions and years at 480 pixels, with larger type,
a wider font, both languages and full view, with their contrast in both tones and in opaque colours; of the rows at the foot and the room
after the last result, with each error; of the focus after Pause, Cancel, Continue, Retry and a read that ends or fails, with the reader
elsewhere or in another window, while Check All runs, without the paper and by real presses of the mouse; of a window that ends while it
waits to open, opens, reads or shows something, in each view. Pictures of the real window with each Map, full view, a read at work and stopped, both cards, 480 and
620 pixels, large type and forced colours.
The details (2026-12-27, the same surroundings; the changed tests on Linux too): tests of the glass, its plates and its text over the brightest and the darkest crowd of works by
calculation; of the way on after a stopped read in the list, the Maps and full view; of the legend, the scale and Fit with and without a foot; of
adding from both cards; of the state in the settings, whose fields were measured in both languages; of the legend with its parts at one edge; of an availability answer after the plugin has stopped. Pictures of the real window
in both tones and languages.
Not covered: the switches of Windows themselves, a contrast theme of Windows, Windows 10, a remote session, a
scaled screen, macOS and a look at the window on Linux.

Acceptance after publishing (2026-12-27): Claude Opus 5.6 tested the published 0.25.0 in separate Zotero 10.0.11
profiles with a stand-in for OpenAlex. A clean installation and the updates from 0.24.0 and, in one step, from 0.21.0
through Check for Updates passed. The monitoring data stayed equal; the history of opened papers was deleted, as
announced. From 0.21.0, one paper of a group no longer in Zotero was left out and named in a message; the old files
stayed unchanged and the old synchronization address was not called. The new window was checked in English (light and
dark) and Chinese (light). Synchronization with an account and the real OpenAlex were not tested.

## 0.24.0 - 2026-12-27

A new Map shows the references and the citing works of a paper together, Citation Map and Reference Map
can have several planets, and the window no longer flickers when you mark a work. It needs Zotero 10; Zotero 11 refuses it for now.

**If the old data could not be taken over by 0.22.0 or 0.23.0:** after **Cancel** this version tries again
at its first start and leaves out only what the first point names. Should it still ask, choose
**Cancel** again: nothing is changed, and a later version can try once more. After **Start Without** the
old files are not offered again; what your other computers have synchronized comes back when you
link the computer.

- **The update from 0.21.0 no longer stops at one record that it cannot place.** It takes over
  everything that is certain and leaves out the rest: records of this computer in a group that
  Zotero no longer has under the old number, decisions that only a backup of a much older version
  holds, citation histories without a Zotero item, and the histories of a paper that belongs to two
  different works at OpenAlex (such a paper keeps its monitoring setting and begins anew: what its
  next successful check finds counts as known and does not remind you). One
  message after the update says how many were left out and why, and names the file that lists each
  of them. The old files are not changed and keep these records.
- **The plugin starts again after a sign-in to Zotero when a paper has two citation lists.** When a
  paper had a list of this computer and one of your account, of different works at OpenAlex, the
  plugin did not start any more once Zotero was signed in, also in 0.22.0 and 0.23.0. Now it uses
  the list of your account, keeps the other one in its data without showing it, takes the newer
  decision about monitoring, and tells you once which papers these are. Known limits: there is no
  way yet to see the kept list, and when the two works come from a DOI that you corrected in
  Zotero, the paper has no list in the Citations Center until that is solved for every paper
  whose DOI changed.
- **A click on the notice of new citations opens them.** The Citation Tracker opens the first
  paper of the notice on its unread citations, with the other papers in the list on the left. The
  notice says so, and nothing is marked as read by it. A right click only closes the notice, and
  without a click it goes by itself, as before. Every notice of the plugin now has round corners
  and a thin edge.
- **One Map shows the references and the citing works of a paper together.** Citation & Reference
  Map in View has the works that the paper cites on the left and those that cite it on the right, in
  Orbits and in Clusters, each side with a heading and its number. The lines of the paper to its
  references are orange and those to its citing works blue, with arrows and with light. A work in
  both lists stands on the left with both lines. This Map reads one level and has no planets; when one
  list fails, the other one goes on.
- **Pause and Continue in the footer of a Map keep the keyboard's focus.** After Pause it is on
  Continue, and there it stays while the read goes on and when it fails again. When everything is
  read it goes to the star.
- **The card of the star offers Continue for its own read,** as the cards of the other works do, when
  that read was paused, failed or stopped short.
- **The unread entry of the item menu always shows the unread citations.** A window of the paper
  that was open on its references or on a Map stayed there.
- **The card of a work in the Map says what its buttons do.** A line, Library,
  names the places of the work in your library or says Not in Library;
  Show in Library, Official Page and OpenAlex always stand in this order, each with its symbol
  before its name, and one that leads nowhere is greyed. Three buttons, Star, Planet and Moon,
  show the position of the work in the Map, and a click on another one moves it there. Each has a
  symbol of the centre and two orbits with its own place in orange, and a tooltip says what it does.
- **Citation Map and Reference Map have one star and as many planets as you like.** They replace the First, Second and Third
  Core, which had to follow one another. The star is the paper that the Map is drawn around; any other
  work, in any layer of Citation Map and Reference Map, can be a planet and then also shows
  the works around itself. Each goes by itself when you make it a moon again, and the others stay. Make another work the star and later the first
  one again: its Map has its planets still. The star has four ticks, a planet two, and
  the numbers are gone.
- **The reads of a Map end and say how far they came.** Level goes up to 3 in
  Citation Map and Reference Map. The works with the most lines are read first, and after 200 requests to OpenAlex a run stops; the footer says how many
  sources are pending and offers Continue, and says nothing once everything is read. The one
  Continue there goes on after every read that stopped or failed, also when the work is hidden or
  there is no Map yet, and Refresh Map can be pressed whenever no read runs.
- **The years on the rings of a Map can be hidden.** The menu Years in the corner, after Lines, has
  Show and Hide. The rings and the works stay where they are, and the choice holds for all Maps and
  is remembered on this computer.
- **The overview of a large Map shows the works that the others share.** Of more than 200 works it
  draws your own choices with their neighbours and then those with the most lines, no longer an
  even sample over the years. The footer counts what Year and the chosen list let through.
- **A script removes the old synchronization tables** from your Supabase project
  (`supabase/sync/old-tables-remove.sql`). It first compares what is monitored and every known
  citation in them with the new tables, and changes nothing when something is missing there. The
  read and unread decisions of the old tables stay in one small table for the owner of the
  project. The [guide](doc/guides/SUPABASE_SYNC_SETUP.md) says how to run it.
- **The marks of the collections stay when a paper changes.** Adding, editing, filing or deleting
  a paper no longer turns every mark in the left pane into the slashed circle for a moment; only the
  numbers that change are drawn again. An open list and the Map in the Citations Center keep
  their marks and actions, too.
- **Mark as Read and Mark as Unread no longer make the window flicker.** Only the card you click, the
  numbers and the row of its paper change; the other cards and buttons stay as they are, and you
  can mark several works one after the other, also while a synchronization runs. "Updating…"
  appears only when it takes longer than a second, and moves nothing.

Validation: The whole version (2026-12-26, Zotero 10.0.11 on Windows, made-up papers): lint, the build
with its check of the bundle and all tests side by side passed: 2,803 of the store and of the default
suite, 2 left out by design, among them the group with real windows (42); 290 of the synchronization
with a real server on this computer, 47 of the server and 77 of the script for the old tables. The user has
accepted the pictures. What was looked at for each part, and what was not, follows.

Validation: An update that leaves records out, and the sign-in with two lists (2026-12-26, Zotero
10.0.11 on Windows, without a window). The counts are the runner's, which counts the loading of
each test file as one: the conversion and its comparison (59), the import with them (108), the
update from the files that the real 0.21.0 wrote (118), the message about what was left out (4),
the move of two lists in the store, its log and its recovery (28), the start after the sign-in
(20), and all other tests of the store and of the start around them passed: 1,628 in all, 2 left
out by design; of the synchronization the two lists with a real server (5) and its neighbours
(19). Lint and both type checks passed. Not
covered: either message on the screen in either language, macOS and Linux, and an update of a
real profile.

Validation: The click on the notice (2026-12-26, Zotero 10.0.11 on Windows, without a visible
window): tests with made-up papers for one and three papers, deleted ones, windows that are open
already on the citations, the references or a Map (also from the item menu), the other buttons,
the time, a double click and an opening that fails, and pictures of the notice in the light and
the dark theme, in English and Chinese, with its round corners before a light and a dark window.
Not covered: which window is in front after a click on a real desktop, a scaled screen, macOS and
Linux.

Validation: The Map with its star and planets, and the card of a work (2026-12-26): 203 tests of the
Map and of the Center's windows passed in an isolated Zotero 10 on Windows, without a window on the
screen and with made-up papers: the planets, the order of the reads and their end after 200
requests, how a read that was paused or failed goes on, the overview, the marks, the menu Years, and
the card with every change of position by the pointer and by the keyboard, in a narrow card and with
the colours of a contrast theme by Zotero's own switch for them. Pictures of the card in each
position, of a Map with three planets and of the rings with and without their years were looked at in
the light or the dark theme, in English and Chinese. Not covered: a large Map read from OpenAlex itself,
a contrast theme of Windows itself, a screen reader, macOS and Linux.

Validation: The Map with references and citing works, and Continue on the card of the star and in the
footer (2026-12-26): 419 tests of the Map, of the Center's windows and of their footers passed in an
isolated Zotero 10 on Windows, without a window on the screen and with made-up papers: the order of
the reads, a list that fails, is paused, is empty or is missing, Refresh, late answers, works in both
lists, the places in both layouts and after a drag, the colours, also with Zotero's own switch for a
contrast theme, 3,000 works, the menus, the card, a larger text size, and the focus with real keys. Each of 48
faults put into the code on purpose made a test of its rule fail. Pictures were looked at: both layouts,
with arrows and with light, in the dark theme, Orbits in the light theme, in Chinese and English, several
hundred works, a narrow window, the card and a failed side. Not covered: lists read from OpenAlex
itself, a contrast theme of Windows itself, a screen reader, macOS and Linux.

Validation: 77 tests of the script on PostgreSQL 17.12 with the roles and rights of a Supabase
project, among them 400 papers with 100,000 citations, refusals for everything that is missing,
and the new synchronization before and after. On 2026-12-26 it also ran on a copy of the user's
project, restored on a computer: nothing was missing in the new tables, no kept decision was
lost or changed, and the copy brought the old tables back. All tests of the store and the
default suite passed. The user then ran it in Supabase's SQL editor, with the same numbers.

Validation of the marks of the collections: in Zotero's own collection tree, without a window
on the screen, each change of the rows was looked at while items were added, edited, filed, put
into the bin, restored and deleted with Zotero's commands: no row showed the slashed circle, and
the library index was the one that a scan gives. With a made-up library of 3,000 papers the new
numbers stood 23 to 35 ms after Zotero's notice, before 152 to 308 ms with the slashed circle
meanwhile. Not covered: collections that are moved, renamed or deleted still show the slashed
circle while the libraries are read.

Validation of the marks without flicker: in Zotero without a window on the screen, with a made-up
store of 290 papers, 161 of them with unread citations. For one mark, every change of the window and
the position of its parts at each frame were looked at from the click to the end. No card went with
two and four clicks in quick succession and with marks that arrive from the synchronization
meanwhile; a failed write, a failed read and a store that stops say so. "Updating" lasted 45 to 150 ms for
one mark, and up to 304 ms with a batch of 100 or 600 changes beside it. Not covered: how it looks on a
screen, and what a screen reader says.

Acceptance after publishing (2026-12-27): in Zotero 10.0.11 on Windows, with new profiles, made-up
papers and a stand-in for OpenAlex, the published 0.24.0 was installed cleanly and worked after a
restart, without an error of the plugin in the log. A Zotero with the published 0.23.0 installed it
through **Check for Updates** without a restart: 5 monitored papers, the monitored collection, 54
citation relationships and all read marks stayed the same. Data of 0.21.0 with a paper in a group that
Zotero no longer has, which 0.23.0 had refused, was taken over except for that paper; the message named
the file that lists it, and the old files were unchanged. A click on the notice opened the new
citations, and adding, editing, filing and deleting an item changed no mark of a collection. The windows
were operated by script without a screen. Not covered: OpenAlex itself, synchronization, Chinese, the light theme,
other systems.

## 0.23.0 - 2026-12-26

What stood out in the first hours with 0.22.0 is put right. It needs Zotero 10; Zotero 11 refuses it
for now.

- **Citation Status shows which paper is being checked.** Only a paper being checked has the turning
  arrow, and its new number stands as soon as its own check is done, also with Check All in the Citations
  Center. The other papers and the collections keep their values without a mark.
- **The notice of new citations is readable again.** It has no white strips on Windows, follows
  Zotero's light or dark theme, has the icon of the plugin, and says in one line how many new
  citations there are in how many papers.
- **The row of a library has its mark again.** My Library and each group show the unread
  citations of all their monitored papers, also of those in no collection. The mark was missing
  in 0.22.0.
- **The moving light of the Map** goes on while you move the canvas or drag a work; on the lines
  of the dragged work it follows the line. Drawing the light also takes about half the time in a
  large Map.
- **MCP Access in the settings shows the actual state.** It no longer stays at "unavailable" and
  "Checking…".
- **The tooltips of Mark as Read and Mark as Unread** say that the mark counts for every paper
  that the work cites, and that it also reaches your other computers when the synchronization
  runs.

**Known problem with an update from 0.21.0 or earlier.** If the old data has a record of a library
that Zotero no longer has (a group that you left, for example), the new version takes nothing over
and says so. Choose **Cancel**: nothing is changed, the plugin stays off and asks again at each start,
and a later version may be able to take the data over. This is being worked on. Do not choose
**Start Without** if you want to keep that data: the old files stay on the disk, but they are not
offered again, and what only this computer had no longer appears.

Validation: What the user saw in the first hours with 0.22.0 (2026-12-26, Zotero 10.0.11 on
Windows): lint, the build with its check of the bundle, and all tests side by side passed: 1,845
of the store and of the default suite, 2 left out by design, and the group with real windows
(36, one of them again after a run in which its window did not get the
focus). Looked at in an isolated Zotero with made-up papers, in the light and the dark theme:
the list during a check, the notice at 100 and 150 %, the settings group, the row of a library,
and the light while a Map of 200 works is dragged. On a Map of 200 works about one frame in six is late
while the canvas is moved, before one in sixteen; with 60 works none is. Not covered: macOS and
Linux for the notice, and the Chinese texts on the screen. The user has accepted the pictures of the
list, the notice and the moving light.

Acceptance after publishing (2026-12-26): in Zotero 10.0.11 on Windows, with new profiles,
made-up papers and a stand-in for OpenAlex, the published 0.23.0 was installed cleanly and worked after a
restart, without an error of the plugin in the log. A Zotero with the published 0.22.0 found it through
**Check for Updates** and installed it without a restart: 6 monitored papers, the monitored
collection, 68 citation relationships and all read marks were the same as before, and My Library
had its mark again. During checks of six papers only the paper being checked had the turning
arrow, and its number stood when its own check was done. The notice, the Map's light, real
OpenAlex, synchronization and other systems were not checked here.

## 0.22.0 - 2026-12-26

A new store for the data and a new synchronization. It needs Zotero 10; the package now says so
itself, so an older Zotero keeps the version it has. Zotero 11 refuses it for now.

**If you synchronize, read this first.** After the update no computer goes on synchronizing by
itself. Each one takes over its own data, asks to start the synchronization and stays unlinked
until you do; the old tables in your Supabase project stay as they are. Best synchronize all
computers one last time before the update, run the setup SQL in your project, update, look
whether everything is there, and then link one computer after the other:
[the steps](https://github.com/wangshang-one/zotero-craft/blob/v0.25.0/doc/guides/SUPABASE_SYNC_SETUP.md#update-from-0210).
If the update is there already, go on with the setup SQL, and keep the old tables: only they
have what a computer that is away, retired or lost has left there, and the steps say how to
take it in. Without synchronization there is nothing to do.

- **A new store for the data of the plugin.** Monitored papers, citations and what you have
  read are kept in a database in the Zotero data directory, no longer in files that are written
  anew as a whole with every change, and the limit of 32 MiB is gone. The first start takes
  the old data over and leaves the old files as they are. If it cannot, it asks: **Cancel**
  changes nothing. Once the data is taken over, do not go back to an earlier version.
- **What you have read counts everywhere.** A work marked as read is read in the list of every
  paper that it cites, also where it is found later, and a preprint and its article count as
  one. **Mark as Unread** stays available after a restart. Some works that you had read are
  shown as unread once more, because the old data does not say what you have clicked.
- **A new synchronization** (optional, as before with a Supabase project of your own). Only what
  has changed is sent, and it reaches the other computers within seconds. A new computer gets
  everything after signing in. The computers share their citation checks. The title, first
  author, date, source and DOI of citing works are now in your project too. The settings say in
  one line what to do and have the button **Copy Setup SQL**; the list of devices, the cleaning
  of retired ones, the statistics of the data and the choice of a frequency are gone.
- **The controls of the Maps.** One menu says which works are shown (**All Citations** or
  **All References**, **Unread Citations**, **In Library**, **Not in Library**), each with
  its number, in place of the switch and the Filter. **Lines** has the groups **Motion**,
  **Style** and **Color**, and the colour now also tints the arrows. The layout has a menu of
  its own, **Orbits** or **Clusters**, in place of the button Arrange by Citations. What you
  had chosen for the lines, the layout and In Library is kept.
- **Automatic checks go on after a time without a network.** An automatic check that cannot
  connect to OpenAlex now stops and is repeated by itself. Until now each paper that was due
  was asked for in turn and marked as needing you, and with such a mark, or that of another
  failure of a single paper, the automatic checks could stay off, without a word, when Zotero
  was next started a day or more later. Papers that are marked already keep their mark:
  press **Check Now** in the settings once after the update.
- **When OpenAlex asks to wait,** a check ends and says so, and an automatic one is repeated
  later. Until now it could stay under way for as long as OpenAlex asked.
- **An expired or revoked sign-in of the synchronization** now says that you have to sign in
  again. Until now the synchronization stopped and said only that the service had rejected
  the request, and the useless sign-in was kept.
- **Automatic synchronization over Realtime** no longer misses a change of another computer
  that comes just after connecting, and a connection that drops again and again is made
  anew after 5 seconds, then 15, 60 and 300, not every second.
- **The debug output of Zotero** no longer holds what the synchronization sends. Until now,
  with debug output switched on in Zotero, it held the e-mail address, the token that keeps
  a computer signed in, and the start of the synchronized marks; of a password only the part
  after a quotation mark in it. Whoever has passed such an output on should change the
  password in Supabase, which
  [ends the open sign-ins](https://supabase.com/docs/guides/auth/sessions).
- **The settings page** says that there was no citation check yet, until now nothing stood
  there, and in English the button **Check Connection** no longer reaches past the fields.
- For developers: every build has the new store, `npm run build:store` is gone, and a build
  for users without the store or with another setup SQL is refused. The release also runs the
  tests of the store before it publishes.
- For developers: `npm run measure:hosted` measures the new synchronization on an empty
  Supabase project
  ([steps](https://github.com/wangshang-one/zotero-citation-tracker/blob/main/doc/guides/DEVELOPMENT.md#the-synchronization-on-a-real-supabase-project)). In
  its server file the pushes of a second account no longer slow down with every row, and
  the comparison of the two sides may take 60 seconds; one that the server cancels anyway
  is made later and is no failure of the synchronization.
- For developers: the new local store waits up to 15
  seconds for a slow or busy disk before an opening or a write fails, until now 1.5 seconds.
  That another program holds its file is still told after 1.5 seconds. A failure while it is
  opened is told in a message that says what to do, until now only in the error log, and rows
  of a kind that only a later version knows are refused, not skipped.

Validation: Release 0.22.0 (2026-12-26, Zotero 10.0.11): on the commit before this one CI
passed lint, the build, the default suite and the tests of the new store. On Windows, before
that commit, 1,823 tests of the store and of the shared groups of the default suite and 285 of
the synchronization against a local PostgreSQL passed. Lint, typecheck and the production build
passed again on the release files. The two computers of the author have worked with the same
scripts since 2026-12-25: the old data was taken over without a question, both are linked, a
read mark travels at once, and a check of all 291 papers ended without an error. Not covered:
macOS, a clean installation of the published file, and the way of the guide to take in what
only the old tables hold.

<!-- github-release-notes-end -->

Acceptance after publishing (2026-12-26): the files that GitHub offers were downloaded without
signing in. The hash of the installation file, its address, the add-on ID and the range 9.999
to 10.0.\* agree with the update manifest, and the file passes the check of the production
bundle. In Zotero 10.0.11 on Windows, with new profiles, made-up papers and a stand-in for
OpenAlex, it was installed cleanly, also without a Zotero account: Citation Status, the marks of
the collections, the Citations Center and the context menus of papers and collections work, also
after a restart, without an error of the plugin in the log. A Zotero with the published 0.21.0
found 0.22.0 through **Check for Updates** and installed it from GitHub without a restart; the
monitored papers and collections, the citations and all read marks were the same as before, and
a restart did not take the old data over again. Found: the row of the library no longer has the
mark that 0.21.0 showed there; the next version brings it back. Not checked: the real OpenAlex
and a synchronization with the published file, the update by Zotero's own timer or at a
restart, and other systems.

The results of the single changes, the newest first:

Validation: The switch to the new store (2026-12-26, Zotero 10.0.11 on Windows): the scripts
of the build equal those of the package that the author's two computers have used since
2026-12-25, apart from the version, the build time, the paths of the modules in comments and
labels, and the text of the npm scripts; there the old data was taken over without a
question, both computers are linked, and a read mark travels at once. An installed update from
0.21.0 lost nothing in ten cases on generated data. The tests of the store and the shared
groups of the default suite passed, and
`test/trackerStore/productionBundle.mjs` shows that a build without the store, without the
setup SQL or with another one is refused. Not covered: macOS, a clean installation of the
published file, the way of the guide with an empty Zotero, and the release workflow with its
new steps, which runs first with the release.

Validation: `test/supabaseSession.test.ts` gives the answers of Supabase to a sign-in that
has expired, was used or was revoked, and to a wrong password, through real requests to an
address on this computer; they are written after the source of its service, not recorded.
Without the change these cases fail. A 409, 429 or 503 keeps the sign-in. Another case
there reads Zotero's own debug output during real requests; without the change it holds the
bodies of a sign-in, a renewal and a push. Keys and answers were not in it before either.
`test/openalex.test.ts` takes the errors of real requests (a refused connection,
no answer in time, a refusal with a status, 429 and 503 with a time to wait),
`test/automaticCheckRecovery.test.ts` the start with a kept failure. Without the change the
refused connection, the refusal, both times to wait and the start with a failure of one paper
fail.
`test/realtimeChannel.test.ts` lets a made-up Realtime service, below the real library, take
its time before it listens to the table and drop every connection. Without the change the
client is connected too early and connects 31 times in half a minute.
The measurement ran on a real, empty Supabase project on 2026-12-25 with 640,000
relationships: both computers held the same 1,123,730 rows, all 50 notices arrived (half of
them within 0.7 s, the last after 1.6 s), and so did those of changes 0, 1, 3 and 10 s after
connecting, after 65 minutes without a change, and after a break of the connection; the
answers to the sign-ins were those of the tests. The server cancelled the first comparison
of the two sides. The longer time for it was made after that run and is shown only here,
against PostgreSQL 17 and PostgREST (`npm run test:server`, `npm run test:sync -- probe`).
A case of
`npm run test:server` counts the rows that a push of a second account reads: up to 50,110 for
10 before, at most 100 now.
`test/trackerStore/runtime.test.ts`, `test/preferenceTrackerSyncController.test.ts` and
`test/trackerSyncSettings.test.ts` hold what the messages and the settings page say in each
state; both languages were looked at in Zotero 10.0.11 on 2026-12-25, in the light theme.

Validation: `test/trackerStoreInternals.test.ts` holds the database of the local store with a
real lock of another connection for 3 seconds: at the switch to WAL, at the first write of an
opening and at a write of the running store. Without the change these cases fail. A lock that
is never released ends the write after 15 seconds and loses nothing. Not covered: a disk that
is really slow. `test/trackerStore/runtime.test.ts` breaks an opening after its checks: the
message names the cause, and the next start opens; `test/trackerStore.test.ts` gives the store
a batch with an unknown kind, which changes neither rows nor cursor. Without the change both
fail.

Validation: The menus of the Maps were used in the isolated Zotero 10.0.11 of the tests, in
both Maps, the menu of the layout and **Lines** also with the keyboard, and looked at in both
themes in windows 1,300px wide and wider. Not covered: macOS, and a screen reader.

## 0.21.0 - 2026-12-24

The first version from the public repository. From here on Zotero updates the plugin by
itself. It needs Zotero 10.

- **Maps.** Light travels along the lines from the cited work to the work that cites it;
  the **Lines** menu in the corner offers a comet, a light point or arrows. The switch
  **In Library | All** shows only the works that you have saved, each in its place.
  **Arrange by Citations** puts works that cite each other together. Unread works glow
  less and breathe more visibly.
- **Item list and collections.** Unread numbers are plain text in Zotero's own font and
  size, and the other states have one family of symbols. A solid dot in the collections
  marks unread citations. Colours follow a selected row.
- **Citations Center and sidebar.** Text follows Zotero's font size. Selectors, buttons and
  scrollbars are Zotero's own. A filter begins at the top of its list, and updates in the
  background no longer move the list that you are reading. Buttons whose fill was missing
  in the light theme of Zotero 10 show it again.
- **Checks.** Monitored papers of a group library that was not opened since the start of
  Zotero are checked and counted. Replacing the OpenAlex key no longer leaves a failure at
  a paper.
- **Notifications** on Windows no longer take the focus from the window in which you are
  typing.
- **Synchronization** (optional, off until you set up a Supabase project of your own). A
  sync that the service asks to wait ends at once and is repeated, and no longer stands
  still. The settings tell more exactly why cleaning up retired devices did not work, and
  the device list leaves those devices out.
- **Reading by other programs.** With the companion plugin and your consent, an assistant
  can read the state of the tracker through an MCP server. It changes nothing.
- The licences of the included packages come with the installation file.
- For developers: the new local store and its synchronization are in the source, and no
  build for users switches them on.

Validation: Release 0.21.0 (2026-12-24, Zotero 10.0.11): on the commit before this one
CI passed lint, the build and all 1,397 tests of the default suite.
Lint, typecheck and the production build passed again on the release files; the
installation file and the update manifest name this version, and both licence files are
in it. The parts were tested when they were made, as told below. Not covered: macOS, two
real devices on one account, and an update by Zotero itself, which this version is the
first to allow.

<!-- github-release-notes-end -->

Acceptance after publishing (2026-12-24): the
[release](https://github.com/wangshang-one/zotero-citation-tracker/releases/tag/v0.21.0) was
checked signed out: it is the latest one, the installation file has the hash that the update
manifest names, and the manifest names 0.21.0 for Zotero up to 10.0.\*. Zotero's own **Check for
Updates** then replaced an installed earlier version by 0.21.0 on one computer of the user. Not
run: a clean installation of the published file, and a look at the indicators, the Citations
Center and the context menus after the update.

The notes and results of the single changes, the newest first:

- When the sync service asks to wait (it answers "too many requests" or "unavailable"),
  the request now ends at once and the automatic sync repeats it by its own steps.
  Before, Zotero itself repeated it in the background for as long as the service asked,
  and the sync stood still meanwhile. A request that fails without an answer is now
  told as a missing connection.
- For developers: the synchronization client of the new store
  (`src/modules/trackerStore/sync.ts`) and its tests against the real server functions,
  `npm run test:sync`. Nothing in the plugin uses it yet.

Validation: Client cycle of the synchronization (2026-12-24, working tree on `b08984a`,
Zotero 10.0.11 on Windows, PostgreSQL 17 and PostgREST 16.8): `npm run test:sync`,
`npm run test:server` and all Zotero tests. Three cases failed with many Zoteros at a time and
passed when their files ran again alone. Not covered: a hosted Supabase project.

- On Windows, a notification of the plugin (new citations, a finished check, a problem
  with OpenAlex, monitoring) no longer takes the focus from the window in which you are
  typing. It did so whenever Zotero was in front.
- For developers: `npm run test:parallel` runs the default suite and
  `test:tracker-store` in many Zoteros at a time, almost without windows.

Validation: Notifications and parallel tests (2026-12-23, working tree on `821079d`,
Zotero 10.0.11 on Windows): the default suite and `test:tracker-store` with
`npm run test:parallel`. A case that watches the focus while a notification opens, shows
and closes failed before the change. Not measured: macOS and Linux desktops.

- For developers: the new store and its server have what the synchronization client
  needs (pages of the state, joining again, moving the cursor past own rows). Nothing in
  the plugin uses it yet. In builds with the new store, a refresh that fails before the
  list is shown now keeps its message.

Validation: Client needs of the synchronization (2026-12-23, working tree on `e089769`):
the default suite and the groups of `test:tracker-store` on Zotero 10.0.11, and
`npm run test:server` on PostgreSQL 17. Not covered: a hosted Supabase project.

- For developers: the server side of the new synchronization
  (`supabase/sync/citation_tracker_sync.sql`) and its tests on a local PostgreSQL,
  `npm run test:server`. Nothing in the plugin uses it yet, and it is not deployed.

Validation: Synchronization server (2026-12-23, working tree on `3c1ea14`, PostgreSQL
17.10 on Windows): `npm run test:server` passed 38 cases; lint, typecheck and both builds
passed, and so did 2,099 tests of the default suite and of the groups of
`test:tracker-store` (Zotero 10.0.11). Loading 640,000 relationships took a median of
0.42 s per push of 5,000. Not covered: a hosted Supabase project.

- For developers: a test run fails when one of its test files does not load, and names
  the file. Before, it reported success, and `citationCenterView.test.ts` had not run
  for some time.

Validation: Test files that do not load (2026-12-23, `81686d8`, Zotero 10.0.11 on
Windows): a run with the file that did not load failed and named it; after the repair
lint, typecheck, both builds, 1,380 tests of the default suite and 700 of the 17 groups
of `test:tracker-store` passed.

- A new button in the corner of the Map, **Arrange by Citations**, puts works that
  cite each other together, whatever their year, so that the groups around a paper
  show. Press it again to bring the year rings back. The choice holds for both Maps
  and is remembered; each arrangement keeps the works where you dragged them and its
  own view.
- The name of a work that a screen reader speaks in the Map includes its year.
- The Fullscreen button of the Map shows its fill while it is pressed. In the light
  theme its symbol was white on white.

Validation: Arrange by Citations in the Map (2026-12-23, working tree on `e34c839`,
Zotero 10.0.11 on Windows): lint and typecheck passed, and so did the 200 regressions of
the 14 affected test files and the groups `runtimeGenerationMatrix` and `runtimeUi` of
`test:tracker-store`. The Center
window was looked at in the dark and the light theme, 1,300 px wide, with Maps of 20 and
of 200 fixture works; placing 200 works with 2,000 lines took 26 to 41 ms. Not covered: a
real library, a screen reader, forced colours, macOS.

- Both Maps have the switch **In Library | All** before the filter. In Library shows
  the paper and the works around it that are saved in any of your libraries, every
  work in its place; each side says how many works it has at the current Level and
  Year. The choice is remembered, and each side keeps its own view of the Map. The
  card of a work whose connecting works are hidden names how it was reached. The
  filter no longer has In Library, and its counts follow the switch.
- Until your libraries have been read for the first time, In Library says how many
  works are not checked yet. Before, the filter In Library could show every work
  then. A later check keeps what the Map shows until it ends.
- Pressed buttons, the read buttons of citation cards and buttons that ask for
  attention show their fill again. In Zotero 10 the platform's own button
  background covered it, which left white text on white in the light theme.
- In a window too narrow for the buttons above a Map or list, the Map or list is no
  longer cut off at its right. The menus in the button row shorten first.

Validation: In Library | All in the Map (2026-12-23, working tree on `331fe5b`, Zotero
10.0.11 on Windows): lint, typecheck and both builds passed, and so did the default test
suite and the groups of `test:tracker-store`.
The Center window was looked at in the dark and the light theme, 1,300 px wide and at
the narrowest width without sideways scrolling, with a Map of 20 fixture works. Not
covered: a real library, forced colours, macOS.

- In both Maps light travels along the lines from the cited work to the work that
  cites it, in place of arrowheads. The new **Lines** menu in the corner of the Map
  offers a comet or a light point, each in aurora or ice colours, and **Arrows**; the
  choice is remembered. With reduced motion or forced colours the Map shows arrows.
- Unread works in the Map have a smaller glow and breathe more visibly, each in its
  own time. The atmosphere of an unread work that you hold lies clear outside it.

Validation: Moving light in the Map (2026-12-23, working tree on `2169f09`, Zotero
10.0.11 on Windows): lint, typecheck and production build passed, and so did the 139
regressions of the eleven affected test files and the groups of `test:tracker-store`. The Center window
was looked at in the dark and the light theme with a Map of 20 fixture works. In trials of
four seconds each with 200 works and 2,000 lines, made before the last corrections, the
longest gap between frames was 83 ms in playback (arrows 67 ms), 200 ms in zoom (500 ms)
and 100 ms in selection (417 ms). Not covered: forced colours by eye, macOS.

- Load the items of a group library before deciding which of its papers are
  monitored. A monitored paper in a group that was not opened since the start of
  Zotero is no longer left out of checks, counts and badges.
- When monitoring of selected papers stops, the message says how many of them stay
  monitored through a collection.
- A request that fails after its OpenAlex key was replaced no longer records a
  failure or a missing work for the paper.
- The lists, automatic checks, Map and read interface can run on the new local
  tracker store. Every build for users keeps the present storage: the store is on
  only in `npm run test:tracker-store` and `npm run build:store`.

Validation: Local tracker store, stage 1, package 3 (2026-12-23, Zotero 10.0.11 on
Windows): lint, typecheck, production and store builds passed; 1,321 regressions of
the default suite and 682 of the 17 groups of `test:tracker-store` passed. On a
private copy of the user's state (23,015 relationships) the lists were current 60 ms
after the first start with the import and within 0.1 s of the plugin at three later
starts. With 640,000 and 1,500,000 synthetic relationships the largest pauses of the
views equal those with 23,000. A real restart with an unopened group library showed
its papers without opening it. Not covered: macOS, themes, and use of the store in a
build for users.

- Report whether **Clean Retired Device Data** stopped during sync or failed
  during the hosted maintenance request. A running sync prompts the user to
  wait and try again. Migration guidance appears only for a missing RPC.
- Hide retired installations from **Device List**. Supabase keeps their
  registry rows as audit history and to block future writes from those identities.

Validation: Hosted-sync settings with option A (`zct-sync-settings-1`, local changes from
`d8b05c1`): source and test typechecks, production build and changed-file lint
passed. The documentation check reports the existing missing `.scaffold`
targets. Added maintenance status (`test/preferenceHostedSyncController.test.ts` at e536656),
orchestration (`test/syncStorageMaintenance.test.ts` at e536656) and
device presentation (`test/preferenceDevicePresentation.test.ts` at e536656) regressions.
The lead's Zotero run before the localization test fix passed 876 and failed
five maintenance status cases because `addon` was undefined in the test
runner. The cases now supply a test localizer. The Zotero rerun and desktop
review remain with the lead.

Validation: Final source submission (2026-11-10, full working tree since
4cb37b0): 873 native regressions and 6 Node probes passed; final build,
source/test typechecks, lint and documentation checks passed. Evidence:
.scaffold/logs/test-final-submission.log and lint-final-submission.log.
Physical macOS/theme acceptance and real two-device synchronization remain
untested. No version bump or release. Local export: zotero-citation-tracker_11101618.xpi; SHA-256:
bd9ddc1808e5eb037ad30e9cb798cf84cb0e7a83726af221aebd588c2cd16e8b.

- Use native thin scrollbars with Zotero theme colors, matching the Windows
  item-information pane rather than the wider collections list. Matching
  toolbar/footer/Map gutters remain aligned; no custom opacity is applied.

Validation: Thin native scrollbar revision (2026-11-10): build and source/test
typechecks passed. Source checked against installed Windows overlay.css
(.zotero-view-item uses thin) and Zotero theme color variables. Native suite
not rerun for this width-only CSS revision; desktop/macOS appearance remains
to be reviewed. Export: zotero-citation-tracker_11101613.xpi; SHA-256:
8ddfc284ad8b456f63355dfc6373eec0bf8744a300b2703191af888aabae747b.

- Reset citation list scrolling to the top on explicit filter choices, including
  reselecting a filter. Passive updates and Load More retain reading position.

Validation: Filter scrolling repair (2026-11-10): 873 native tests and 6 Node
probes passed, including the overflowing citation list regression. Build,
source/test typechecks and lint/document checks passed. Native evidence:
`.scaffold/logs/test-filter-scroll.log`. Rapid switching during delayed reads
and physical keyboard re-selection remain untested. Local export: zotero-citation-tracker_11101548.xpi;
SHA-256: 963e85784660fdd9ba2263009523c047cdc39eb84b125ba9d645b4ffbf693e86.

- Remove the redundant filtered-result count above citation cards when all
  matching cards are displayed. Keep the dropdown count, partial-display
  progress and Load More. Remove the unused localized count string.

Validation: Filtered-count cleanup (2026-11-10): build/export and source/test
typechecks passed. Source review confirms the empty status is hidden by the
existing :empty rule and the hasMore branch is unchanged; removed locale key
has no remaining source/test references. Full native suite not rerun for this
text-removal change. Export: zotero-citation-tracker_11101541.xpi; SHA-256:
8d0fc538bdec1840c31d64010fa4c210a801870dd6ca6049446e78d31f651c52.

- Reserve two title lines plus one location line in sidebar cards. Right-side
  titles remain complete and cards grow with actual wrapping. Scoped title
  sub/sup styling keeps the normal baseline and prevents scripts from expanding
  line boxes, using relative sizing/offsets without changing item metadata.

Validation: Title line stability (2026-11-10): 873 native tests and 6 Node
probes passed, including scripted/plain height equality, two-line sidebar
reservation and natural right-title wrapping at 100%/150% text size. Initial
export typecheck caught a fixture Element.style typing error; an HTMLDivElement
assertion corrected it, and final build/export, typechecks and lint passed.
Local log: .scaffold/logs/test-title-lines.log. Physical glyph clipping/macOS
acceptance remains untested. Export: zotero-citation-tracker_11101538.xpi;
SHA-256: 5e8f77c1332deaa8e1e7d162387e3eb34026174379fa874874964c4fbb35c1d6.

- Give both graph corner controls an identical 14px centered icon frame inside
  a 24px button, retaining the optical adjustment inside the frame. Expansion
  state changes replace the same frame structure rather than mixing root sizes.

Validation: Graph icon frames (2026-11-10): 872 native tests and 6 Node probes
passed, including actual 24px button/14px frame dimensions and center alignment
for both controls before/after expansion. Build/export, typechecks, lint and
docs passed. Local log: .scaffold/logs/test-map-icon-frames.log. Physical optical
balance/macOS remain untested. Export: zotero-citation-tracker_11101524.xpi;
SHA-256: 785f4231b9b2a4832b562fccf19eb9f4953101df7dca2f2dfab936ed8ea0739f.

- Optically match the graph expansion arrows to the neighboring camera icon:
  a 10px host-arrow canvas gives an approximately 8px visible shape, matching
  the fit glyph within its 14px canvas. Retain the 24px minimum button target.

Validation: Graph icon sizing (2026-11-10): compared source viewBox/path
bounds (fit 14/24 of 14px; host arrows 16/20 of 10px). Final build/export
and source/test typechecks passed; lint passed before the final CSS-only size
adjustment, followed by formatting/docs checks. Prior native icon-load/layout
regressions remain applicable; no new full native run for this sizing-only edit.
Physical optical balance awaits user review. Export:
zotero-citation-tracker_11101520.xpi; SHA-256:
2b477019f68f65ddd063251d6d955bee41bce2fba13bec3ff49a957fab1b9766.

- Use Zotero paired expand/contract arrows for the graph region, replacing
  hand-drawn window-style squares. Labels now say Expand Graph / Restore Layout
  (localized), distinguishing content expansion from window maximization.

Validation: Native graph icons (2026-11-10): 872 native tests and 6 Node
probes passed, including actual host image loading for both expansion states
and Escape layout restoration. Build/export, typechecks, lint and docs passed.
Local log: .scaffold/logs/test-native-map-icons.log. Other host versions/macOS
remain untested. Export: zotero-citation-tracker_11101517.xpi; SHA-256:
292be157705dd366d9e058c3f44b994755b08ce4b75869e64d3bd545eb7f97d2.

- Keep button font weight unchanged when pressed/selected or marked for
  attention, preventing state changes from shifting neighboring controls.
  Persistent primary-action emphasis and card headings remain unchanged.

Validation: Button state geometry (2026-11-10): 872 native tests and 6 Node
probes passed. Native pseudo-state checks verify unchanged font weight, button
width and neighboring position for selected/attention hover and press. Build/
export, typechecks, lint and docs passed. Local log:
.scaffold/logs/test-button-weight.log. Physical macOS acceptance remains untested.
Export: zotero-citation-tracker_11101511.xpi; SHA-256:
6153b70f13ee20dcb5c39bfec78d53638e97905bfd0b2cf1a28d6acb34bca4d5.

- Preserve attention-button status color on hover/press instead of repainting
  it with the ordinary button background; use brightness for pointer feedback.

Validation: Attention-state styling (2026-11-10): build/export, typechecks,
lint and docs passed. Initial native run: 871 passed, one Map font restoration
assertion failed; unchanged rerun: 872 passed, plus 6 Node probes. The fixed
50ms typography wait is timing-sensitive; the precise failure cause is not
established. Logs: .scaffold/logs/test-attention-style.log and
.scaffold/logs/test-attention-style-recheck.log. Pointer cascade was source
reviewed; physical theme/macOS appearance remains untested. Export:
zotero-citation-tracker_11101507.xpi; SHA-256:
4841a8831f59e16ab552ed8df2d62e831c081b63a63bad07280d522a778f851c.

- Limit sidebar selection scrolling to explicit navigation/filter requests so
  background redraws do not pull a manually scrolled list back to selection.
  Clear pending reveal on empty results. Enabled secondary actions now retain
  full opacity; disabled dimming remains. Consolidated duplicate toolbar height
  rules and corrected the native-skin comment.

Validation: UI detail follow-up (2026-11-10): 872 native tests and 6 Node
probes passed, including scrolled-away selection preservation and explicit
reveal. Build/export, source/test typechecks, lint and docs passed. Local log:
.scaffold/logs/test-ui-detail-followup.log. Physical theme/macOS acceptance
remains untested. Export: zotero-citation-tracker_11101500.xpi; SHA-256:
f413bc0a87afc340b30c48dfc0bbef7b3fb5aec63daf2d90f9a21d19dbae4b47.

- Preserve sidebar top/bottom insets during automatic selected-card scrolling
  by matching native scroll padding to the list content padding.

Validation: Sidebar scroll inset (2026-11-10): 872 native tests and 6 Node
probes passed, including actual selected-row start alignment in an overflowing
list. Build/export, source/test typechecks, lint and docs passed. Local log:
.scaffold/logs/test-sidebar-inset.log. User desktop confirmation remains pending.
Export: zotero-citation-tracker_11101454.xpi; SHA-256:
7e5980c279a5d8dfd3cda3d869192835b83b1e7514daf2d99b1304afe23720fb.

- Unified toolbar button/menulist outer skins and text-scaled control heights,
  removing native gradient-layer differences while retaining native selection.
  Both pane headers now share a derived height so their dividers align.

Validation: Toolbar appearance/alignment (2026-11-10): 872 native tests passed,
including computed geometry/skin checks at default and 150% font size. Build,
export, source/test typechecks, lint and docs passed. Local log:
.scaffold/logs/test-toolbar-alignment.log. Physical cross-platform visual
acceptance remains untested. Export: zotero-citation-tracker_11101445.xpi;
SHA-256: f026ff40003084add5ce26a794e526266458b19c0f6c23f7bc18b49296357dbe.
User desktop follow-up: display was confirmed normal after a full Zotero restart.
The installed package hash matched this export. Added real-window divider and
first-content bounding-rectangle assertions; 872 native tests and 6 Node probes
passed (local log: .scaffold/logs/test-divider-probe.log). No further style patch
was required; other platforms remain untested.

- Removed double dimming of read sidebar location text and aligned native
  selector/action-button font roles and scaling minimum heights. Custom buttons
  use the host button base with a fallback, toolbar focus outlines are inset,
  and forced-color sidebar text remains opaque. Overflow policy, group spacing
  and status/graph colors are unchanged.

Validation: Control visual details (2026-11-10): 872 native tests and 6 Node
probes passed, including computed selector/button font equality and removal
of nested location opacity. Build/export, source/test typechecks, lint and
docs passed. Local log: .scaffold/logs/test-control-visual-details.log. Actual
light/dark and macOS visual acceptance remains untested. Export: zotero-citation-tracker_11101439.xpi;
SHA-256: 54d6de4d3aab19b5799efb67d10028e248e9a5e2103a6141cb225a447d42b794.

- Unified view/filter/year/level selectors on native XUL menulist after the
  accepted year trial. Preserved dynamic labels, visibility, disabled state and
  tooltips; removed custom menu-button rendering and the year-only helper.

Validation: Native dropdown unification (2026-11-10): final 872 native tests and
6 Node probes passed; build/export, source/test typechecks, lint and docs passed.
Initial runs exposed a getter-only native label assignment and tests coupled to
the removed popupset/button DOM; both were corrected before the final run.
Local log: .scaffold/logs/test-native-dropdowns-verified.log. Actual screen-reader
and macOS acceptance remain untested. Export: zotero-citation-tracker_11101429.xpi;
SHA-256: 81f5697271220078871194f2bf87838ce4c274c9953eac127034e1bbea3ed449.

- Trialed a native XUL menulist for the Map year selector; other dropdowns remain
  unchanged for comparison. Native selection and tooltip behavior replace the
  year menu button without changing the available year filters.

Validation: Native year trial (2026-11-10): build/export, source/test typechecks,
lint and docs passed. 872 native tests and 6 Node probes passed, including native
year selectedItem/label updates and restoration. Local log:
.scaffold/logs/test-native-year-trial.log. Visual comparison, physical keyboard
interaction with the trial and macOS acceptance remain untested.
Export: zotero-citation-tracker_11101420.xpi;
SHA-256: ea147a825b3ac724f225b1a829aeb8d7f8d59c502c529a68f10af3c649fc7d06.

- Added native current-choice checkmarks and current-label accessible names to
  shared view/filter/year/level dropdowns, including dynamic label updates.
  Preserved the existing keyboard interaction confirmed by the user.

Validation: Dropdown feedback (2026-11-10): 872 native tests and 6 Node probes
passed, including current selection, reselection and dynamic accessible-name
assertions. An initial test typing error was corrected; final build/export,
source/test typechecks and lint passed. Local log:
.scaffold/logs/test-dropdown-selection.log. Actual screen-reader announcements
and cross-platform checkmark appearance remain untested. Export: zotero-citation-tracker_11101409.xpi;
SHA-256: 2ff370eef9c35ddde6664904e0b1de4a886bb883a949b50aa7550d5ef23a99c4.

- Recorded a native UI reuse audit distinguishing existing native mechanisms,
  business-specific renderers and dropdown accessibility/selection omissions.

Validation: Native UI reuse audit (2026-11-10): source/design review only; no
runtime changes, native test rerun, platform acceptance or new export.

- Unified English List/Map view names and the full product name across both
  locales, including settings guidance and sync prompts. Unread menu/Map labels
  now describe unread state, with singular/plural handling for the menu count;
  true new-discovery notifications retain New. Chinese citation terminology and
  Reference Map labels are consistent. No menu routing or state semantics changed.

Validation: Display terminology review (2026-11-10): inspected localized surfaces
and unread-label callers. Build/export, source/test typechecks, lint and docs
passed; 6 Node probes and 872 native tests passed (local log:
.scaffold/logs/test-display-terminology.log). Desktop review of long translated
labels on macOS remains untested. Export: zotero-citation-tracker_11101351.xpi;
SHA-256: aca70cdb649ad3868da4c2aebdd274b3b8b910892fe9f7ded545cd8d3b7f965e.

- Corrected the installed add-on name to Zotero Citation Tracker and local export
  filenames to zotero-citation-tracker_MMDDHHmm.xpi, as confirmed by the owner.
  The main-window title uses the same full name in English and Chinese.
  Plugin identity and standard release asset names remain unchanged.

Validation: Naming correction (2026-11-10): build/export and source/test typechecks
passed. Inspected the exported ZIP manifest: Zotero Citation Tracker, version
0.20.1, unchanged add-on ID. Local export: zotero-citation-tracker_11101342.xpi;
SHA-256: 8d63f73350568155fefa7d0f1442a9735919083a8c3248bb2abae7aca3ee45b5.
No new desktop installation or native suite rerun for this naming-only change.
Title follow-up: rebuilt/exported zotero-citation-tracker_11101344.xpi and inspected
both packaged, namespaced locale titles against the full name; the window opener
uses this localization key. SHA-256:
71374183222a75d1d76adec0991d4c37a11541d85ec08d9123672d938f22a610.

- Hardened rejection assertions with negative controls, restored main-window
  state after lifecycle testing, removed an upstream-private-defect expectation,
  and separated storage timing from deterministic default tests. Added status
  decision/conditional CSS coverage and production-hook probes to npm pretest;
  made Mocha types explicit in test configuration.

Validation: Test audit repairs (2026-11-10): 6 Node probes and 872 native Zotero
tests passed after fixing two fixture failures exposed by stronger assertions
(missing addon locale context and an independent hooks copy). Build, source/test
typechecks, lint and documentation checks passed. Local logs are
.scaffold/logs/test-audit-repair-final.log. Export citation-tracker_11101339.xpi
SHA-256: 030088e18415e0bccd49e69fa2853c6c50ca3e7836f3236bd00b13b14c7d3097.
No production behavior or version change in this repair; physical OS media
and manual benchmark acceptance remain untested. See the
[test audit](doc/validation/TEST_SUITE_AUDIT.md#repair-status-2026-11-10).

- Audited the default test inventory and recorded assertion false positives,
  isolation/coupling risks and targeted coverage gaps without deleting tests.

Validation: Test audit (2026-11-10): structurally screened 124 test modules and
reviewed risk candidates; four original rejection try/catch blocks still passed
when their operation was replaced with a resolved promise in an isolated probe.
This is not whole-suite mutation coverage. No native rerun or runtime/test change.

- Completed the workspace organization review with a source responsibility map
  and concrete build/test path constraints. Archived the migration plan; the
  maintained layout guide owns placement rules. Runtime/test paths remain stable.

Validation: Workspace closure (2026-11-10): reviewed direct imports across 176
modules, explicit build inputs, test includes and path-dependent probe loaders.
This is a navigation audit, not full dependency analysis or runtime validation;
no production code, test routing or installation export changed.

- Split Map, Center and local-state behavior into dedicated current designs and
  separated Map acceptance, preserving original heading redirects and updating
  references. Moved 23 unreferenced local logs into .scaffold/logs; retained
  21 referenced logs at their existing paths, with no evidence deletion.

Validation: Workspace organization follow-up (2026-11-10): classified links and
heading redirects checked; local log move manifest records original hashes.
Documentation/local-log only; no runtime change, native rerun or new export.

- Organized documents into guides/design/validation/plans/archive while retaining
  stable root and rule entries. Added recursive document checks and onboarding/layout
  guides, archived four historical artworks, promoted two manual benchmark runners,
  and redirected TypeScript build metadata into the ignored scaffold cache.

Validation: Workspace migration (2026-11-10): 16 document-checker and 29 record
fixtures, lint/docs, production build/typechecks and bundle guard passed. All 45
mapped moves verified; 47 classified documents and 19 frozen notices checked.
Two promoted benchmark entries passed syntax checks; benchmarks/native suites
were not rerun for this layout-only change. Old root cache removed only after
regeneration at the new path. Legacy logs/profiles and baselines retained. Build
replaced the prior export directory; refreshed local delivery is
`.scaffold/build/citation-tracker_11101320.xpi`, SHA-256
`bdc3324ce213329a98628e6e2b7c475affe054495de88658d9460239e71d0878`. No runtime behavior or version change.

- Recorded a workspace organization proposal distinguishing root tool entries,
  current/planned/frozen documents, executable evidence, artwork and local outputs.
  It requires recursive document-checker support before directory migration.

Validation: Workspace layout planning (2026-11-10): inspected repository inventory,
classification, checker discovery, test/build routing and local-output boundaries.
No file moves/deletions, runtime changes or new export; migration remains proposed.

- Unified collection reminder centers as solid dots at the user's request.
  Ordinary unread/current colors and opacity remain unchanged; selected and
  forced-color dots intentionally share one appearance. Direct-monitoring
  outer rings, hover descriptions and accessible status names remain unchanged.

Validation: Solid collection dots (2026-11-10): build/typecheck, lint/docs and
871 isolated native Zotero tests passed, including uniform 6px solid centers,
ordinary/selected colors and the unchanged direct-monitoring ring. Physical
display, forced-color desktop and macOS visual acceptance remain untested.
Export: `.scaffold/build/citation-tracker_11101312.xpi`; SHA-256
`3017cec08a42400787d7809ce000a0cb74af0f165e710e1734e72a60146f1e4e`. Version unchanged; no release.

- Implemented the confirmed status-symbol family: text-relative SVG check,
  rotating open arrow, exclamation, dash and hover-only rising circle slash.
  Native unread numbers remain unchanged; reduced motion disables rotation.

Validation: Status-symbol implementation (2026-11-10): build/typecheck, lint and
documentation checks passed; isolated native Zotero suite passed 871 tests,
including live 13/16.25/19.5/26px icon scaling, centered bounds, selection and
checking-state animation removal. Reduced-motion behavior follows the host media
query; forced reduced-motion desktop, physical scaling, multi-row animation
smoothness and macOS visual comparison remain untested. Local export:
`.scaffold/build/citation-tracker_11101305.xpi`, SHA-256
`7ad514f985394f715355622672f719e98eb06ca5df488957759fee086cf99bd7`. Version remains 0.20.1; no release.

- Recorded the status-symbol sizing audit and proposal with native Zotero,
  Apple, Fluent and Spectrum references. It distinguishes fixed viewport size
  from painted geometry and specifies native text-relative scaling and separate
  Windows/macOS display acceptance before selecting final geometry. The revised
  proposal follows the user-selected native numbers plus unified SVG status
  family; it supersedes the intermediate all-text-first proposal and separates
  confirmed symbols from proportions requiring visual review: check, rotating
  open arrow, exclamation, dash and hover-only circle slash. The latter is the
  user-selected ring-removal exception; reduced motion keeps the arrow static.

Validation: Symbol-size planning (2026-11-10): inspected current SVG paths,
styles, tests and installed Zotero 10.0.8 SVG assets; consulted primary design
system guidance. No runtime changes, new native measurements, macOS execution
or replacement export were made. Proposed ratios remain candidates, not tested
optimal sizes; the current installation candidate is unchanged. Follow-up review
consulted CSS per-character fallback and Unicode presentation guidance; no new
runtime or platform tests were performed. Final design review reconciled the
user-selected hybrid architecture with the unavailable-circle exception, native text scaling,
existing hover rules and semantic limitations; no implementation/export changed.

- Extended ring removal to every item-column status at the user's clarification:
  current check, failed exclamation, unavailable slash and pending ellipsis are
  standalone; checking uses opposing straight arrows instead of a curved mark.
  Selection colors, hover-only unavailable behavior, 18px icon viewports and
  collection/Map indicators retain their meanings.

Validation: All-state ring removal (2026-11-10, working tree over `4cb37b0`):
isolated Zotero 10.0.8 native regression passed 106/106 (MOZ_HEADLESS=1),
including all standalone states, selection foregrounds and native text sizing.
Production build, source/test typechecking and bundle guard passed. macOS and
physical display scaling remain untested.
Local export: `citation-tracker_11101138.xpi` (Asia/Tokyo), SHA-256
`388c6c54d0ce2453ea916257ba6df4b95bfb2bf706fedd026dd99fc1ca618986`.
Export and static/record checks passed. No version bump, installation or release.

- Replaced only item-column unread numbered rings with native text inheriting
  list family/size at weight 600. Removed ring-fit measurement, numeric font
  caches and their observers; preserved 99+, full-count accessible descriptions,
  selection colors, sorting, other icons and collection/Map indicators.
  Updated current docs and tests and explicitly retired the optional ring audit
  without overwriting its historical measurements.

Validation: Ring removal (2026-11-10, working tree over `4cb37b0`):
isolated Zotero 10.0.8 native regression passed 105/105 with MOZ_HEADLESS=1.
Coverage includes native font inheritance without rerendering, weight 600,
no-wrap centered labels 1/7/8/11/88/99+ at 13/19.5/26px in a 58px container,
accessible full-count names and selected foregrounds. Two obsolete ring-size/
ink-bound tests were removed; the retained typography case now tests native text.
Production build, source/test typechecking and bundle guard passed. Earlier
ring-based tests remain historical evidence, not acceptance of this representation.
macOS and physical display scaling remain untested.
Static checks, documentation checks and strict record checks passed; the deliberate
historical-suite skip is annotated for ESLint. Local export passed:
`citation-tracker_11101135.xpi` (Asia/Tokyo), SHA-256
`659c9f54abb67d544d9ca71a86c2ed1f83a09f20db9285bbfce7496b9535ae05`.
Version remains 0.20.1; no installation, commit or publication was performed.

- Integrated native typography in Center and destination windows: interface text
  follows Zotero size changes, shared roles preserve the default hierarchy, and
  unread SVG digits use the native tree family with bounded ink fitting and
  font-aware cache invalidation. Map text follows interface size independently
  of camera zoom, including retained hidden Maps. Font updates preserve manual
  splits, existing controls and focus. The accepted palette is unchanged.
  Archived the original proposal and moved remaining platform acceptance to
  the maintained Center checklist.

Validation: Typography implementation (2026-11-10, working tree over
`4cb37b0`, version 0.20.1): an isolated pre-change native probe confirmed
that the fixed host stayed 16px at 100/150% interface size, while native root
registration produced 13/19.5px and live notifications. Final isolated Zotero
10.0.8 `test:relationships -- --exit-on-finish` passed 107/107 with
`MOZ_HEADLESS=1`: 100/125/150% interface-size fixtures, multiple windows,
chooser roots, font invalidation and disposal, rasterized numeric ink,
hidden Map transforms/camera, and real Center focus/manual split retention.
An initial new assertion incorrectly used SVG getBBox as ink bounds; it was
replaced with rasterized ink checks using the existing tolerance before the
passing run. Source/test typechecking and production build/bundle guard passed.
This does not establish macOS rendering, physical display scaling, forced-color
desktop acceptance, every rich-title/scroll-anchor case, or older-host fallback
execution. No metadata, palette, version, daily profile or publication changed.
Final `lint:check`, strict record range and complete working-tree record/version
checks passed; the initial test-spacing lint findings were corrected.
`export:local` passed and produced `citation-tracker_11101126.xpi` (Asia/Tokyo),
SHA-256 `663de911179b9d70f1ceb6e2a232bafabad3e5514e682409efb338a02b524272`.
This local candidate includes the prior indicator/startup repairs and has not
been installed or published by this task.

- Recorded a systematic typography audit and staged proposal for native font-size
  integration, bounded status digits and Map text scaling. Corrected the premise
  that the current system-ui family is inherently inconsistent with Zotero.

Validation: Typography planning (2026-11-10, working tree over `4cb37b0`):
inspected plugin font declarations, window setup, sizing/measurement caches,
layout events and existing tests; read installed Zotero 10.0.8 platform CSS,
UIProperties implementation and native consumers from application resources.
Both bundled platform styles use system-ui first. No native size-change probe,
macOS rendering or new typography tests were run. No runtime files, palette or
export changed in this planning step; previous source validation remains scoped
to the already delivered indicator/startup fixes.

- Adapted native selected item status glyphs and collection reminders to Zotero's
  row foreground without color mixing. Collection inner marks now distinguish
  unread (solid) from current (hollow), preserving the separate direct-monitoring
  outer ring, dimensions and normal unread green. Forced-color borders retain
  the distinction. Shared citation/reference/Map card colors are unchanged.

- Recorded the native unread-marker contrast review in the Center checklist;
  the trial above implements the subsequently authorized treatment.

Validation: Native indicator trial (2026-11-10, working tree over `4cb37b0`,
version 0.20.1): production build, source/test typechecking and bundle guard
passed. `test:relationships -- --exit-on-finish` passed 104/104 in isolated
Zotero 10.0.8 with `MOZ_HEADLESS=1`, including actual computed foreground
inheritance for selected item cells, 6px solid/hollow collection centers,
direct-monitoring outer rings and both class/ARIA selection with light/dark text
fixtures. Existing shared badge and native Map/list regressions also passed.
These fixtures do not establish physical display scaling, forced-color desktop
appearance, full native tree focus transfer or user-profile visual acceptance.
The current native style trial does not claim universal contrast compliance.
`lint:check` and `export:local` passed. The local trial is
`citation-tracker_11101057.xpi` (Asia/Tokyo), SHA-256
`1afdf7cc6dd9346c32e8f4e9552e8c96f1341aae9f0ae56cc94e30b11f429194`.
It also contains the uncommitted startup/shutdown repair recorded below. This is
an installation candidate for user visual review, not an installed or published
release; package and lockfile remain 0.20.1. The prior export remains preserved
under `.scaffold/baselines/startup-shutdown-20261110/`.

Validation: Indicator follow-up review (2026-11-10): the user reports that the
trial appears correct in their current view; this is limited visual feedback,
not completion of the theme/scaling matrix. Reviewed selector precedence,
class/ARIA selection, inherited inactive foreground, forced-color overrides,
solid/hollow border geometry and existing decoration teardown. No new regression
was identified. The delivered XPI still matches the SHA-256 above; inspection of
its packaged script confirms inherited selected foregrounds and solid/hollow
rules with the old 35% mix absent. Runtime source is unchanged, so the prior
104-test/build/lint evidence is retained rather than reported as rerun. Existing
ordinary green against a hypothetical pure white background computes to 2.54:1
for collection marks and 3.10:1 for item glyphs; these are pre-existing palette
limits, not measurements of the user's native theme. Actual light-theme ordinary
contrast, forced-color desktop appearance and scaling remain unverified.

Validation: User visual acceptance follow-up (2026-11-10): the user explicitly
confirmed that the ordinary unselected green also displays acceptably in their
current environment. Retain the current colors and close the current color
adjustment task. This is qualitative user acceptance of the observed display,
not a measured contrast result or proof of every theme/scaling combination.
Forced colors and other untested combinations remain scope disclosures, not
known defects, release gates or scheduled repair work. No runtime changes,
replacement export or new installation are required; existing build/test evidence
remains applicable.

Validation: Native indicator review (2026-11-10): inspected collection reminder
CSS, item status rendering/tests, shared citation/reference/Map badge presenters,
Center selection/opacity styles and the existing theme plan. The supplied images
support the reported selection readability issue; no live computed colors,
native theme matrix or new UI regression run is claimed. Filled/hollow collection
centers were still a proposal at this initial review; subsequent implementation
and user acceptance are recorded above.

- Fixed shutdown during pending local-state startup: cleanup is registered before
  yielding, waits for acquisition and closes the service before shutdown finishes.
  Cancelled startup cannot initialize later services or prompt/retry recovery.

Validation: Startup/shutdown repair (2026-11-10, working tree over `4cb37b0`):
`node scripts/test-startup-shutdown.mjs` passes both successful and failed delayed
acquisition scenarios through actual production hooks with mocked host/storage,
including delayed cleanup and no later credential initialization. The runtime,
main-window and local-state retry suites pass 17/17 in an in-memory Node runner.
Native Zotero interleaving, real profiles and network operations are not exercised;
this is a focused orchestration fix, not `RuntimeSession` migration.
Production build (including source/test typechecking and bundle guard),
`lint:check`, `git diff --check`, strict range records from `4cb37b0` and the
exported record/version guards over all eight working-tree files passed. The
runner's initial ESLint Node-global declarations were corrected before the
passing lint run. Checks needing child processes ran outside the sandbox.
Version remains 0.20.1; no commit, installation or release was made. Build cleanup
was followed by restoration of the prior timestamped local export with SHA-256
`a11d70edc287c285db319681e1f677c03ae39745ae90164a627c32b698c744cc`;
its preserved copy is under `.scaffold/baselines/startup-shutdown-20261110/`.

- Withdrew the `RuntimeSession` migration proposal on 2026-11-10 at the user's
  request: removed its staged plan and deferred-work instructions from the current
  roadmap, handoff and storage plan. Source review did not establish a need for
  that broad refactor. Historical records retain a withdrawal notice and cannot
  authorize resuming the migration.

Validation: Proposal withdrawal (2026-11-10): searched maintained documentation
for remaining lifecycle-migration instructions, removed the roadmap plan and
handoff backlog entries, and annotated the archive and original release note.
Markdown formatting, documentation checks and checker regressions, diff whitespace
and strict range records from `4cb37b0` passed. Runtime code is unchanged from the
startup/shutdown repair above; its build and regression evidence remains applicable.

Validation: Lifecycle source review (2026-11-10, `4cb37b0`, records-only changes):
the existing runtime and main-window lifecycle suites passed 11/11 through an
in-memory TypeScript/CommonJS Node runner. A separate in-memory probe executed
actual `hooks.ts` and `RuntimeLifecycle` with mocked host/storage dependencies:
pause local-state startup, await `onShutdown`, then resolve startup. Cleanup
registration rejected with `Cannot register cleanup outside an active runtime.`,
the mock storage remained active and its stop callback ran zero times. Startup
is not joined by shutdown and storage cleanup is registered only after its await.
This establishes the orchestration gap under that interleaving, not its reachability
in native Zotero or observed leakage in a user's profile. Native overlap acceptance
and a focused repair remain pending; no runtime change or broad refactor was made.
Markdown formatting, `git diff --check`, `npm run check:docs` and strict
`check:records -- --base 4cb37b0` passed. Git-spawning checks required execution
outside the sandbox after `spawnSync git EPERM`; no commits were created, so
the range check does not validate uncommitted prose. The documentation check
examined the working tree. No production build or native profile run was needed
for the records-only changes.

Validation: Authorized source submission (2026-11-03, working tree over
`7e6b35b96f3e3b8d116c214bff508f423c845f8e`, version remains 0.20.1):
`npm run build` passed production bundling, source/test typechecking and the
bundle guard; `npm run lint:check` passed formatting, ESLint, documentation and
checker regressions. The related offline runner with the sibling contract
passed 43/43 with zero forbidden host-I/O calls
(report (`.scaffold/baselines/tracker-read-c25a4e41b7344e5d9542e62daa2295d0/result.json`)).
Logs and the input snapshot are under
`.scaffold/baselines/tracker-review-push-20261103/`. Only this validation and the
handoff change after those source checks. Their formatting and local links
pass; strict staged and full-range record checks passed for source commit
`66fbe20d608f33341f6c52055f2e48bb73bff93a` from the stated baseline.
The full Zotero-hosted suite, populated caches, migrations, daily-library,
network-monitoring and real-device sync acceptance were not rerun. Prior
generated native scope stays in the companion's validation records, not a new
Tracker product acceptance claim. The existing local export was restored with
its original bytes after build cleanup; no new installation export or release
is delivered, and package/lockfile versions remain unchanged. The 33-file source
commit was normally pushed to `origin/main`; the remote commit matched and the
repository remained private with default branch `main`. This validation and
the handoff's delivery-state refresh are synchronized in a separate docs
commit, with strict range checking repeated over the complete task. The sibling
MCP worktree is unchanged; no tag, GitHub Release or binary was published.

- Fixed the source-owned read API's startup and per-request cancellation in the
  Zotero bootstrap sandbox by using the existing window-constructor adapter.
  Direct AbortController construction prevented the actual production XPI from
  publishing its read API even though browser-like fixtures passed.

Validation: Integrated local MCP delivery (2026-11-01, working tree over
`7e6b35b`, version remains 0.20.1): production build with source/test typechecking
and bundle guard passed; the offline suite now passes 43 checks, including the
missing-global-constructor regression
(report (`.scaffold/baselines/tracker-read-38bb16a82bac4dc1acf0d5c1de16f4c5/result.json`)).
The sibling MCP README owns actual production XPI installation in fresh generated
profiles, empty-state reads, disable/reload, host restarts, isolated VS Code and
credential cleanup evidence. These checks do not cover populated production
caches, historical migrations, live network monitoring, daily libraries or
cross-device sync. Local XPI delivery uses export:local; no version preparation,
commit, push or publication was performed.
`npm run lint:check`, strict `check:records -- --base 7e6b35b` and the complete
working-tree record/version guards passed
(review (`.scaffold/baselines/mcp-phase56-20261101/working-record-review.json`)).
The local delivery is `citation-tracker_11010728.xpi`; its hash and exact native
combination are retained in the sibling MCP final-evidence record.

Validation: MCP Library phase-4 handoff follow-up (2026-11-01, working tree over
`7e6b35b`): this follow-up changes only the current handoff and this validation in
Tracker. The sibling MCP README owns its generated-library/native PDF, explicit
scope, source independence, SDK and cleanup evidence. Earlier Tracker source
build/lint evidence is retained only for that unchanged scope; no new Tracker
production or real-library acceptance is claimed. Markdown formatting,
`npm run check:docs`, strict range and complete working-tree record/version
guards passed (review (`.scaffold/baselines/mcp-phase4-20261101/working-record-review.json`)).
No version change, local XPI export, commit or publication was performed.

- Added a source-owned MCP read interface with inert startup publication,
  synchronous shutdown invalidation, memory-only state/passive monitoring
  adapters, bounded native cache reads, record details and saved citation edges.
  Missing/stale/corrupt/mismatched caches and unavailable monitoring coverage stay
  explicit. Tracker preferences show only read-interface status and a compatible
  companion-settings jump. New companion consent is separate from old generated
  approvals; the default synthetic entry remains unchanged. Reads do not change
  unread, monitoring or sync state or complete relationships over the network.
  The generated-only facade remains available for older regressions.

- Consolidated the developer handoff around the recorded 0.20.1 publication and
  outstanding acceptance, preserving superseded decisions in the existing
  archive. Corrected stale local-only wording and release-evidence links, and
  classified the implemented native-window migration as a historical record
  with current design and acceptance owners.

Validation: Documentation consolidation (2026-10-26, working tree over
`7e6b35b`): checked local release records, package version, native window host
and stylesheet wiring. Prettier checks on all changed Markdown, `npm run
check:docs` (including its checker regressions), `git diff --check` and the
strict `npm run check:records -- --base 7e6b35b` passed. No runtime files
changed; no new native, real-device or publication acceptance is claimed.

Validation: Generated-input MCP facade (2026-10-30, working tree over
`7e6b35b`, version unchanged): production build with source/test typechecking,
production-bundle guard and `npm run lint:check` passed. The offline runner
passed 27/27 relevant checks, including existing cache/state regressions and
the sibling MCP contract combination, with zero forbidden host-I/O calls;
report (`.scaffold/baselines/tracker-read-871f6ecac4fb44cba5b997c305522e9d/result.json`).
Initial extraction/typecheck and lint issues were corrected before these passes;
esbuild required a test-child permission override after sandbox `spawn EPERM`.
The full Zotero-hosted suite, native file/revision adapters, trusted plugin
registration, real libraries and capacity remain untested. No installation,
version change, export delivery or publication was performed.

Validation: The strict `npm run check:records -- --base 7e6b35b` and
`git diff --check` passed. Since this task has no commits, the range check alone
does not cover pending files; the same exported strict record/version guards
also passed against the complete working tree, including new files, without
staging or committing (review (`.scaffold/baselines/mcp-read-a655c5c52b564595be68cbdeb6d0e7cd/working-record-review.json`)).

Validation: MCP integration fixture follow-up (2026-10-31, working tree over
`7e6b35b`): this repository changes only the handoff and this validation.
The sibling MCP README owns native AddonManager fixture evidence and the explicit
schema3 pairing, native Socket 2/3 and actual SDK MCP combination. It uses the
fixed Tracker ID and this pure generated facade, not the actual Tracker product
or live storage. The generated path persists a separately approved Tracker binding;
explicit schema2 archival creates empty schema3 permissions and requires new
approval. The sibling owns offline interruption recovery and native generated
archive/reload evidence. Explicit protocol/endpoint configuration, bound client
profiles and pairing CLI now combine with local old-client cleanup and native
generated-host stdio MCP. Its README owns those CLI/Windows credential results;
new-mode persistent service control now combines with three-process same-profile
restart, original authorization/client recovery and exact credential cleanup.
Its basic new-mode native settings and pairing/revocation confirmation now combine
with actual CLI/Windows credentials/stdio MCP; bilingual visual and legacy default
UI checks are recorded there. Its README owns results and failed-probe corrections;
native schema2 archival confirmation and new-mode settings/restart now combine in
isolated generated profiles. The sibling owns bilingual five-process results and
the localized error-dialog layout correction, plus default legacy recovery regression.
It now separates source health from authorization and hides stale status when its
settings view fails; the sibling owns generated status/CLI, visual and legacy
regression evidence and probe corrections.
The sibling now completes its phase 2 implementation and automated acceptance in
the current Windows/generated-data scope, including keyboard focus, accessibility
tree, relative DPI scaling and 64-record checks. Its reference pane copies only
current preference markup/localization with business events removed; it does not
start Tracker product code or storage. The sibling owns final results, focus
fixes and probe failures. Real screen-reader speech, actual product integration
and release acceptance remain untested; phase 3 awaits scope confirmation.
The default protocol and frozen candidate stay unchanged.
Native fixture cleanup failures and their correction remain in its owning evidence.
Source/dependency hashes still match the generated-facade checkpoint; its earlier
build/lint evidence is reused only for that unchanged scope. Markdown formatting,
`npm run check:docs`, strict range and complete working-tree record/version
guards passed (review (`.scaffold/baselines/mcp-phase2-3551f219ff8544938e96bf8853074d0e/working-record-review.json`)).
Actual product API hooks, live adapters, real-library acceptance and publication
remain untested; no version change or local export was made.

Validation: MCP read integration (2026-11-01, working tree over
`7e6b35b`, version unchanged): production build, source/test typechecking,
production-bundle guard and `npm run lint:check` passed. The final offline
runner passed **42/42**, with zero forbidden host-I/O calls
(report (`.scaffold/baselines/tracker-read-0a8f621b97c1494391a670f43537897f/result.json`)).
It includes the actual runtime publication/snapshot factory with AbortSignal.any
disabled and the effective
monitoring producer with isolated memory ports: publication performs no reads,
storage-runtime replacement refuses old data, cold peeks never scan items, and
a monitoring change during hydration cannot publish old members with a fresh
stamp. Existing cache/state/effective-monitoring regressions remain included.
See the build log (`.scaffold/baselines/mcp-phase3-17e9afc762fb41c6a2dc6e96c44850d3/build-final.log`)
and lint log (`.scaffold/baselines/mcp-phase3-17e9afc762fb41c6a2dc6e96c44850d3/lint-final.log`).

The sibling MCP README owns its final contract4 Socket/SDK and bilingual native
generated-profile API/cache/UI evidence, fixed lifecycle/cleanup races, failed
probes and old-protocol regressions. The native source fixture does not load
Tracker product startup, local-state migration, actual business monitoring or
background services. Those hooks are implemented and built, but product
installation, real libraries, real screen-reader speech and capacity remain
untested. The new settings group does not increase existing narrow-pane overflow;
English/Chinese baseline overflow remains outside this change. Initial type,
format/lint and harness issues were corrected before passing; sandbox-limited
test/build children used narrow permission overrides. Earlier validation above
retains its historical scope. No package version, dependency, local export,
commit, push or publication changed.

Validation: The MCP integration also passed strict
`npm run check:records -- --base 7e6b35b96f3e3b8d116c214bff508f423c845f8e`
and the same strict record/version guards over the complete pending working tree,
including every new file, without staging or committing
(review (`.scaffold/baselines/mcp-phase3-17e9afc762fb41c6a2dc6e96c44850d3/working-record-review.json`)).
`git diff --check` passed. Package and lockfile remain at 0.20.1.

## 0.20.1 - 2026-10-01

- Improved Citation Tracker responsiveness while opening and switching papers:
  the library DOI index loads items in batches, and continuous library changes
  no longer restart scans indefinitely. The left Unread list folds a finished
  paper upward over 300 ms without resizing its text on each frame.
- Fixed unread citation review: missing cached details remain actionable,
  acknowledging a citing work updates its known alerts across papers, and a
  retained card offers Mark as Unread to reverse that action. Both panes open
  on Unread from a paper's View New Citations command.
- Clarified citing cards with visible DOI and available source information,
  persistent green Unread or gray Read status, matching read-action colors,
  and blue In Library status with a collection path. The ambiguous citing-card
  More menu is removed.
- Fixed Map presentation and maintenance: recent-year views expire at the new
  year, bounded overviews keep visible parent paths, and core reticles stay
  above overlapping nodes. English Year choices now use consistent title case.

Validation: The full native Zotero suite passed 847/847 on the completed fix
revision, including unread-list transitions, cross-paper read reversal,
library-index batching and Map regressions. Production build with source/test
typechecking, lint and documentation checks passed. The 0.20.1 XPI manifest
and generated update feed agree on version, add-on ID, compatibility range and
immutable download URL; the feed SHA-512 matches the built XPI. Main CI,
tagged release workflow and published-asset checks have not run yet. Desktop
appearance and motion review on the user's profile, sustained performance
measurements, and real two-device synchronization remain untested.

<!-- github-release-notes-end -->

Validation: published 0.20.1 acceptance (2026-10-01, GitHub Release):
[main CI](https://github.com/wangshang-one/zotero-citation-tracker/actions/runs/36828220912)
and the [tagged release workflow](https://github.com/wangshang-one/zotero-citation-tracker/actions/runs/36828555166)
passed, including the hosted Zotero suite, lint, release-record check and
production build. The XPI downloaded independently from the
[versioned release](https://github.com/wangshang-one/zotero-citation-tracker/releases/tag/v0.20.1)
identifies version 0.20.1, the expected add-on ID, update URL and Zotero
compatibility. The published `update.json` names the immutable v0.20.1 XPI;
its SHA-512 matches that file, and GitHub's SHA-256 digest matches the same
download. A manual clean install, Zotero restart, context-menu/Citation
Tracker check and upgrade over 0.20.0 remain untested on a real profile.
Optional cross-device synchronization has not been exercised on two devices.

- Improved: Leaving a fully read paper under the sidebar's Unread filter now
  selects the next paper first, then closes the departing row from bottom to
  top over 300 ms. A single clipping wrapper now animates the height while
  the card and its text retain their layout, reducing redraw during the fold.
  Rows below follow the wrapper; rows above stay still. Reduced-motion
  settings skip the fold.
- Fixed: View n New Citations from a Zotero paper opens the left Unread list
  as well as the right Unread Citations filter, including when reusing the
  paper's window. Monitored citing cards always show a green Unread or gray
  Read badge. Mark as Read is green and Mark as Unread gray; In Library and In
  Another Library are blue with the library/collection path, and Not in Library
  is gray. Read-only results retain no invented read status.

Validation: Citation Tracker unread entry and card presentation (2026-10-01,
working tree over `a6f22a6`): after the single-wrapper animation change, the
full native suite passed 847/847, including fresh and reused paper unread
entry, a middle-row 300 ms fold through a sidebar rerender, rejection of a
child's transition event, retained-card read reversal, read-state badges,
library paths and native button colors. Production build/typecheck, lint and
documentation checks and local export passed. Desktop motion and appearance
review on the user's Zotero profile remain open. The local installable file is
`citation-tracker_10011554.xpi`.

- Changed: Citing-work cards no longer offer the ambiguous More… menu.
  A card retained after Mark as Read now offers Mark as Unread, restoring
  precisely the alerts that read cleared across affected papers. Unread counts
  and other citation status surfaces update in both directions.

Validation: Read/unread card toggle (2026-10-01, working tree over `a6f22a6`):
the full native suite passed 845/845, including a retained-card button click,
cross-item restoration, previously read relationship isolation and removal of
the citing-card More menu. Production build/typecheck, lint and documentation
checks and local export passed. The installable file is
`citation-tracker_10011436.xpi`; desktop interaction review remains open.

- Fixed: Citation cards now show a cached citing work's DOI and fall back to a
  clearly labelled alternate OpenAlex source when its primary source is absent.
  An absent source remains absent rather than being presented as a journal.

Validation: Citation-card metadata visibility (2026-10-01, working tree over
`a6f22a6`): a read-only comparison of the affected paper's older and current
local caches found no DOI or venue loss among works shared by both caches. Some
newly listed works have DOI but no primary source. The full native suite passed
844/844, including DOI, alternate-source and missing-source card cases.
Production build/typecheck, lint/documentation checks and local export passed;
the installable file is `citation-tracker_10011404.xpi`. The user's desktop
appearance review of these cards remains open.

- Improved: Opening Citation Center now requests top-level item IDs first and
  loads Zotero item objects in yielding batches of 128 while building the shared
  DOI index. Items without a usable DOI skip collection-path work. Zotero change
  notifications wait for a quiet interval, with a maximum wait during continuous
  changes so a pending detail can show a provisional scan; an overtaken scan is
  never cached and schedules a corrective refresh.

Validation: Citation Center library-index responsiveness (2026-10-01, working
tree over `a6f22a6`): the preceding installed export passed 840/840 native
tests and its build, lint, documentation, export and record checks. The user
reported Zotero was much smoother with that export. The subsequent ID-batch
and bounded-notification changes passed the full native suite 843/843,
including Zotero object batching, continuous updates and an overtaken long
scan. Production build/typecheck, lint/documentation checks and local export
passed; the performance-only local export was `citation-tracker_10011344.xpi`,
superseded by the metadata-display export above.
Cold/warm timings, sustained synchronization, and right-pane scroll and
paper-switch measurements remain untested on the user's library.

- Fixed: Unread Citations keeps acknowledged cards through a current-paper
  detail rebuild until navigation or a new filter choice. Missing cached details
  now leave an actionable OpenAlex-ID card rather than a paper with unread alerts
  and an empty list. Successful complete checks remove obsolete unread IDs from
  the current citation set without erasing discovery history.

Validation: Unread list consistency (2026-10-01, working tree over `a6f22a6`):
full native suite passed 839/839, including state pruning, detail-model retention,
missing-metadata cards and native navigation/rebuild regressions. Production
build/typecheck, lint/documentation checks and local export passed. Its earlier
local export was superseded by the current Unreleased export above. The exact post-Zotero-update
desktop sequence has not been reproduced against the user's profile; real
two-device synchronization remains untested.

- Changed: Mark as Read on a citing work now acknowledges that work's existing
  unread alerts across all citation item records in the current Zotero profile.
  The button keeps a fixed label and explains its scope in a tooltip. An action
  from an item that no longer has that unread citation does nothing, so a stale
  click cannot clear an alert discovered later for another item. Item check
  histories remain independent. The local and canonical read state updates
  together, then refreshes affected Center windows and Map marks.

Validation: Shared citation read behavior (2026-09-30, local working tree):
full native suite passed 837/837, including cross-seed, cross-library,
later-discovered relationship, stale-action, canonical read-stamp and
multi-window cases. Production build/typecheck passed. Desktop review and
real two-device synchronization remain untested. Formatting, ESLint,
documentation checks, local export and strict record check from `590d4e7`
passed. The installable local export is `citation-tracker_09302304.xpi`.

- Fixed: an open Map's Recent 3/5/10 Years projection now expires at local New
  Year and stops its calendar timer when the Map is hidden. Unchanged renders
  reuse their bounded overview and expansion anchors; large overviews sample
  across years and admitted branches, retain visible parent paths and their
  lines, and balance a selected hub's neighbors independent of edge order.
  Automatic frontier scheduling indexes completed reads and branch states for
  each step instead of searching both lists for every candidate. Full accepted
  citation facts and year-ring ownership remain unchanged.

Validation: Map year rollover and overview maintenance (2026-09-30, local
working tree): calendar-key, visible-parent path, high-degree edge-order and
hidden-timer regressions, plus native relationship suite (91/91) passed after
the latest code change. The earlier full native suite passed 833/833 before
the timer and path fixes; it has not been rerun at this revision.
The foreground theme regression now avoids Windows hidden-window occlusion
scheduling; hidden-window resume and native 200+ node performance remain untested.
Production build/typecheck and lint/documentation checks passed. The refreshed
local export is `citation-tracker_09301739.xpi`.

- Fixed: First, Second and Third Core reticles and rank numbers remain above
  overlapping Map nodes and highlighted lines when selection changes. Their
  markers follow dragged cores without intercepting node clicks.

Validation: Map core-marker layering (2026-09-30, local working tree):
native selection-order and promoted-core drag regressions passed. The full
relationship suite ran 88/90 twice; two theme-material checks timed out only
after their diagnostic windows became hidden by Windows occlusion. Desktop
review of the marker layering remains open. The production local export is
`citation-tracker_09301534.xpi`.

- Changed: the Map's English Year filter uses title case in its button and
  dropdown options (All Years; Recent 3/5/10 Years), matching the adjacent
  filters without changing year selection behavior.

Validation: English Map Year label follow-up (2026-09-30, local working tree):
production build and typecheck, lint/documentation checks, and native Map
relationship regressions passed (90/90). The desktop appearance of the updated
English dropdown has not yet been reviewed. The local export
`citation-tracker_09301508.xpi` contains both updated locale strings.

## 0.20.0 - 2026-09-28

- Changed: GitHub release notes now publish the hand-written change summary and
  current validation from the dated Changelog section; earlier scope-specific
  validation remains in that section without overflowing the release body.
- Changed: Citations and References Maps now offer separate Year (All or
  recent 3/5/10 calendar years) and Level (1-5) controls. Raising Level
  reads each same-direction frontier source sequentially; Year only filters
  display. The right-click card replaces paired expansion actions with Set as
  First/Second/Third Core and Remove Core. Promoted branches share Level jobs,
  keep one First-Core-centred year-ring system and survive as local exceptions
  when Level is lowered. The footer distinguishes requested and fully read
  levels; large graphs use a labelled bounded drawing without discarding
  accepted facts. Retained nodes reproject to their year rings when new years
  change radii. Node cards place First/Second/Third Core controls together on
  a second action row below collection and external links.
- Fixed: completing a promoted Map core read now clears its progress row;
  retaining the last active branch no longer leaves an endless animated bar
  with no working Pause. The active source reports actual page and metadata
  counts when known, and promoted sources count in the pending/unresolved
  summary even when the requested Level is 1.
- Fixed: the bounded Map overview reserves its edge budget for the selected
  work's visible relationships and reports omitted relationship counts.
  Refresh after a manual Pause starts a new root/branch read; a fresh Pause
  still stops it, and navigating away cannot restart the read after its
  cancelled promise settles. A selected work hidden by Year or graph Filter
  offers an explicit Show in Map action that restores those filters.
- Changed: Map rerenders reuse their already computed full-graph projection
  for Level visibility and progress, with indexed branch status lookups rather
  than repeated scans. This reduces work during selection and card updates
  without changing graph facts or the drawing limit. Refresh now snapshots
  eligible source IDs once per request instead of rebuilding a projection for
  every retained branch.
- Fixed: changing Map Level or the selected node in a bounded overview keeps
  loaded-node positions and year-ring radii stable while still drawing only
  the bounded subset. The node card's relationship figures count lines that
  are actually drawn in the overview. Future-dated cores kept by a recent-Year
  filter use the same muted context treatment as older or undated cores.
- Changed: First, Second and Third Core now share the same four-tick reticle
  with a 1/2/3 label outside the outermost glow. The promoted-core circle is
  removed; the centre and all promoted cores keep their ordinary citation,
  monitoring, unread and selection marks. Theme-aware cool ticks now expand
  and fade as one crisp set, using the unread corona's 2.4-second rhythm
  instead of a blurred second stroke; thicker, brighter dark-theme ticks
  remain legible at the breath's dimmest point. The number stays fixed. Reduced motion
  and forced colours retain a static marker distinct from the warm alert.
- Changed: Map canvas, labels, arrowheads and state gradients follow Zotero's
  native light/dark theme through local CSS materials. Theme changes preserve
  SVG/camera/drag state and popup scroll/focus without a render or data request.
  Selection contours sit above shading; unread and focus cues avoid blanket
  node dimming. Forced colours use static system-colour outlines without a
  misleading heat key. Count mapping, filters, geometry and motion cutoff stay.
- Changed: light Map monitoring halos use softer blue-grey and lower strength;
  unread coronas use clearer gold-orange with a pale warm transition, replacing
  the trial's grey shadow and brown-gold appearance. Dark mode is unchanged.
- Changed: light Map deep/unrelated spheres stay opaque and fade towards the
  canvas colour, keeping background edges from showing through their bodies.
  Unrelated edges become fainter during selection; state marks and dark mode
  retain their existing treatment.
- Fixed: Map selection places the chosen node and direct neighbours in front
  of unrelated nodes, with incident edges above spheres. Unrelated roots now
  step back and related deep nodes stay clear. Background blur, two-ended edge
  clearance and separate evidence-hover targets preserve node gestures; clearing
  selection restores ordinary order. Native focus and graph-order Tab traversal
  are retained while painting order changes.
- Changed: Map selection keeps fixed paint layers and moves only newly related
  edges and nodes; one background-edge layer carries blur. This removes the
  dense-graph selection regression without changing the visible relation order.
  Panning skips unchanged blur-size style writes.
- Fixed: Map node accessible names include monitoring/unread state; disputed
  relationship tooltips identify the conflict while retaining evidence dates.
  Shared local/unread/neutral badges use darker fills with unchanged meanings.

Validation: integrated 0.20.0 candidate (2026-09-28, local working tree):
the complete native Zotero suite passes 831/831 on the current source and test
revision. The four-window theme regression now keeps its window visible during
theme switches; earlier hidden-window CSS waits were attributable to Windows
occlusion scheduling, not a Map data request. The full suite covers the new
frontier-source assertions. The hand-written GitHub release excerpt is under
10,000 characters; older validation remains below its marker in this section.
Native large Level 2-3 graphs, the reported real OpenAlex core-read case, and
other-platform visual acceptance remain untested.

Validation: release-note excerpt safeguard (2026-09-28, local working tree):
the proposed public excerpt is under 10,000 characters while the full section
retains its earlier evidence. Production build with source/test typecheck,
lint/documentation checks and staged record review pass. GitHub publication
and its asset checks have not yet run.

Validation: 0.20.0 release preparation (2026-09-28, local working tree):
the production XPI builds with source/test typechecking, and format, lint and
documentation checks pass. The XPI manifest names version 0.20.0, the expected
add-on ID and the single update URL; the generated update manifest points to
the immutable v0.20.0 XPI. Published-asset and clean-install/upgrade checks
remain open until the release workflow finishes.

<!-- github-release-notes-end -->

Validation: published 0.20.0 acceptance (2026-09-28, GitHub Release):
main CI and the tag-gated release workflow passed, including the hosted Zotero
suite, lint, release-record check and production build. The published
`citation-tracker.xpi` was downloaded independently: its manifest identifies
version 0.20.0, the expected add-on ID, update URL and Zotero compatibility.
The published `update.json` names the immutable v0.20.0 XPI; its SHA-512 hash
matches the downloaded asset, and GitHub's SHA-256 digest matches the same file.
Evidence: [main CI](https://github.com/wangshang-one/zotero-citation-tracker/actions/runs/36415277097),
[release workflow](https://github.com/wangshang-one/zotero-citation-tracker/actions/runs/36415642806),
[versioned release](https://github.com/wangshang-one/zotero-citation-tracker/releases/tag/v0.20.0).
A manual clean install, restart, context-menu/Citations Center check and
upgrade over 0.19.0 remain untested on a real Zotero profile. The optional
cross-device sync has not been exercised on two real devices.

Validation: Map layout and refresh follow-up (2026-09-28, local working tree):
the native relationship suite passes 90/90, including a 205-node retained-
layout case, required-source frontier assertions and a real popup-scroll
rerender. Source/test typechecking, production build and lint/documentation
checks pass. The popup retained scroll without a code change. Physical desktop
review of dense Level 2-3 layouts and refresh performance remains open.

Validation: numbered and breathing core reticles (2026-09-28, local working
tree): the focused native relationship-window suite passes 89/89. Renderer
assertions cover ranks 1/2/3, single-set tick geometry, stable
labels, clearance from unread coronas and removal of the promoted-core circle;
the hosted Map checks theme-aware colours without rebuilding or restarting
motion. Production build with source/test typecheck and lint/documentation
checks pass. Dense real-profile spacing and perceived breath strength still
need desktop review; the preceding 830/830 full-suite result applies to the
earlier Map revision, not this marker change.

Validation: Map overview/refresh/reveal follow-up (2026-09-28, local working
tree): full native regression passes 830/830 and the separate
relationship-window suite passes 89/89 on the final code. New tests cover selected-edge priority beyond 2,000 lines,
automatic frontier work after Refresh following a manual Pause, navigation
cancellation of a pending refresh, and the native hidden-selection reveal
action. Production build with source/test typecheck,
lint and documentation checks pass. Native Level 2-3 latency and memory,
large selected neighborhoods, and the reported real OpenAlex case still need
desktop verification; the drawing cap is not a measured capacity target.

Validation: promoted-core Map progress fix (2026-09-28, local working tree):
the full native suite passes 827/827, including a two-page 120-work promoted
citing read, a completed-progress-row assertion and a fullscreen Pause
visibility/click check; the separate native
relationship-window suite passes 88/88. Production build with source/test
typecheck and lint/documentation checks pass. The reported real OpenAlex paper
and its Pause interaction still require desktop verification.

Validation: Map node-card action rows (2026-09-28, local working tree):
relationship-window regression passes 88/88, including a row-grouping
assertion; production build with source/test typecheck and lint/documentation
checks pass. The two core buttons have not yet been visually reviewed in a
live Zotero window at narrow widths.

Validation: multi-hop Map first implementation round (2026-09-28, local
working tree): source/test typechecking and the complete native regression
suite pass 826/826, including new frontier/core/overview tests and updated
native card/lifecycle assertions. The serial reader, base/branch pause,
promotion path, Level reduction and year-ring radius repair are covered by
automated tests. Lint/documentation checks, the production build, local XPI
export and the strict task-range record check pass. Physical desktop acceptance
of Level 2-3 layout, lobe
readability, keyboard use, recent-year context and large-network latency is
still open; the provisional 200-node/2000-edge drawing bound is not a measured
capacity target. No release or cross-device sync claim follows from this run.

Validation: Map theme/state/badge trial (2026-09-27, working tree after
`4ce110c`): full native regression passes 819/819; the focused relationships
suite, now including shared presentation tests, passes 84/84 in Windows Zotero
10.0.3. Manual light/dark preferences update native computed gradient/head
colours on synthetic surfaces while preserving SVG identity, camera, synthetic
pointer capture, animation phase, popup scroll and focused action. Deep selected
contours and shared popup badge colours are checked in both themes; badge
creation and library-status refresh meet the base white-text contrast target.
An initial SVG-display assertion and missing test localization binding were
corrected before the passing revision. Lint, source/test typechecking, production
build/local export and strict record checks pass. Physical OS switching,
screenshot appearance, actual system forced colours, native screen-reader
behaviour, composed dimmed-text contrast and other-platform validation remain
open. Existing interaction/session regressions pass; no FPS or accessibility
conformance claim is made.

Validation: light-only halo/corona calibration (2026-09-27, subsequent working
tree): focused native regressions pass 84/84, including computed light/dark
gradient colours and combined deep monitored/unread halo opacity across theme
switches. Lint, source/test typechecking, production build and local export
pass. The earlier 819/819 full run applies to the preceding theme implementation;
it was not repeated for this CSS calibration. Dark appearance is accepted by
the user; revised light appearance and the untested platform/accessibility
scope above remain open.

Validation: light opaque-body trial (2026-09-27, subsequent working tree):
focused native regressions pass 84/84. Computed-style checks cover opaque light
deep/dim bodies, canvas-coloured wash, weaker unrelated edges and retained dark
opacity across repeated theme switches; existing camera/focus/scroll continuity
checks still pass. Lint, source/test typechecking, production build/local export
and strict record checks pass. Full-suite evidence remains scoped to the earlier
theme revision; desktop appearance of this trial has not yet been accepted.

Validation: selected-neighbourhood layering repair (2026-09-27, subsequent
working tree): full native suite passes 820/820 on the final repeat; focused
relationships pass 85/85. Tests cover foreground/background order, unrelated
root dimming, switching/clearing selection, stable node/edge identity, two-ended
and short unequal-radius curve clearance, native focus retention, graph Tab
movement/exit, theme materials and pointer hit rules. Old centre-start/first-edge
assertions were updated to the new contract; a Tab exit assertion now allows
native scroll-container focus. One full run timed out waiting for the native
theme fixture (819 pass/1 fail); diagnostic labels were added and the repeat
passed without increasing its wait. The intermittent timeout is not proven
resolved. Lint, source/test typechecking, production build/local export and
strict record checks pass. Desktop blur/crossing appearance, actual pointer and
keyboard entry gestures, dense-case frame rate, forced colours and other-platform
acceptance remain open; synthetic timings do not establish physical FPS.

Validation: native theme-timeout investigation (2026-09-28, test-only revision):
phase/timer/visibility diagnostics and four consecutive native windows were
added without extending the 4-second waits. Diagnostic full suite passes
823/823 before the occlusion A/B addition; focused relationships pass 88/88
with the controlled comparison. In Windows Zotero 10.0.3, occlusion-enabled
hidden windows show approximately 950-991ms CSS-material waits after a fast
native media-query change, while disabling occlusion in the isolated test
process keeps the window visible and reduces those waits to 0-41ms. Polling
continues normally during the delay. The original generic timeout message
cannot establish which phase exceeded 4 seconds; that exact spike was not
reproduced. This confirms a host scheduling factor, not a plugin redraw/data
failure. One later launcher exited before tests and left the isolated profile
locked; only command-line-verified test processes and descendants were stopped
before rerunning. Theme and occlusion preferences are restored; user Zotero
and product runtime were not changed. Test typechecking, lint/build/export and
strict record checks pass; physical system-theme/other-platform scope remains
as previously recorded.

Validation: Map selection-layer optimization (2026-09-28, subsequent working
tree): the native full suite passes 823/823 and focused relationships pass
88/88 on the fixed-layer revision. The same Windows Zotero 10.0.3 synthetic
200-node/2000-edge fixture records five selection samples of 1.25-3.18ms
versus 27.76-55.76ms in preceding layered runs; rendering samples are
51.68-56.84ms. These include synchronous layout reads but do not establish
paint frame rate. A proposed Tab-entry guard and synthetic direct-entry test
were withdrawn when the unfocused SVG fixture did not dispatch the focus event
they depended on; runtime keyboard handling retains its previously tested
state. Physical crossing pointer gestures, theme/blur appearance, sustained
pan/zoom and actual keyboard traversal remain open.

- Fixed: sidebar paper cards clear native button gradient backgrounds and use
  the result cards' transparent idle surface, thin border and 8px corners.
  Selected fill and hover/keyboard cues remain; sidebar sizing and actions
  are unchanged.

Validation: A19 sidebar appearance follow-up (2026-09-27, working tree after
`4ce110c`): the focused native relationships suite passes 79/79. Computed
styles in the actual native document confirm no background image on idle or
selected sidebar cards, transparent idle fill and a distinct selected fill.
Existing card geometry, row reuse, footer, split and Map regressions pass.
Lint, source/test typechecking, production build/local export and strict record
checks pass. Desktop light/dark appearance and physical hover/focus review
remain open; this is not a screenshot or performance validation.

- Changed: trial frosted-glass pane footers use 16px backdrop blur, 150%
  saturation and 75% theme-background tint, adapting to Zotero's theme while
  retaining an opaque fallback for unsupported engines/reduced transparency.
  Notification timing, card positions and scrolling space are unchanged.

Validation: glass footer trial (2026-09-27, working tree after `4ce110c`):
the focused native relationships suite passes 79/79, covering existing footer,
list geometry, drag/fold and Map behavior. The initial test launcher exited
before running fixtures and left its isolated profile locked; after identifying
and cleaning only that run's owned instance, the regression completed. Lint,
source/test typechecking, production build/local export and strict record
checks pass. These checks do not establish blur rendering, light/dark visual
acceptance or scrolling/Map performance; those remain for desktop review.

- Fixed: sidebar and both result lists use 14px trailing padding without an
  extra final-card margin. Sidebar titles expose a full plain-text tooltip;
  accessible labels no longer include rich-title markup, retaining location
  and unread information. Visual title formatting and row reuse are preserved.

Validation: A16-A17 follow-up (2026-09-27, working tree after `4ce110c`):
the focused native relationships suite passes 79/79, including actual trailing
card geometry and rich-title tooltip/accessible-name assertions with retained
unread semantics and row reuse. The first run exposed an existing clipping-only
tooltip loop overriding the new tooltip; the passing revision removes that
loop. The previous review's claim that no tooltip existed is corrected in its
implementation reassessment. Lint, source/test typechecking, production
build/local export and strict record checks pass. Manual screen-reader and
other-platform acceptance remain open. Tall overlay footer behavior (A18)
remains a verification and discussion item; no footer behavior is changed here.

Decision: the user subsequently accepted footer coverage (2026-09-27) and
withdrew A18 from planned corrections. Footer visibility must preserve card
positions and scrolling space. No runtime change is needed for this decision.

- Changed: both Center panes share 14px base horizontal insets and symmetric
  native thin scrollbar gutters. The collapse toggle stays aligned with paper
  cards when the list overflows; the adaptive default includes the reserved
  space. Folded and fullscreen layouts keep their compact insets. After
  desktop review, the base inset was reduced from 20px and sidebar/result
  cards share an 8px gap.

Validation: initial 20px pane alignment follow-up (2026-09-27, working tree after
`4ce110c`): the focused native relationships suite passes 79/79, including
card/toggle alignment before and after overflow, symmetric pane insets,
folding, adaptive default fit, footer alignment and Map fullscreen/camera
regressions. An initial run exposed footer gutters missing from the shared
rule; they are included in the passing revision. A fixture element typing
error was corrected after that run. Lint, production build/local export,
source/test typechecking and strict record checks pass. Desktop visual
acceptance and other platforms remain open.

Validation: compact 14px insets and shared 8px card gap (2026-09-27,
working tree after `4ce110c`): the focused native relationships suite passes
79/79, including overflow alignment, adaptive default, folding, footer and
Map regressions. Lint, production build/local export, source/test
typechecking and strict record checks pass. Desktop visual acceptance and
other platforms remain open.

- Fixed: each retained Map reconciles its own last visible surface size on
  return and resize, preserving camera centre and zoom through hidden views,
  direction changes and fullscreen. Hidden zero sizes and repeated same-size
  notifications cannot overwrite the baseline or apply the scale change twice.
  Same-node card redraws restore the focused enabled action by session, node
  and action/direction; removed or disabled actions fall back to the card.
  Foreground ownership gates focus changes, preserving outside/background focus.

Validation: A14–A15 and window-count follow-up (2026-09-27, working tree after
`4ce110c`, retaining the earlier fixes): the full native suite passes 815/815;
the final focused relationships suite passes 78/78 after test-style cleanup.
New native fixtures retain deliberate pan/zoom through hidden resize, direction
return and fullscreen; check zero/same-size baseline handling and explicit Fit;
and restore both direction actions, disabled-action fallback and foreground,
container/outside/background focus. Window diagnostics captured Zotero's native
Progress window in the old unfiltered count. The corrected multi-window fixture
classifies the owned Center document, retains identities after closure, and
injects a real ProgressWindow without relaxing independent-window/reuse/reopen
assertions. It passes in the full run and repeated focused checks. The initial
lint run flagged three test-style violations; those were corrected. Final lint,
production build/local export and source/test typechecking pass. Physical
keyboard/pointer, other platforms, real OpenAlex and two-device acceptance
remain outside these isolated synthetic fixtures.

- Fixed: clearing References removes the model's visible selection before
  suspending its read, so queued renders and late callbacks cannot restore the
  previous list. Retained data remains available on reopening, with explicit
  Continue for an interrupted read. Sidebar popup commands check owner disposal
  and host closure when executed, including retained native menu entries.

Validation: A12–A13 follow-up (2026-09-27, working tree after `4ce110c`, retaining
the earlier fixes): the full native suite passes 813/813; after strengthening
the late-reply assertion to await the original cancelled read, the final focused
relationships suite passes 76/76. New fixtures keep the same window selection
through reset, drain queued renders and late transport, and reopen the retained
session for manual continuation. Native remote, direct-library and collection
menu entries execute while active and reject host closure/disposal. Initial
fixture failures required UI toolkit initialization and isolating retained menu
listeners from native popup visibility; an intermediate focused run also failed
the existing multi-window count assertion, which passes in both final runs.
Lint, production build/local export and source/test typechecking pass. Native
source deletion, physical pointer/platform, real OpenAlex and two-device
acceptance remain outside these synthetic fixtures.

- Fixed: leaving References suspends its selected read and releases active-read
  ownership; returning retains accepted data and waits for Continue. Confirmed
  imports keep their independent completion behaviour. Map loading now offers
  Pause for base and expansion reads, with stale/hidden/disposed control guards.
  MapPane final disposal disconnects its own resize observer, removes its local
  Escape handler and releases remaining renderer references despite failures.

Validation: A9–A11 follow-up (2026-09-27, working tree after `4ce110c`, retaining
the earlier fixes): the final full native suite passes 811/811. Lint, production
build/local export and source/test typechecking pass. New native owner/window cases
cover stopped References return and late metadata, explicit Map base/expansion
pause and continuation, stale controls and queued observer callbacks after
disposal. An initial focused run passed 73 cases and failed a new assertion
that expected a pending graph node to disappear; the graph correctly retains
that placeholder, so the assertion now checks its unhydrated metadata instead.
Physical pointer/platform, real OpenAlex and two-device acceptance remain
outside these synthetic fixtures.

- Fixed: returning to a Map resumes a read interrupted while loading by a
  view, direction or paper switch; already stopped reads still require Continue.
  Map teardown now releases remaining resources after fullscreen/layout or
  individual session cleanup failures. Internal Map/References callbacks honour
  owner disposal, and References hides and clears its region in a live document.

Validation: A6–A8 continuation (2026-09-27, working tree after `4ce110c`,
retaining the earlier fixes): the full native suite passes 807/807; after
strengthening exception/listener assertions, the final focused relationships
run passes 70/70. Native owner fixtures
exercise navigation pause reasons, repeated returns, cleanup exceptions and
retained buttons/direct callbacks; a native window fixture also switches away
during metadata loading and returns to the completed Map. Lint, production
build/local export and source/test typechecking pass. The first new-owner run
lacked its localization fixture and failed five cases; fixture initialization
and test typing were corrected. An intervening focused run failed the existing
multi-window resize case while a production build was also running; the final
sequential rerun passes that case and all others. Physical pointer,
real OpenAlex transport and two-device acceptance remain untested by these
synthetic fixtures.

- Fixed: failed Center initialization now releases resources acquired before
  the ready bridge exists. Teardown registration is immediate, preserves the
  normal release order and continues after individual cleanup failures.
  Disposed index/queue/view owners reject late work; the Map removes its Escape
  listener, restores fullscreen on live-document disposal, and References
  source matching no longer exposes a mutable registry.
- Fixed: Map sessions revalidate normalized paper identity on show, render and
  refresh. A changed or removed DOI releases both directions' old graphs;
  equivalent DOI forms keep the read. Empty sidebar lists now fit updated
  default headers without imposing that width on saved manual splits.

Validation: Decomposition-review follow-up (2026-09-27, working tree after
`4ce110c`, retaining the earlier fixes): the first focused relationships run
passes 64/64; the final full suite passes 801/801 after the live-document
fullscreen cleanup. New regressions inject initialization failures at all ten resource
registrations, verify ordered/idempotent cleanup, queued navigation revisions,
late scan/request disposal, native changed/removed/equivalent DOI graphs in both
directions (including DOI re-addition and refresh), live-document Map disposal
and empty sidebar fitting. `npm run lint:check`, final changed-file static
checks and `npm run build` pass, including source/test typechecking. Physical
pointer/platform acceptance remains outside these fixtures; synthetic
relationship transport does not establish real OpenAlex or two-device results.

- Fixed: Map interaction no longer rebuilds every node and edge when a node
  is selected or its popup card opens/closes. An unchanged graph, library
  index, filter and read/monitoring marks retain their drawing; changed facts
  still redraw. Dragging one node updates only that node and its incident
  edges. Full redraws format each distinct evidence timestamp once. Background
  check-status updates refresh actions without rebuilding unchanged sidebar
  rows, and divider sizing reads its geometry before writing the columns.
  Closing a layout disconnects its observer; suspending a graph releases
  its old edge DOM references. Sidebar renders now reuse unchanged rows and
  their rendered titles, dispatch actions with current paper data, and move
  rows only when their order changes. Citation cards also stay in place when
  unchanged. Detail rendering prepares normalized new/unread ID sets and
  list entries once, avoiding per-work scans and a second unused list model.

Validation: First window-responsiveness pass (2026-09-27, working tree after `4ce110c`,
including the sidebar shrinking fix): the native Map
fixtures check unchanged DOM identity on selection/card gestures and node
drag, compare selection colours with a full redraw, and measure synthetic
graph rendering. `npm test` passes 783/783, `npm run test:relationships`
passes 47/47, and `npm run lint:check` and `npm run build` pass, including
source/test typechecking. The first selection comparison failed only on
CSS class ordering; it now compares class sets and passes. The native resize
fixture confirms a check-status event still updates actions while retaining
the sidebar row.

Validation: Synthetic rendering on Windows, Zotero 10.0.3, five samples
per size in [the native SVG fixture](test/citationGraphSvg.test.ts): before
the responsiveness changes, 200 nodes/2,000 edges took 187.52–219.17ms per
full redraw in this session's preceding relationships run. The first
responsiveness pass's relationships run takes 57.78–89.72ms for full redraws and 1.72–4.66ms for
selection-only updates; 50 nodes/100 edges take 3.48–5.31ms and
0.28–0.51ms respectively. These measure renderer calls plus forced layout,
not paint/frame rate or the entire MapPane callback. Real-profile desktop
responsiveness, sustained dragging/zooming, and animated-frame timing remain
unmeasured.

Validation: Sidebar and detail continuation (2026-09-27, working tree after
`4ce110c`, retaining the earlier fixes): `npm test` passes 785/785,
`npm run test:relationships` passes 48/48, and `npm run lint:check` and
`npm run build` pass, including source/test typechecking. Native resize
fixtures observe zero child-list mutations on unchanged 260-row sidebar
updates and unchanged 100-card renders, and verify updated action data,
changed rich titles/unread marks, removal, reordering and reading anchors.
In the final relationships run on Windows/Zotero 10.0.3, the synthetic
260-row sidebar's first render takes 22.36ms and five reused updates take
1.51–1.92ms (renderer plus forced layout; not a controlled old/new benchmark).
The [classification fixture](test/citationClassification.test.ts) checks a
5,000-work mixed-ID snapshot and a later read-state change. Five samples in
the full run take 1.43–4.11ms to prepare and classify that snapshot;
measurements describe that lookup only, not complete
detail rendering or long-term library capacity. Real-profile keyboard/focus
and responsiveness acceptance remains unrun.

- Fixed: widening the Citation Tracker sidebar no longer prevents dragging
  the divider left or resetting it by double-click. The filter group now
  measures only its content rather than growing into the pane's spare space
  and turning the current width into a new minimum. Header fitting applies
  only to the adaptive default and its reset; manual splits may clip filters
  without a fixed minimum expanded width. A chosen ratio
  survives header updates and relayout. Lost capture or a move after the
  mouse button is released ends the drag; cancellation restores the previous
  split. Capture failure leaves no active gesture, and closing the window
  releases capture and restores the prior text-selection setting.

- Changed: the sidebar divider previews folding into a 36px strip at 60px
  and clears the preview at 84px. Release folds; dragging the retained divider
  right expands again. Folding is window-local and preserves the pre-drag
  expanded ratio. Escape cancels a drag; double-click unfolds and restores the
  header-fitting default. Dragging keeps the pointer's initial grab offset,
  updates once per animation frame and saves the expanded ratio only on release.
  Fold preview uses the strip and expand toggle with the existing highlighted
  divider line; removing the extra sidebar-edge highlight avoids two adjacent
  coloured vertical lines.
  Persistent focus after a pointer gesture no longer keeps the divider blue;
  only hovering or dragging highlights its line, with a separate keyboard
  focus outline.

Validation: Sidebar shrinking/reset (2026-09-27, working tree after
`4ce110c`): `npm test` passes 782/782 and `npm run test:relationships`
passes 46/46. The native resize regression checks the header minimum after
widening, left/right keyboard resizing and the actual pane width after
double-click. Its initial run failed because the fixture started near the
right pane's minimum-width clamp; lowering the fixture's starting ratio
leaves room for both directions. `npm run lint:check`, `npm run check:docs`
and `npm run build` pass, including typechecking both source and tests.
Desktop drag and double-click acceptance of the fixed build remains unrun.

Validation: Default/manual split separation and interrupted gestures
(2026-09-27, working tree after `4ce110c`, retaining the earlier fixes):
`npm test` passes 787/787, `npm run test:relationships` passes 50/50, and
`npm run lint:check` and `npm run build` pass, including source/test
typechecking. The [native resize fixtures](test/citationCenterResize.test.ts)
exercise controller pointer events against real window geometry, resizing
below the header to 320px, clipping filters, retaining the split through
rerender/relayout and collapse/restore, and restoring a complete default
header on reset. They also check capture loss, missing buttons, cancellation,
capture failure and disposal, including restored text selection and no
hover resizing. The first native run exposed an intrinsic sidebar grid
constraint; its track/header now allow the filter row to shrink. Synthetic
events stub only OS pointer capture. Physical mouse capture, app-switch
interruption and real-profile desktop acceptance remain unrun.

Validation: Free sidebar resizing and fold-preview interaction (2026-09-27,
working tree after `4ce110c`, including the earlier fixes): the final
`npm test` passes 789/789 and `npm run test:relationships` passes 52/52.
`npm run lint:check`, the final changed-file formatting/static checks and
`npm run build` pass, including source/test typechecking. The
[native resize fixtures](test/citationCenterResize.test.ts) verify retained
120px widths, 60px/84px preview hysteresis, release folding without changing
the prior expanded ratio, dragging the retained strip open, Escape and pointer
cancellation, folded keyboard arrows, double-click expansion/reset and
window-local folding. A controlled frame fixture verifies no grab-offset
jump, one width update for a move burst, no preference save while dragging
and a flushed final move on release. Tests use real native window geometry
and stub OS pointer capture/frame delivery; physical mouse capture,
app-switch interruption, threshold feel and real-profile frame timing
remain unverified.

Validation: Single-line fold-preview styling (2026-09-27, working tree after
`4ce110c`, retaining the earlier fixes): `npm run test:relationships` passes
52/52; `npm run lint:check`, `npm run build` and `npm run export:local` pass,
including source/test typechecking. The
extra sidebar-edge shadow is removed; the existing divider highlight and
8px hit target remain. The preceding 789/789 full-suite evidence applies to
the unchanged controller logic, not a new full-suite run. Desktop visual
acceptance of the single-line preview remains for the user to verify.

Validation: Divider colour cleanup (2026-09-27, working tree after `4ce110c`):
`npm run test:relationships` passes 53/53, including a new native regression
that retains actual divider focus through pointer release and checks computed
line colour/width after leaving, re-hovering and cancellation. Keyboard
focus-visible uses a separate outline. `npm run lint:check` and the final
`npm run build` pass, including source/test typechecking; the first build
found nullable computed-style results in the new test, corrected with the
fixture's native-element assertions. Physical pointer/Tab modality and the
user's installed-window visual acceptance remain unverified. No new full-suite
run is claimed for this controller change.

- Changed: a new, unread citation in the Map is now a breathing, gold-lit
  body instead of a thin red ring. The ring was two ellipses 2px wide
  changing opacity, which the user's desktop review found invisible in a
  crowded sky — the smallest mark in the drawing carried the loudest
  message. It is replaced by a gold corona reaching to 1.9 radii, one step
  outside the atmosphere, with the body and its glows pulsing a tenth over
  2.4 seconds. Gold rather than white because the atmosphere is white, and
  gold rather than the coral first tried, which measured about half the
  brightness on a near-black sky. The corona carries a dark shoulder on its
  inner side, which keeps it off the atmosphere and off a pale, much cited
  body; the hard 2.5px rim first tried for that job was drawn over the
  atmosphere's own peak and read as a black ring louder than either light
  it separated. On an alerting body the membership channel drops to two
  steps, yours or not, because the faint step cannot be told from the
  bright one beside a lit corona. The core paper's reticle now clears
  whichever glow the body actually carries. `prefers-reduced-motion` and
  the `FLARE_LIMIT` gate stop the breath and leave the corona at full
  reach, as they left the ring. The breath's period and phase come from the
  renderer rather than the stylesheet: every render rebuilds the nodes, so
  a click restarted every animation and flashed the coronas back to full
  brightness, and a redrawn body now resumes where the one it replaced was.

Validation: The Map's alert (2026-09-25, local working tree after
`055f885`): the full `npm test` run passes 781/781, with the node-encoding
fixture rewritten to assert the corona reaches past the atmosphere's
scale, that the body breathes inside its own group, that an alerting work
you hold keeps both lights with the corona's dark shoulder inside its own
gold, that the retired ring system and rim are absent, and that an
alerting core paper starts its reticle outside the corona, and that the
breath's duration and negative delay reach the animated elements. Removing the breath group fails that fixture
(780/781), so it covers the change and not just the code. `npm run
lint:check` and `npm run build` pass. The user confirmed on the desktop
that the breath runs and the corona reads in a crowded graph. Measured with
a temporary probe on the real window: the map host computes to
`display: none` while another view shows, so the breath does not run behind
the user's back. Not measured: frame timing in the native window, so
`FLARE_LIMIT` stands at the number chosen for the retired ring's cheaper
animation rather than a measured capacity for this one. Not run: a
screen-reader or reduced-motion pass, and a look at an alerting body at the
pale top of the citation scale, which no reviewed graph has held.

- Fixed: every dropdown button in the plugin's windows — View, Filter, and
  the Map's own choices — told assistive technology that its menu was
  permanently closed. The button carries `aria-haspopup="menu"` but the
  popup it opens is a native `menupopup` in the window's popupset, which the
  button does not own, so nothing updated `aria-expanded` when the menu
  opened or closed. It does now, the way the sidebar's collapse toggle
  already did. The popup also carries its button's marker, so the document
  says which popup belongs to which control.

Validation: Dropdown state (2026-09-25, local working tree after `09f17d6`):
the full `npm test` run passes 781/781 with a new assertion in the native
Center fixture that the View dropdown opens at `aria-expanded="false"`,
reads `true` while its popup shows and `false` once it hides. Removing the
two handlers fails that assertion. Not run: a screen-reader pass over the
window.

- Fixed: the Map's colour bar showed colours no node can take. The bar was
  drawn from the scale's raw stops while the bodies start a third of the way
  up it (`CITATION_SCALE_FLOOR`, so the least cited work still reads against
  the sky), so the bar opened on a near-black and every colour along it sat
  left of the count it names. It is now drawn by sampling the same scale the
  bodies sample, which is what its own comment claimed and what the colour
  helper was written for.

Validation: The colour bar's stops (2026-09-25, local working tree after
`c84c2a8`): the relationship suite passes 45/45 with a new assertion that
the bar's first stop is the colour a work at the bottom of the graph takes.
Reverting the fix fails that assertion — the bar opened on `rgb(0, 0, 4)`
where the least cited body is `rgb(127, 30, 107)` — so the fixture covers
the defect and not just the code. Not run: a desktop look at the corrected
bar.

- The Citations View's three plain panels — restoring saved details, a load
  failure, and no saved details to show — are one panel now. Each had built
  its own copy with its own inline styles, and the copies had drifted: the
  restoring panel was 560px wide where the other two were 640px, with a
  different title margin. They share `.cc-detail-message` in the shared
  stylesheet, so all three are 640px with the same spacing. Nothing else
  about them changes: the same title, the same message, Retry only where it
  was offered before.

Validation: One detail message panel (2026-09-24, local working tree after
`ed02d56`): the full `npm test` run passes 789/789, including the native
window fixtures that open the Center and drive its detail pane. Production
build, source/test typechecks, bundle audit and full lint/documentation
checks passed. Not run: a desktop look at the restoring panel at its new
width, which is the one visible difference.

- Upgrading now clears seven preferences the plugin stopped writing but
  never removed from the profile: `pluginPdfDiscovery`, retired in 0.18.x
  when OpenAlex became the only PDF source, and the six
  `citationCenterWindow*` / `citationPaperWindow*` size and maximized-state
  keys, retired on 2026-09-22 when windows stopped remembering their
  geometry. They changed nothing while they sat there — no code reads them —
  but they made a profile's stored state disagree with the plugin's. The
  existing obsolete-preference pass does the clearing, once, on the next
  start after the upgrade.

Validation: Obsolete preference cleanup (2026-09-24, local working tree
after `c4b667d`): the full `npm test` run passes 789/789, including a new
fixture that writes all seven keys into the test profile, runs the pass and
finds none of them left, then checks the pass records its version so an
upgraded profile runs it once rather than on every start. Production build,
source/test typechecks, bundle audit and full lint/documentation checks
passed. Not run: an upgrade over a real profile that actually holds these
keys.

- Both Centers now report a running read in a progress footer fixed to the
  bottom of the pane doing the work, per the user's request that each split
  region show its own progress. References Center's right pane gains the
  footer its design always specified but never received: an indeterminate
  bar while the reference list is read or refreshed, then **Resolved n of m
  references** as metadata hydrates in batches, hidden again (taking no
  space) once the read stops. Its navigator pane shows **Checking library
  status…** while the local library index is scanned, so Unresolved badges
  read as "not checked yet". The References Center read button is
  state-driven again at the user's decision (2026-09-23, reversing the
  2026-09-22 always-Refresh button): **Continue / Retry** after a pause, the
  per-run batch budget or a failure (resumes only the unresolved remainder),
  **Reload Source** after an identity change, otherwise **Refresh
  References**. Stopping a running read is one control and it sits with the
  progress it stops: the pane footer's **Pause** (`ReferenceCenterModel.pause()`
  wraps the session cancel, so accepted facts are kept), visible only while a
  read runs. The merge moved it there from the button; nothing offers two
  stop controls. The status line, quiet since
  2026-09-22, now also explains a stopped read — how many references remain
  pending or lack OpenAlex metadata — so Continue / Retry has a stated
  reason. Citations Center's first load of a selected paper's saved details
  now uses the same bottom footer as a refresh (title in the pane body,
  progress text, paging counts and Cancel in the footer) instead of an
  inline bar in the pane body; the footer's look moved into the shared
  stylesheet as `.cc-pane-progress`. The sidebar's Refresh All overlay is
  unchanged.

- Feedback now appears where the user is looking instead of in a fixed strip
  along the bottom of the window (user decision 2026-09-23, after a review
  of every bottom-anchored region in the three windows). Citations Center's
  card actions (Show in…, Add to Library and its failures) report inside
  their own card; sidebar, filter and Refresh All matters report in a slot
  under the sidebar filters; the selected paper's header actions, a
  read-only notice and a load failure report in a slot above its detail.
  References Center's own alert line takes the same inline look. The fixed
  window strip remains only for a document that declares no slot, which
  none of the plugin windows do now. The Citations Map's narrow-window
  bottom-drawer layout for the detail card is withdrawn, and so is every
  native window minimum, including Citations Center's earlier 948px one
  (user decisions 2026-09-23, so Windows snap layouts can tile the three
  windows on any screen): a window now shrinks as far as the operating
  system allows, and each layout copes instead. Both Centers keep their
  pane minima and scroll sideways in their host when narrower (References
  Center gains its own scroll host with a 720px layout minimum; Citations
  Center's existing horizontal scroll now applies to any narrow window, not
  only a narrow screen), the Map's floating cards are capped at the surface
  width minus their insets and shrink with the window, and every window's
  left column collapses to a narrow toggle strip for that window's session
  — the Citations Center paper list (its divider hides, the split ratio is
  kept for re-expansion and stays the only remembered layout preference),
  the References Center navigator, and the Map's controls, which move from a
  toolbar row into a collapsible left column with one control per line and
  Back paired with its history chevron. Toolbar rows in every window no
  longer wrap when the window narrows: buttons keep single-line labels and
  a row that no longer fits is clipped at its end (navigator/sidebar rows,
  card actions and the Map's expansion strip still wrap).

- Fixed, from the user's desktop review and an audit of every status
  surface (position, trigger, progress, errors, completion, button state):
  References Center's filter/read toolbar row collapsed to zero height once
  the reference list overflowed the pane — a clipped row has no automatic
  minimum height inside the column flexbox — hiding the filters and the
  Refresh / Pause / Continue button; the pane's children no longer shrink.
  References Center's action and existing-copy messages now carry the shared
  × dismiss and clear when another source paper is shown instead of staying
  forever; Citations Center clears the detail-pane message slot when the
  selected paper changes; a Citations Map action failure now stays in the
  notice area until the next action starts instead of being wiped by the
  next render; and the paused-refresh status line no longer claims that no
  reference list has arrived when retained results are on screen. The
  progress footers themselves measure at the bottom of their panes in a
  fresh profile; a footer sitting just below short content is the cached
  same-version stylesheet noted in the handoff.

- From the user's next desktop look (2026-09-24): the corner buttons are
  bare symbols like a title bar's — no frame or fill, thinner strokes, a
  faint tint under the pointer; Fit to View (and the opening view) now
  includes the rings and their year labels in the graph's extent, so the
  outermost ring is whole and the graph is centred both ways instead of
  being framed by its nodes alone, which cut the bottom ring off; and an
  edge's arrowhead takes the edge's colour, so a selected node's upstream
  (orange) and downstream (blue) lines no longer end in white heads.

- A Map now draws the core paper's own edges like any other (user
  decision 2026-09-24, reversing an earlier call that they repeated what a
  node's membership already said). At a twelfth of an ordinary edge's
  weight they were invisible, so each map hid the very relation it is
  named for: a References Map drew none of the thirty-one references it
  had read, and only the cross-citations between those references showed,
  which made the core paper look unconnected.

- A Map's arrows now **follow the citation forward in time** (user
  decision 2026-09-24): an arrow leaves the work that was cited and points
  at the work that cites it. A **Citations Map's arrows therefore spread
  out of the core paper** into everything that has picked it up, and a
  **References Map's flow inward** from everything it was built on, each
  matching what its map is named for. They used to point the other way,
  at the work being cited. The rule stays a property of the edge rather
  than of the map, so it reads the same on the cross-citations that belong
  to no root, and the edge record keeps its own citing-to-referenced
  orientation: only the drawing is reversed.

- A Map's edges now stop where they should, and bow by a share of their
  own length (user review 2026-09-24, from a graph whose arrows floated in
  open space, and the user's question about three works on one line). The
  old curve was cut back 19 graph units at its start and 22 at its end and
  bowed a fixed 12 units sideways, while the nodes are measured in screen
  pixels: the gap therefore grew with the zoom and with whatever scale a
  graph happened to fit at, so a four-node graph fitted at the camera's
  minimum turned that 22-unit cut into about 80 pixels, any edge shorter
  than 41 units drew backwards, and the fixed bow swung wildly on a short
  edge while vanishing on a long one. Now the gap is the target node's own
  radius plus 4 pixels, the arrowhead is 8 pixels whatever the line's
  weight, and both are recomputed when the zoom changes the scale, so they
  look the same on a four-node graph and a fifty-node one. The start is no
  longer trimmed at all, since a node's disc is opaque and drawn over the
  edges and so hides its own end of the line. The bow is 12% of the chord
  capped at 24 pixels: the ring layout puts three works on one line
  routinely — every base node is collinear with the core paper, as is
  anything sharing its angle on another ring — and straight edges then lie
  on top of each other, with the line from C to A appearing to stop at the
  B it passes under, since node discs are opaque. An edge whose two nodes
  already cover each other is hidden instead of drawn as a stub. The bow's
  cap is 40 pixels, so an edge leaves its chord by up to 20: the year
  rings put works of the same month in different years at the same angle,
  which lines them up with the core paper, and a radial edge has to pass
  outside them. A selected node's own edges are lighter than they were,
  1.5 pixels at three quarters opacity, because a core paper with forty
  citations lit forty opaque lines converging on one point and buried the
  graph; their colour alone already separates them from the dimmed rest.

- **A Map node is a small sphere.** The whole symbol vocabulary is
  rebuilt (user decision 2026-09-24), replacing the ring, the centre dot,
  the monitoring halo and the red star. The Map reads as a model of a
  solar system, the year rings its orbits, and the encoding follows that:
  two questions, each with its own channel family.

  A body's **size and colour** are both how often the work has been cited,
  on a black-body ramp where a hotter body has been cited more; a work
  whose count is not known is an unlit grey rock. Its **atmosphere** is
  what the work is to you, in three ordered steps: absent when it is not
  in your library, faint for a copy you hold, bright for one you monitor.
  That one channel replaces the dot and halo that marked the same bodies
  twice in a library where nearly every copy is monitored. A new, unread
  citation carries a **red ring system** that breathes slowly, three
  redundant cues in one mark: the silhouette, which survives a screenshot
  and a colour-blind reader, the red, and the motion. The breath stops
  under the system's reduced-motion setting and past thirty flaring
  bodies, and the red ring stays either way, so motion is never the only
  carrier. The body keeps its own citation colour under the ring, so an
  alert no longer costs the work its standing, which the solid red star
  did.

  The core paper now has **no mark of its own**: it is the body at the
  centre of the rings and reports its own citations and library status
  like any other, so the last deliberate exception in the node encoding is
  gone. A **selection no longer repaints anything's resting marks**: it
  dims what it does not touch and lights its own edges, and only the
  selected body takes a contour. The Map's frame is a **fixed dark sky in
  either theme**, because the shading, the atmosphere and the black-body
  scale all need one; the popup card keeps the window's own theme, being a
  panel over the sky rather than part of it. Bodies run from 10 to 20
  pixels, the floor being what the sphere shading needs to read. The core
  paper is named by a **reticle** of four ticks around it: it was left
  unmarked first, on the ground that its position at the centre of the
  rings is unique, and a crowded centre made that too hard to find. Fixed
  from the user's first look at it, in which every sphere came out grey:
  the computed body colour was set as a presentation attribute, which any
  CSS rule outranks, so the stylesheet's neutral body for an unknown count
  covered it; it is an inline style now. The highlight and the atmosphere
  were toned down in the same pass so the body's own colour carries the
  scale and neighbouring glows do not merge into fog.

- Three more from the user's look at the spheres (2026-09-24). The
  citation scale **starts a third of the way along inferno** instead of
  just above its black: measured against the Map's sky, that black gives
  a contrast ratio of 1.13 and the stop above it 1.04, the worst point on
  the ramp, so the least cited bodies were invisible; 0.35 lands on a
  magenta at 2.03. It costs a third of the range, which is small under a
  logarithmic, adaptive curve, and it matters more than it would in a
  plain heatmap because the bottom of the scale is also where the bodies
  are smallest. The **atmosphere's bright band moved clear of the body's
  rim**, where it had been nearly lost against a bright, much cited body,
  which is where knowing you hold the work matters most. And the **year
  labels are painted after the bodies**, with an outline of the sky: a
  body at the January angle sits exactly where its ring's year is
  written, and covered four of eight labels on a real graph.

- Two more from the user's look at the coloured spheres (2026-09-24).
  **Edges carry more weight**: at 0.28 opacity a line rendered at a
  contrast of 1.63 against the sky, weaker than the faintest body at
  2.03, so the structure the graph is about sank under the bodies once
  they took saturated colour; at 0.45 it renders at 2.37, above the
  faintest body and below the scale's middle. And the **core paper's
  reticle is legible**: at 6 pixels beside a body of up to 20 it read as
  four specks, so its ticks are 12 pixels at nine tenths opacity.

- A Map's **year labels never cover a work**: they are drawn behind the
  bodies, and each sits close beside its own ring's line at a smaller size
  (user decisions 2026-09-24). Clearing the bodies by distance was tried
  first and failed on association: a body at the January angle sits
  exactly where its ring's year is written, so the label had to sit well
  outside the ring, and with the clearance capped at a share of the room
  to the next ring it landed nearly half way there and read as floating
  between two rings. A body can cover a label, which is the accepted
  cost. A month dial was asked for in the same round and
  declined: works on a ring are always ordered clockwise by date, but
  their exact angle is the date's own only while the ring is sparse enough
  to keep neighbours apart, about 25 days on the innermost ring, so a dial
  would be false on most rings of a real graph.

- The window is called **Citation Tracker** (user decision 2026-09-24).
  "Citations & References Center" described where the window came from,
  the 2026-09-23 merge of two windows, rather than what it is: one
  workspace for a paper's citation neighbourhood in four views. The
  product name is also what is wanted in the taskbar, since this window is
  the plugin's main surface. The Chinese locale uses the same name rather
  than a translation, and the global menu entry reads Open Citation
  Tracker. Identifiers are deliberately unchanged: the window type,
  element IDs, preference keys and file names all keep their old spelling,
  as they did through the earlier renames.

- **Titles keep their subscripts and superscripts** (user report
  2026-09-24, on a sidebar row that read
  `GaAs<sub>0.51</sub>Sb<sub>0.49</sub>/InP`). Zotero keeps a small markup
  set in a title field and renders it everywhere it shows a title; this
  plugin printed it. It is rendered now, in the sidebar, the paper block,
  both panes' cards and the Map's node card, through the same renderer
  Zotero's own tab bar and item tree use, so a title looks the same inside
  this plugin as outside it. Where a title is plain text — an accessible
  label, a tooltip, the Map's hover text — it is the words without the
  tags.

- **A citation or reference you hold shows your own copy's title.**
  OpenAlex flattens a title's markup before the plugin sees it and
  sometimes leaves a scar, such as `Ho3+-Doped` or `Pr:LiYF 4`. That loss
  is upstream and cannot be undone, since guessing which digits were
  subscripts would wreck `2-GHz`, `4H-SiC` and `1195 nm`; what can be done
  is to prefer the better copy already in hand. It also ends a split where
  one paper read one way in the sidebar and another in its card. A work
  you do not hold still shows OpenAlex's text.

- Every menu that offers the four views now names them in **one order**,
  the View dropdown's (user decision 2026-09-24). The item menu in
  Zotero's main window, the Citations pane's card menu and the References
  pane's card menu had each hard-coded their own, and had drifted: the
  dropdown groups by direction, Citations List then Citations Map then
  References List then References Map, while all three menus grouped by
  form. They also read the same words now, "Open in …", where the card
  menus used to say "View This Work's …". All four read one list, so they
  cannot drift again.

- Two more from the user's look at a 147-citation graph (2026-09-24). The
  **alert ring is brighter and carries a casing**: on an orange body the
  old red measured a contrast of 1.03, invisible, and that is exactly
  where it matters, since a much cited new citation is the interesting
  kind. Brightness alone could not fix it, because the citation scale
  spans the whole lightness range and the ring has to cross it, so every
  brighter red bought the orange band and lost the pale top; the best
  single red managed 1.25. The ring is a bright red over a casing of the
  sky, which answers the bright bodies at 5.86 against orange and 17.62
  against the palest. And the **monitored atmosphere is stronger**, since
  it read too close to the library step it has to be told apart from.

- A Map node is now **coloured by its citation count** as well as sized
  by it (user request 2026-09-24: the size alone was not vivid enough, and
  a radius between 6 and 18 screen pixels is hard to judge at a glance).
  The scale is matplotlib's **inferno**, one of the perceptually uniform
  colormaps built for its version 2.0, running black through purple and
  red to bright yellow; a first attempt washed the node in a single violet
  and covered too little range to read. Colour and size use the same
  square root, so they always agree. A perceptually uniform ramp crosses
  most of the spectrum, so it meets two of this window's colours by
  construction: the selection's upstream orange and downstream blue are
  strokes while the scale is a fill, and an unread citation keeps its own
  red on a star, which is a different shape. Neither the core paper nor an
  unread star takes the scale, and nor does a work whose count is not
  known, since the bottom of an intensity scale would claim it was barely
  cited. A **colour bar** in the frame's bottom-left shows the scale,
  built from the same stops the nodes sample.

- That scale now **belongs to the graph** rather than to the plugin (user
  question 2026-09-24): its top is the highest citation count any work in
  the graph is known to have, and the colour bar names that number instead
  of a fixed 1000. A fixed ceiling bought comparability between graphs,
  which is not a task here since the exact number is in the node's card,
  and it cost the scale its range: a graph whose works all sat under fifty
  used the bottom fifth of it, and every classic above a thousand shared
  one colour. The curve is logarithmic now, which is how citation counts
  are distributed and what makes an adaptive top safe — under the square
  root it replaced, one classic of fifty thousand would have left a
  hundred-citation work indistinguishable from an uncited one. A graph in
  which no count is known has no scale, so nothing is coloured and the bar
  stays away rather than claiming a range. Narrowing the filter does not
  move the top, which is read from the whole scope.

- Map nodes are **bigger** (user request 2026-09-24): a work with no
  known citations is 6 pixels across the radius instead of 4, one with a
  thousand or more is 18 instead of 14, the centre dot is 3 instead of
  2.5, an unread citation's star is at least 9 instead of 6 and the core
  paper at least 10 instead of 7. Nodes keep their screen size at every
  zoom, so a busy ring crowds more at the opening fit; zooming in is the
  remedy, since the rings are measured in graph units and Fit cancels any
  widening of them.

- A Map's node answers two different gestures (user decisions 2026-09-24,
  in two rounds). **Clicking a node reads the graph**: it selects the node
  and colours what it cites orange and what cites it blue, with nothing
  drawn over them. **Right-clicking a node opens its card over the
  graph**, in place of the card that used to fill below it in a scrolling
  stream; the context-menu key on a focused node does the same, and no
  native menu opens over the graph. The pane is the frame alone: nothing
  scrolls, the wheel zooms anywhere in it, and nothing is drawn over the
  graph but the two corner buttons. The card carries the work's title,
  authors, date · venue and DOI, four figures — Cited By on OpenAlex,
  Cites in Map, Cited in Map and Published — the In Library / Monitored /
  New Citation badges with the location, and the actions, where Expand
  reads **Continue** for a branch that stopped short. It closes on its ✕,
  on Escape, or on a click anywhere outside it; that outside click is
  consumed where it lands, so it can never select another node by
  accident. Closing the card **keeps the node selected**, so the orange
  and blue colouring of what it cites and what cites it — which the card
  had been covering — stays readable; clicking the empty canvas clears the
  selection and right-clicking the same node reopens its card. Opening the card
  moves the focus into it and closing it hands the focus back to the node.
  The graph card is retired: the operation in progress is the footer's
  progress row, an interrupted root read is a footer status with its own
  Continue, and branches that stopped short are counted there, with their
  Continue and Collapse on the cards of the nodes that own them.

- The Map now shows what the rest of the plugin knows about a paper (user
  decisions 2026-09-24, after finding it drew nothing for unread citations
  or monitoring): a node stays a white ring sized by its OpenAlex
  citations; the centre dot for a copy in the library is white now; a
  **thin outer halo** marks a monitored paper, hugging the node 3px
  outside its ring and carried only by a monitored paper — the user's
  review of the first geometry (5px, and the core paper always) found a
  second ring drawn around half the graph, since in a library where
  nearly every copy is monitored the halo and the centre dot mark the same
  nodes; an **unread citation** of a
  monitored paper in the map is drawn as a **red five-pointed star** in
  place of its ring (never under 6px, the centre dot kept when the copy is
  in the library); and the **core paper is the one filled node**, in the
  paper block's colour with a white stroke. Monitoring is a shape rather
  than a colour because blue already means downstream in the Map and
  in-progress in the status column, and green means unread in the
  collection tree. A drawn key of the five marks was added and withdrawn
  the same day at the user's request, with the graph's summary line beside
  it: both crowded the graph, and the marks are named where a node is
  asked about. The hover text and the node card say Monitored and New Citation
  in the cards' words, the Citations Map's filter offers **Unread
  Citations** with its count (the References Map hides it), and marking a
  citation read or changing monitoring re-draws the shown graph.

- From the user's desktop look at a paper with new citations (2026-09-24):
  a small Map — one or two year rings — sat in the left third of the frame
  instead of its centre. The camera's minimum size (400×300 world units,
  so a one-ring graph is not blown up) grew from the frame's top-left
  corner; it now grows around the graph's centre, so every graph opens and
  fits centred whichever entry drew it. The Map's filter counts no longer
  include the core paper (the List said 4 citations while the Map said
  5). The right pane's Unread choice is renamed **Unread Citations**: the
  sidebar's Unread counts papers, this one counts the selected paper's
  citations. Mark as Read no longer empties what the user is looking at:
  under Unread Citations the marked card stays in place with its badge
  cleared and the count telling the truth, and the selected paper stays in
  the sidebar's Unread list reading as read (its chip count drops), each
  until the user navigates — another paper, or the filter chosen again —
  applies the new state. The three looks that had shared one Highlight
  fill are told apart: selection (the sidebar row) and pressed filters
  keep the fill, a card's main action (Add to Library…) takes an accent
  border and weight instead, and the Filter dropdown looks pressed while a
  narrowing choice is active in any view, so a filtered list is visible at
  the control.

- A grip under the Map frame for dragging its height (added and withdrawn
  the same day, 2026-09-24): the user's desktop look found it did nothing
  visible, since the frame already fills the pane and only an upward drag
  could shrink it, and chose to drop it rather than give it a job. The
  frame has no handle; the node and graph cards below it are reached by
  scrolling the stream, and the frame's height is the pane's. On
  the year rings, the root's own neighbourhood now sits at each work's
  date angle within the year (1 January at the top, clockwise) when that
  keeps neighbours a label cell apart — a lone work of July sits at the
  bottom of its ring instead of every single work lining up at the top —
  and spreads evenly by date as before when it does not.

- Fixed: after Maximize and Restore the panes were not laid out for the
  new width in the test host (no resize event reached the window, and the
  size-mode change arrives before the layout has its new width); the layout
  now observes its own size. Found while trying an opening maximized by
  default, which the user withdrew the same day (2026-09-24) because a
  zoomed window is not the macOS convention: the Center keeps opening
  centered at the shared computed geometry.

- From the user's desktop look at the stream (2026-09-24): the corner
  cluster is two icon buttons — **Fit to View** (a ring with a dot: the
  whole graph centred in the frame at a fitting size, the view a graph
  opens with; Center on Paper is folded into it) and **Fullscreen** drawn as the main
  window's own maximize glyph (one square), its Exit state as the restore
  glyph (two overlapping squares), so the pair reads like the title bar
  (the earlier symbols read as arbitrary); the
  frame fills the pane's height instead of reserving 160px for the node
  card's head, and a new selection no longer scrolls the stream — the map
  is the point, the cards below are reached by scrolling; and the pane
  footers overlay the bottom of their pane instead of taking a grid row,
  so a progress row or notice covers the content's last lines rather than
  shrinking the content above it (the footer paints an opaque background).

- The Map's pane is a scrolling stream and the left pane is the paper
  list again in every view (user decision 2026-09-24, reversing the
  previous day's cards in the left pane: the left pane is the primary
  sidebar and the Map, one function of the right pane, must not borrow it;
  the graph exists to show the citation structure and the node card is a
  supplement). The stream: the framed graph first, kept at the pane's
  height minus 160px (never under 360px; the whole pane in fullscreen) so
  a card's head stays in view; then the node card while a node is selected
  (details, citation count, in-map links, Show in Collection, Official
  Page, OpenAlex, Set as Core Paper, Expand References / Expand Citing
  Works, Collapse), which a new selection scrolls into view and a cleared
  selection removes; then the graph card (summary line, active operation,
  Continue for an interrupted base read, branches with Continue and
  Collapse). The wheel zooms inside the frame and scrolls the stream
  outside it, or inside it with Shift. No floating card remains, in
  fullscreen either.

- The Map views' left pane is now two cards in the list's place (user
  decisions 2026-09-23: the list was idle there and the floating node card
  hid the graph, and the top strip with the selected node's title and
  Expand buttons repeated the card): the **core paper's card** — the paper
  block, a summary line (works, years span, in-library count), the active
  operation, Continue for an interrupted base read and one row per branch
  with Continue and Collapse — and the **node card**: the selected node's
  details plus its OpenAlex citation count and in-map links, and its
  actions, now including Expand References / Expand Citing Works and
  Collapse; with nothing selected it shows a hint. The list, its filters
  and Check All hide in the Map views; the expansion strip and the
  floating card are gone outside fullscreen, where the node card still
  floats (fullscreen's design is open). Set as Current Paper is renamed
  **Set as Core Paper**; a click on the empty canvas clears the selection.

- The Map views no longer show the paper block above the region (user
  decision 2026-09-23: it repeated what the left list says and took the
  graph's room). The framed region now starts at the pane's top, level
  with the left list's first row, with the expansion strip above it only
  while it has entries; Set as Current Paper still selects the node's work
  in the left list.

- Fixed, from the user's desktop check of the year rings: dragging the
  centre paper moved it off the rings' centre while the rings stayed
  around the point it left, which read as nonsense. The root cannot be
  dragged off the centre any more: dragging it pans the canvas like the
  background, and a click still selects it. The user's next look found
  every other node could still be dragged off its ring, which lies about
  its year: a drag now slides the node along its ring — the angle follows
  the pointer, the distance from the root is kept — so the rings stay true
  while the user can still untangle a crowded arc.

- Map information design, version 1 (user decisions 2026-09-23, after the
  desktop look at the readable rings: "the problem is not the form but the
  information density; we want the structure and the trend"): nodes carry
  **no label** (at their size a label meant nothing); the rings are
  **publication years** instead of exploration levels — one dashed ring
  per year present, nearest to the root's year innermost, undated works
  outermost, labelled at the top — so the graph reads as a time axis; a
  node is a **ring sized by its OpenAlex citation count** (`cited_by_count`
  joins the relationship reads; 4px for none or unknown to 14px at a
  thousand, by square root), with a **green centre dot** for a copy in the
  library and a halo on the root; an expanded branch sits on its own
  year's ring as a wedge around its parent, drawn lighter; selecting a node
  colours what it cites (orange) and what cites it (blue), edges included,
  and steps everything else back; the hover text carries title, authors,
  year, venue, citation count and membership. The compact grid and the
  corner's layout switch, added earlier the same day, are withdrawn (rings
  only); the radial labels went with the labels.

- Map readability and a switchable layout (user decision 2026-09-23, after
  the first rings made a 50-citation graph unreadably small: horizontal
  labels under the nodes forced a 200-unit arc per node, Fit shrank
  everything to a few pixels, and root spokes plus cross-links formed a
  hairball). Nodes and labels now keep their screen size at every zoom
  (each node group is scaled by the inverse zoom, edges and ring guides use
  non-scaling strokes, Fit accounts for the label room), so zooming changes
  distances only; in the rings the labels point outward along each node's
  radius (flipped on the left half to read left to right), so a ring needs
  a label height per node instead of a label width; membership is the
  node's fill (filled in the library, hollow not, dashed unresolved) and no
  longer a text line, the words staying in the accessible label and the
  card; cross-citations are faint, a root-to-base spoke fainter still, and
  the selected node's edges light up. The corner cluster gains a Layout
  button (⊚ rings by level, ⌗ compact grid — the collision-spaced spiral
  the Map drew before the rings, restored as `placeGraphNodes`' grid mode)
  for the window session; a switch re-places the shown graph, giving up
  dragged positions, and fits it; other graphs follow when next shown.

- Fixed, from the user's desktop check: the left pane's header row (Recent,
  Monitoring (n), Unread (n), Check All and the collapse toggle) was clipped
  at the pane's default width — Unread's return pushed the row past the
  480px default cap, and the row's clip-at-the-end rule cut Check All and
  the toggle. The pane's floor is now its header row's natural width,
  measured in the live document (never below the shared 320px minimum), so
  the default and the remembered ratio never clip the row; a render that
  lengthens the row widens the pane to it; Home on the divider goes to that
  floor; only the user's own narrower drag clips the row.

- Map region, stage 2 (doc/archive/MAP_REGION_PLAN.md, now a record): the graph
  opens as **concentric rings by level**. The root sits at the centre; ring
  _k_ holds the nodes at exploration depth _k_ (the graph model's own
  levels, never citation cross-links); each ring's radius grows with its
  node count so neighbours keep a label cell apart and lies a fixed gap
  beyond the ring inside; ring 1 is ordered by publication date, newest at
  the top and then clockwise; deeper rings form wedges centred on the node
  whose expansion admitted them, pushed apart in angle order, newest first
  within a wedge. Faint dashed guides with a label (the view's direction
  for ring 1, Level _n_ beyond) are drawn around the root. Retained
  positions are untouched: a dragged node stays put, later nodes join
  their ring without moving the others. The user had asked whether a
  sphere would show the hierarchy; a 3D sphere was declined for the
  dependency-free SVG renderer (self-occlusion, worse drag and labels) and
  the rings give the same reading on the plane. `placeGraphNodes` now takes
  layout nodes (id, depth, parent, date) instead of ids.

- Map region, stage 1 (doc/archive/MAP_REGION_PLAN.md, user decisions 2026-09-23):
  in a Map view the selected paper's block stays above a framed region that
  fills the rest of the pane inside its inset (at least 240px tall), so the
  graph no longer hides the paper it is drawn around, and Set as Current
  Paper redraws the block to the new paper. The region follows the left
  pane's collapse, the divider and the window through a `ResizeObserver`
  that keeps the graph's centre and scale. Three symbol buttons in the
  region's corner replace the button row's Fit View: ◎ Center on Paper
  (the camera returns to the root at the opening scale), ⊡ Fit View and ⛶
  Fullscreen, an in-window mode where the region alone fills the Center
  window with its footer (the left pane, splitter, button row, block and
  strip hide; the layout columns collapse) until the button (now ⤡) or an
  unconsumed Escape restores the layout; leaving the Map views exits it and
  nothing is remembered. The node card now sits below the corner cluster
  inside the region.

- Fixed, from the user's desktop check: a paper window (opened from the
  item context menu) still put its paper at the top of the Monitoring
  list, so the list read as pinned instead of ordered. The focused paper
  now keeps its place in the publication-date order like every other
  paper, and its row is scrolled to the top of the list when the window
  opens or an entry selects it — the list shows where the paper stands,
  and scrolling up reaches the newer papers (user decision 2026-09-23).

- Switching the left list to Monitoring or Unread keeps the selected paper
  and scrolls its row to the top of the list (a scroll, never a reorder,
  so the papers around it stay a wheel-turn away); a selected paper the
  list does not hold — an unmonitored local item or a remote work — is no
  longer appended as a "kept for reading" row: the switch goes through, the
  list shows in full and the left footer briefly says the paper is not
  monitored, while the right pane keeps showing it (user decision
  2026-09-23). Under Recent an unmonitored paper still carries its kept for
  reading marker.

- Monitoring and Unread list monitored papers by **publication date,
  newest first** (user decision 2026-09-23): the former order — unread
  count, then last checked, frozen per window session so rows would not
  jump — gave a 260-paper Monitoring list no readable order. The key is
  the head of Zotero's multipart date field (`YYYY-MM-DD`, unknown parts
  `00`); undated papers sort last, ties fall back to the title, unread
  state and check times no longer move rows, and the per-window order
  snapshot is gone since the order is fixed. A focused paper window still
  puts its paper first; Recent keeps its history order.

- Refresh All is **Check All** (user decision 2026-09-23, after a review of
  what it refreshes: it is the monitoring pass — a full citation check of
  every monitored paper with available coverage, whichever filter or view
  is shown, the same work as Settings > Check Now, committing baselines and
  unread state — so the name says what it does and sits after the Monitoring
  and Unread filters it feeds). Its progress and failure strings say
  Checking; the behaviour is unchanged.

- The left pane's header row reads Recent, **Monitoring**, **Unread**,
  Refresh All under the Citations views (user decision 2026-09-23 from a
  desktop review): the second filter was labelled "All (n)", which did not
  say what it listed, and now names the monitored set; Unread — monitored
  papers with unread citations, with its count — returns after the Map
  merge's stage 1 had withdrawn it in favour of the Citations List's
  filter choice. The main-window View n New Citations entry opens the
  overview window on Unread again, as before the merge, and a paper window
  keeps its own filter. Unread hides with Monitoring and Refresh All under
  the References views, and an empty Unread list says so. Refresh All is
  unchanged pending the user's decision on what it should refresh.

- The View dropdown leads the right pane's button row again, before
  Filter (user decision 2026-09-23, after the Map merge: the placement in
  the left pane's header row was a mistake; the view belongs with the pane
  it switches). It is still the window's one global view with the four
  names, and the left pane's header row keeps its list filters and
  Refresh All following the view. The dropdown is no longer hidden with a
  collapsed left pane. The merge record carries the reversal in its
  notice.

- Map merge, stage 5 and closing review (doc/archive/MAP_MERGE_PLAN.md, now a
  frozen record): the Map window is retired. Deleted: `paperMapWindow.ts`
  (the window, its registry, routing and reuse rules), `paperMapRouting.ts`,
  `relationshipReveal.ts`, the collection map modules
  (`collectionMapSeeds.ts`, `collectionMapSession.ts`), `paperMap.xhtml`,
  `paperMap.css`, their fixtures and the 49 locale strings only the window
  used. Removed with them: the collection context menu's Open Collection in
  Map entry, the read-only `reveal` open intent with its neighbor and
  reference reveal machinery (`revealCitationCenter`, the neighbor notice, the References
  View's reveal request and its Show / clear-filter notice, the citation
  list's reveal planning), and the `citationWindowKey` hint on reference
  sources — a card's More… entries still prefer the originating window
  through the request's `windowKey`. The item menu's Map entries keep
  their DOI gate through a local helper in `hooks.ts`; the graph SVG scale
  fixture draws inside the Center document instead of the Map document.
  README, the product design (Map views and reads; collection maps
  withdrawn; the paper context menu), the roadmap, the checklist, the Map
  plans' window sections and the References plan's handoff section
  (historical notices), the implementation plan and the document index
  describe the hosted views; the merge plan is frozen with its two open
  questions resolved as proposed. The closing review found no further
  dead code beyond the source-matching helper's unused key parameter,
  which is removed.

- Map merge, stages 2–4 (doc/archive/MAP_MERGE_PLAN.md): the Citations Map and
  References Map are views of the Center. A new `MapPane` (`mapPane.ts`)
  hosts the graph canvas the Map window drew, the expansion strip (now
  leading with the selected node's Expand References / Expand Citing Works
  entries, then Continue for an interrupted base read and one row per
  branch) and the node card; the controller owns one `PaperMapSession` per
  paper and direction under the shared capacity budget (sessions off
  screen may be evicted and announce it; leaving a Map view pauses its
  read, returning resumes it). The button row in a Map view shows the
  graph's filter (All Citations / All References, In Library, Not in
  Library, applied to nodes), Show in Collection, Fit View and Refresh Map
  (orange while a read has failed); the Map footer carries the read's
  progress and brief notices. The node card is redesigned: title, date ·
  venue, DOI, the library badge with the location, the branch state, and
  at most four actions — Show in Collection / Library, Official Page,
  OpenAlex and Set as Current Paper (the work joins the list and is
  selected; the view stays, so the graph redraws around it). The item
  menu's Open in Citations Map / Open in References Map and the card
  menus' two Map entries open these views; the list entries read Open in
  Citations List / Open in References List. Stages 2 and 3 landed together
  and the card was written to stage 4's design directly, since the pane
  was built fresh from the parts that survive; the Map window still exists
  until stage 5 retires it.

- Map merge, stage 1 (doc/archive/MAP_MERGE_PLAN.md): the View dropdown moves to
  the first position of the left pane's header row and names the window's
  global view — Citations List, Citations Map, References List, References
  Map. Switching the view keeps the paper and selecting a paper keeps the
  view (the per-paper view memory is withdrawn). The left pane follows the
  view: Monitored and Refresh All leave under the References views, and the
  Unread sidebar filter is gone (the Citations List's Unread choice covers
  it; the main-window View n New Citations entry opens that choice). The
  right pane's button row loses the View dropdown and the Open in … Map
  button. Until the Map views are hosted in the window, a graph choice
  opens the selected paper's Map window in that direction and the dropdown
  returns to the current list view.

- Spacing and alignment (user review 2026-09-23): the paper block shows
  Monitoring since and Last checked on their own lines; the block, the
  citing cards and the reference cards share one vertical rhythm in both
  views (text lines 4px apart, a control row 8px below the line above it,
  the block and cards 8px apart; the card meta line has the same line height
  as the other lines). The References View's scroller no longer adds its own
  8px container gap, which had pushed its first card 8px lower than in the
  Citations View, and both view scrollers use the sidebar list's 10px top
  inset so the first sidebar row and the paper block start on one line.

- Main-window menus (user decision 2026-09-23): the item context menu's
  Citation Tracker submenu now has four groups — opening (**Open in Citations
  View**, **Open in References View**: the one Center on the named view,
  every selected paper joining the Recent list and the first opening, so an
  unchecked paper opens a read-only list instead of having no Citations
  entry; then **Open in Citations Map** and **Open in References Map**, the
  shared Map in either direction for a valid DOI), the unread group (**View
  n New Citations**, the most recent unread citation's links), the
  check/refresh and monitoring actions in one group, and **Open Citations &
  References Center** last. The collection submenu offers that global entry,
  **Open Collection in Map** and the monitoring actions. The former "Open in
  Citations Center" (shown only for papers with usable saved results), "Open
  in References Center", the single "Open in Citations Map" that opened the
  References mode, and "Open Citations Center" are replaced; the
  saved-results gate and its model helper are removed.

- Card menu (user decision 2026-09-23): a card's More… menu is the same in
  both views and holds four entries about that work — View This Work's
  Citations, View This Work's References, Open This Work's Citations Map,
  Open This Work's References Map. The two view entries open the work in this
  window on the named view (it joins the Recent list; a work whose DOI
  matches a library item opens as that local paper, so a monitored copy shows
  its recorded results); Citations View cards gain the citations entry that
  was limited to local copies before. "Show in Current Paper's … Map" and
  "Add to Another Library…" are withdrawn from the menu, and the citations
  entry no longer says "in Citations Center".

- Paper block (user review 2026-09-23): the highlighted paper block now
  shows the publication date and the journal or conference under the title,
  in the cards' "date · venue" form, before the DOI: a local item's date and
  its publication, conference, proceedings, book or publisher field; a
  remote work's OpenAlex date and venue (from the hosted reference model or
  the read-only citations read). Order: title, date · venue, DOI, monitoring
  since, last checked.

- Pane insets (user review 2026-09-23): each pane now has one left inset
  shared by its header row, its content and its footer rows (`--cc-pane-inset`:
  20px in the Center's right pane to match the cards, 14px in the sidebar
  and the Map), so the button row, the cards and the footer notices share
  one left edge; before, the button row sat at 14px, the cards at 20px and a
  footer message's box at 14px plus its own padding.

- Footer notices (user review 2026-09-23): the footer is a passing reminder,
  not a standing status. A paused, partial or interrupted reference read, a
  stale or removed source, a missing DOI, a source without a reference list,
  a read-only citations list and an import outcome now appear as a brief
  notice (five seconds, once per appearance; a read failure stays until it
  clears) instead of a persistent status line. The lasting reminder moved
  onto the controls: the read button turns the Unresolved badge's orange
  while a read stopped short or the source changed, and the References
  filter dropdown gains an Unresolved choice with its count. The Map does
  the same: a refresh or pending collection DOI reads fill the footer's
  progress row, its scope, history and error notices announce once and
  clear, and Refresh Map turns orange while a read has failed. Status rows
  remain only where a remedy or a scan belongs to them (a failed library
  check with Retry Local Status, a drawing failure with Retry, the library
  index scan).

- Center follow-up (user review 2026-09-23): the paper's Show in Collection /
  Library action moves out of the scrolling paper block into the button row,
  between the Map button and Refresh, labelled and enabled by the selected
  paper's current locations (a remote work's matched copies serve in the
  References View). The paper block is now one shared block rendered
  identically in both views — title and DOI, plus monitoring since and last
  checked for a monitored paper; an unmonitored paper keeps to the core
  lines — so switching views no longer redraws different content (the
  References View's retrieval time and the "Not monitored · Retrieved" line
  are gone; the read-only status stays in the footer). The Filter dropdown
  shows the citations choice again after switching back from the References
  View instead of keeping "All References". A failed library check reports
  in the References View footer with its Retry Local Status action.

- Center merge, stage 5 and the closing review: the merge is complete. The
  old References Center document and stylesheet, the pane's standalone
  chips, read button and navigation row, the pre-footer in-place feedback
  placement (card slot, pane slot, window strip) with its styles, the
  reusable-window and unused list helpers and the three strings only the
  old window used are removed; `citationWindowFeedback.ts` routes into pane
  footers only. The review then fixed five gaps: a new-citations
  notification counted as covered while the References View was showing;
  the sidebar's Open in New Window forgot the paper's view; Open Citations
  Center, Open in Citations Center, the unread and recheck entries and a
  Map's Locate in Citations did not name the Citations View, so a window
  left on References stayed there; an activate request for a paper missing
  from the list was ignored instead of showing it; and the References View
  kept the previous paper's list when a paper had no source. The README,
  the product design (Citations & References Center, References View,
  footers, layout), the roadmap, the test checklist, the References and Map
  plans and the document index describe the merged window; the merge plan
  is a frozen record with its open questions resolved. Not retired: the two
  pre-merge history preferences stay declared so an upgrade can still merge
  their contents once.

- Center merge, stage 4 (one window): the window is now the **Citations &
  References Center**. The item context menu's Open in References Center, a
  card's View This Work's References and the Map's Locate in References open
  it on the References View — in the originating Center window while it is
  open, else through the Center's own registry (a local paper's window, the
  overview window for a remote work, a new window when asked). Several
  selected papers join the Recent history and the first opens; a Map return
  reveals the card in the originating window without refreshing facts or
  clearing filters; a remote row's context menu offers Open in New Window.
  The standalone References Center window and its registry are deleted;
  the window title reads Citations & References Center.

- Center merge, stage 3d (the References View): the Citations Center now
  hosts the References Center pane as its second view. The View dropdown
  switches between Citations View and References View for the selected
  paper; the Filter dropdown follows the view (All References / In Library /
  Not in Library with counts), the Map button reads Open in References Map
  and the Refresh button reads Refresh References, Continue / Retry or
  Reload Source with the pane's state, disabled while a read runs (Pause
  stays in the footer's progress row). The References View scrolls its own
  surface — the highlighted paper block with DOI, retrieval time and the
  paper's location button, then the reference cards — and has its own
  footer for the read's progress, status, import outcomes and messages; the
  sidebar footer reports the library index scan. Each paper remembers its
  view for the window session; a new paper opens on the current view; an
  entry naming a view (`showCitationCenter({ view })`, open requests to a
  live window) overrides it. A card's View This Work's References inside the
  view adds that work to the list. The standalone References Center window
  is unchanged in this stage; stage 4 routes its entry points here.

- Center merge, stage 3c (one list, read-only citations): the Citations
  Center sidebar now lists every paper of the merged Recent history — a
  monitored item, an unmonitored local item that was viewed, or a remote
  work opened in References Center — while Monitored and Unread keep to
  monitored papers. Selecting an unmonitored paper or a remote work opens a
  read-only Citations View read through the relationship service the way
  the Map reads its Citations mode: no baseline, no unread state, nothing
  recorded, the Unread filter choice hidden, the paper block saying "Not
  monitored · Retrieved …", a persistent footer status explaining the
  read-only list, progress with Cancel in the footer, a retry on failure and
  a notice when the read stops after its page budget. Refresh Citations for
  such a paper reads again the same way; Open in Citations Map follows it;
  a remote row has no local location or context menu. Viewing a remote
  work in the Center joins the same history.

- Center merge, stage 3b (the right pane's button row): Citations Center's
  detail pane now has the decided fixed button row above the scrolling
  detail — a View dropdown (Citations View; References View is present but
  hidden until that view is hosted), a Filter dropdown showing the current
  choice with its count (All Citations / Unread / In Library / Not in
  Library), Open in Citations Map for the selected paper, and Refresh
  Citations — built with the shared dropdown helper. The result-filter chip
  row, the Mark All as Read button (no batch replacement, as decided) and
  the three-window navigation row are gone from the detail; the selected
  paper's information block leads the scrolling area with the Highlight
  treatment of the selected sidebar row and carries the paper's Show in
  Collection / Library button. The Map's three dropdowns are drawn by the
  same helper. Labels: "Open in Citations Map" / "Open in References Map".

- Center merge, stage 3a (footers): every pane of the three windows now
  ends in one `PaneFooter` (`paneFooter.ts`), the single place for
  transient information decided in doc/archive/CENTER_MERGE_PLAN.md: a progress row
  (bar, text and the stop control — Cancel in Citations Center, Pause in
  References Center), persistent status rows keyed by condition, and
  dismissible messages capped at three with a bounded height. Citations
  Center's sidebar and detail footers replace the batch-progress overlay and
  the detail progress row; References Center's navigator footer carries the
  library index scan and its pane footer the read progress, the read state
  line and the import outcome, while the toolbar read button is disabled
  during a read (Pause moved into the progress row) and says Reload /
  Continue / Refresh once it stops; the Map's header notice area becomes the
  window footer (status rows per notice, the render-failure row keeps its
  Retry button, action failures are dismissible messages). Feedback routing
  (`citationWindowFeedback.ts`) now lands a message in the footer of the
  pane its anchor sits in, prefixes a card's message with the card title and
  offers a Show action that scrolls the card into view; the in-place
  card/slot placement remains only for documents without footers. The
  shared dropdown-button helper (`windowDropdown.ts`) is added for stage
  3b's view and filter buttons.

- Center merge, stage 2: the References Center right pane is now the
  `ReferencePane` component (`referencePane.ts`): title and source line,
  read and filter toolbar, three-window navigation row, status, feedback,
  import outcome, the card list with its progressive-loading footer, reading
  positions and reveal requests, behind a small host interface (window,
  model, imports, library index, render scheduling, error reporting). The
  References Center window keeps the navigator, divider, collapse toggle,
  index scan and history and hosts the pane; its menus now go through the
  shared native popup helper. No user-visible behaviour changes.

- Center merge, stage 1 (doc/archive/CENTER_MERGE_PLAN.md): the unified left-list
  model `centerEntries.ts` (one entry per paper — monitored local item,
  viewed local item or remote work — with the Recent / Monitored / Unread
  filters, counts and stable ordering) is in place with unit tests, ready for
  the merged window; the two viewing histories become one
  `centerRecentPapers` preference, merged from the old two on first read
  (the old keys are emptied); and the Citations Center sidebar's **All**
  filter is now labelled **Monitored**, which is what it always listed. Both
  Centers already record into and read the one history.

- References Center's navigator header now has the Citations Center
  sidebar's layout (user review 2026-09-23): a chip row on the left —
  **Recent**, the persisted viewing history, and **Opened**, the papers
  opened or viewed in this window's session — with counts and the collapse
  toggle at the right end, replacing the Recent Papers heading.

- Citations Map dropdown polish from the user's review (2026-09-23): every
  dropdown button in the controls column keeps its current choice on the
  left and its chevron against the right edge instead of trailing the text;
  the mode dropdown's choices read **References Map** / **Citations Map**
  (the expansion strip and Back history keep the short References /
  Citations words); the library filter's first choice reads **All
  References** or **All Citations** following the current mode, with In
  Library and Not in Library unchanged; and the view dropdown reads **Graph
  View** / **List View**.

- Product-surface names take the plural form (user decision 2026-09-23):
  **Citations Center** (was Citations Center), **References Center** (was
  References Center), **Citations Map** and **References Map** (were Citations
  Map and References Map), and the merged Map window is titled **Citations &
  References Map**. Every English window title, button, menu entry, status
  and notice string changes accordingly; Chinese labels have no plural and
  are unchanged; element IDs, preference keys, window types and file names
  keep their existing identifiers. The product name Citation Tracker is
  unchanged.

- Sidebar and navigator round from the user's review (2026-09-23): a
  **Recent** filter leads the Citations Center sidebar, listing the papers
  viewed in any Citations Center window newest first; the history is kept on
  this computer only (the `citationCenterRecentPapers` preference), bounded
  by the new `recentPapersLimit` (50) and `recentPapersDays` (90)
  preferences with 0 switching it off, and a window without an explicit
  filter opens on Recent when the history has entries and on All otherwise.
  Papers viewed during a session join Recent at the front without reordering
  the rest. **Refresh All** is offered in every Citations Center window again;
  the paper-window exclusion is withdrawn because such a window lists all
  monitored papers too. References Center's navigator becomes the persisted
  **Recent Papers** history under the same limits (local entries whose items
  vanished are forgotten at open; a navigator Refresh action was left out for
  lack of an agreed meaning). References Center now shares the Citations
  Center's navigator geometry: the same 320/620 pane minima, the same
  default-width formula, a real divider with drag, arrow keys, Home/End and
  double-click reset, and the one stored split ratio, so both Centers open at
  one proportion and either window's drag is remembered by both.

Validation: Corner symbols, whole-ring fit, coloured arrowheads
(2026-09-24, local working tree after `a91cf6b`): the existing renderer
and hosted-view fixtures pass. Native relationship suite 39/39, full
`npm test` 778/778, production build, typechecks, bundle audit, lint and
documentation checks passed; export `.scaffold/build/citation-tracker_09241054.xpi`. Not run:
desktop check.

Validation: Year labels under the bodies (2026-09-24, local working tree
after `9b877b2`): the sphere fixture reads the last label drawn before
the last body, one label per ring, and every label outside its own ring
and within 12 units of its line. Native relationship suite 45/45, full
`npm test` 787/787, production build, typechecks, bundle audit, lint and
documentation checks passed; export
`.scaffold/build/citation-tracker_09242112.xpi`. Not run: the user's
desktop look at which ring each year reads as naming, and at the smaller
size.

Validation: The window's name (2026-09-24, local working tree after
`973a14b`): the native fixtures already assert the window's title against
`citation-center-title`, so they follow the string; the documentation
check confirms the renamed headings and the eight links that pointed at
them. Native relationship suite 45/45, full `npm test` 787/787,
production build, typechecks, bundle audit, lint and documentation checks
passed; export `.scaffold/build/citation-tracker_09242038.xpi`. Not run:
the user's desktop look at the title bar and the menu entry.

Validation: Rendered titles (2026-09-24, local working tree after
`7b83c30`): a native fixture renders a title carrying two `<sub>` and one
`<sup>` into real elements, reads back the words without the tags,
agrees with the plain reading, leaves a plain title untouched, replaces
rather than appends on a second render, and keeps the words through
unbalanced markup. Native relationship suite 45/45, full `npm test`
787/787, production build, typechecks, bundle audit, lint and
documentation checks passed; export
`.scaffold/build/citation-tracker_09242031.xpi`. Not run: the user's
desktop look at a chemical formula in each of the five places a title is
shown, and at a held work showing its own copy's title.

Validation: One menu order (2026-09-24, local working tree after
`e587f65`): the hosted fixture reads the card menu's four labels straight
from `CENTER_VIEW_CHOICES` and `centerViewMenuLabel`, so a drift between
the menus and the dropdown fails it. Native relationship suite 44/44,
full `npm test` 786/786, production build, typechecks, bundle audit, lint
and documentation checks passed; export
`.scaffold/build/citation-tracker_09242022.xpi`. Not run: the user's
desktop look at the item menu in Zotero's main window.

Validation: The sphere model (2026-09-24, local working tree after
`bfd60b5`): the renderer fixture reads a body and a shared light on every
node and no ring, dot, halo, star or tint anywhere in the drawing; both
shared gradients defined once; no atmosphere on a work outside the
library, one on a copy held and the monitored class on one watched; a ring
system on each unread citation and none elsewhere, with those bodies still
carrying their own citation colour and the most cited one at the top of
the graph's scale; a neutral body for an unknown count; the core paper
with no fill of its own and the same radius as another body at the floor;
and the breath on while few bodies flare. The edge fixture follows the new
floor, its line stopping 14 units from a target; the sphere fixture also
reads four reticle ticks on the core paper and none elsewhere, the ticks
starting outside its atmosphere, and the year labels appended after the
last body. It now reads the body's
colour from the inline style and asserts no presentation attribute is
used, which is the mistake that made the spheres grey. The scale's own maths
moved into a fixture of its own, which also pins that the ramp starts
above its black and that the colour bar begins where the bodies do.
Native relationship suite 44/44, full `npm test` 786/786, production
build, typechecks, bundle audit, lint and documentation checks passed;
export `.scaffold/build/citation-tracker_09241803.xpi`. The sphere
fixture reads a casing and a ring on each flaring body, sharing one
geometry, and neither on a body that is not flaring. The edge weight
and the reticle's size are stylesheet and constant changes, checked by
reading the drawing and by the contrast arithmetic quoted above rather
than by a fixture. Not run: the
user's desktop look at the spheres, the atmospheres, the breathing ring
systems, the fixed dark sky in either theme, and the reduced-motion
setting, and at the raised scale floor, the reticle and the year labels
against a real graph.

Validation: The citation colour scale and its bar (2026-09-24, local
working tree after `e9165d7`): the renderer fixture reads the graph's top
count from a list with gaps and none from an empty one, the scale's first
stop at 0 and its last at that top, a count above the top clamped to it,
nothing coloured when there is no scale, the same count reading
differently against two different tops, and a hundred against fifty
thousand still clear of the bottom, which the square root this replaced
would not have been; it finds no scale fill on the core paper, on an
unread star or on a work whose count is unknown. The hosted Map fixture,
now owning its own reads instead of inheriting the previous test's, gives
one reference a count of forty and finds the colour bar shown and naming
forty, the other reference uncoloured, and the bar away entirely in the
graph where no count is known. Native relationship suite 43/43, full
`npm test` 785/785, production build, typechecks, bundle audit, lint and
documentation checks passed; export
`.scaffold/build/citation-tracker_09241646.xpi`. Not run: the user's
desktop look at the scale against two graphs with very different top
counts. Native relationship suite 43/43, full `npm test`
785/785 (a first run timed out in the Windows-only native popup geometry
fixture, which needs a real open widget and passed on a rerun; it is
untouched by this work), production build, typechecks, bundle audit, lint
and documentation checks passed; export
`.scaffold/build/citation-tracker_09241634.xpi`. Not run: the user's
desktop look at the scale against a real spread of citation counts, and
at the colour bar's placement.

Validation: Bowed edges, measured gaps, bigger nodes (2026-09-24, local
working tree after `0088e87`): the layout fixture reads a curve from the
source's centre whose end is the asked gap outside the target, whose
control point is 12% of the chord off it and holds at the cap, and which
bows less on a shorter edge to the same target, with an empty path for a
zero-length edge or a gap wider than the edge; the renderer fixture reads
the arrowhead in user space at 8 units with its tip at the path's end, no
unreferenced head, and an edge ending 14 units from the core paper it
points at (its 10px radius plus the 4px gap, at the fixture's scale of
one). Native relationship suite 43/43, full `npm test` 785/785,
production build, typechecks, bundle audit, lint and documentation checks
passed; export
`.scaffold/build/citation-tracker_09241612.xpi`. The core paper's own
edges are a one-line stylesheet and class removal, checked by reading the
drawing rather than by a fixture. The renderer fixture pins the reversed
arrow: in a Citations Map fixture where W2 cites the root, the line leaves
the root and ends 10 units from W2, its own 6px radius plus the 4px gap.
The graph model's orientation was read in the same round and is unchanged,
a citations neighbourhood being neighbour-cites-root and a references one
root-cites-neighbour. The bow's wider cap and
the lighter selection are carried by the same fixtures, which read the
bow from the caller's own cap. Not run: the user's desktop look at the
edges, the node sizes and the gap while zooming.

Validation: Click reads, right-click asks (2026-09-24, local working tree
after `5f166c1`): the renderer fixture sees a click choose a node without
the card flag, a right-click choose it with the flag and consume the
event, and a right-click on the empty canvas choose nothing; the hosted
Map fixture sees a click select W2 with the card and scrim still hidden,
then a right-click open the card. Native relationship suite 42/42, full
`npm test` 784/784, production build, typechecks, bundle audit, lint and
documentation checks passed; export
`.scaffold/build/citation-tracker_09241444.xpi`. Not run: the user's
desktop look at the two gestures, including the context-menu key and the
absence of a native menu.

Validation: Halo tightened (2026-09-24, local working tree after
`b0210ef`): the renderer fixture pins the halo 3px outside its node's ring
and finds none on an unmonitored core paper. Native relationship suite
41/41, full `npm test` 783/783, production build, typechecks, bundle
audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09241437.xpi`. Not run: the user's
desktop look at the tightened halo.

Validation: The Map's popup card (2026-09-24, local working tree after
`fdfc03b`): the hosted Map fixture opens a node's card, finds it inside
the frame with its scrim and four figures and no graph card, closes it
with a click on the scrim and sees the node stay selected, reopens it from
the same node, and finds neither key nor summary drawn over the graph.
Native
relationship suite 41/41, full `npm test` 783/783, production build,
typechecks, bundle audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09241403.xpi`. Not run: the user's
desktop look at the popup, its focus moves and the footer's branch
statuses.

Validation: Map marks (2026-09-24, local working tree after `8855d3e`):
the renderer fixture draws the core's fill class and halo, a monitored
node's halo and dot, an unread node's ten-point star without a ring, a
starred library copy's dot; the node-state fixture stars only unread
citations reached through the map's edges; the hosted Map fixture finds
the Unread Citations choice hidden in the References Map and the legend
line in the graph card. Native relationship suite 41/41, full `npm test`
783/783, production build, typechecks, bundle audit, lint and
documentation checks passed; export
`.scaffold/build/citation-tracker_09241152.xpi`. Not run: the user's
desktop look at the marks on a real graph (a monitored paper with unread
citations, the legend, the Unread Citations filter, the re-draw after
Mark as Read).

Validation: Map centring, filter counts and read-state retention
(2026-09-24, local working tree after `2617522`): the renderer fixture
fits a one-ring graph around its centre at the floor size; the list-model
fixture keeps a card read under Unread until the filter is chosen again
and retains nothing under other filters; the sidebar-model fixture keeps a
retained monitored paper under Unread; the hosted Map fixture reads the
References Map's All count as the drawn nodes minus the core paper with
the dropdown unpressed; the native Center fixture marks the selected
paper's last unread citation read under Unread and sees its row stay,
reading as read, the chip count drop, the row leave on navigation, and the
result filter pressed under Unread Citations and unpressed under All.
Native relationship suite 40/40 (a first run had the renderer fixture
expect the height floor, which the unattached fixture's scale-1 padding
exceeds; the centring assertions are the point), full `npm test` 781/781,
production build, typechecks, bundle audit, lint and documentation checks
passed; export `.scaffold/build/citation-tracker_09241132.xpi`. Not run:
the user's desktop look at the centred small Map, the renamed filter, the
retained card and row after Mark as Read and the accent-border main
action.

Validation: Grip withdrawn (2026-09-24, local working tree after
`59eba2a`): the hosted-view fixture asserts no handle exists and the node
card sits right below the frame; native relationship suite 39/39, full
`npm test` 778/778, production build, typechecks, bundle audit, lint and
documentation checks passed; export
`.scaffold/build/citation-tracker_09241105.xpi`. Not run: the user's
desktop look at the stream without the grip.

Validation: Frame handle and date angles (2026-09-24, local working tree
after `cb06e8e`, before the grip was withdrawn): the layout fixture places two works a half year apart at
the top and the bottom and sixty works of one month evenly; the hosted-view
fixture nudges the frame's height with the keyboard and resets it with a
double-click. Native relationship suite 39/39, full `npm test` 778/778 (a first run caught works on one date treated as having
the whole ring, now a collision that falls back to the even spread),
production build, typechecks, bundle audit, lint and documentation checks
passed; export `.scaffold/build/citation-tracker_09241048.xpi`. Not run: desktop check of the
drag itself.

Validation: Layout observes its size (2026-09-24, local working tree after
`4560aac`): the resize fixtures pass unchanged (a maximized opening was
tried, with fixtures waiting for the maximized state, and withdrawn).
Native relationship suite 39/39, full `npm test` 777/777, production
build, typechecks, bundle audit, lint and documentation checks passed;
export `.scaffold/build/citation-tracker_09241037.xpi`. Not run: desktop check.

Validation: Corner icons, full frame, overlay footers (2026-09-24, local
working tree after `a1ae01e`): the read-only fixture lists the two corner
buttons. Native relationship suite 39/39, full `npm test` 777/777,
production build, typechecks, bundle audit, lint and documentation checks
passed; export `.scaffold/build/citation-tracker_09241021.xpi`. Not run: desktop check of the
icons and of a footer overlaying a card.

Validation: Map stream (2026-09-24, local working tree after `129df2e`):
the hosted-view fixture asserts the list and its filters stay in a Map
view, no Map sidebar exists, the frame's top is level with the first
sidebar row, the node card is hidden until a click on a node fills it right
below the frame with Expand References, the graph card carries the summary
line and no floating card exists. Native relationship suite 39/39, full
`npm test` 777/777, production build, typechecks, bundle audit, lint and
documentation checks passed; export `.scaffold/build/citation-tracker_09241003.xpi`. Not run:
desktop check of the wheel split and the frame height on the 50-citation
graph.

Validation: Map cards in the left pane (2026-09-23, local working tree
after `9aa7e67`): the hosted-view fixture asserts the list and its filters
hide in a Map view, the core card names the paper and carries the summary
line, the region's top is level with the core card's, the node card shows
its hint, then the selected node's title, Expand References and Set as Core
Paper, no floating card outside fullscreen, and that the list and filters
return with the Citations List. Native relationship suite 39/39 (two first runs found the cards 4px above the region — the list rows'
margin, now on the cards' container — and a fullscreen hide rule that had
lost its declaration block with the strip's styles, restored), full
`npm test` 777/777, production build, typechecks, bundle audit, lint and
documentation checks passed; export `.scaffold/build/citation-tracker_09232316.xpi`. Not run:
desktop check of the cards on the 50-citation graph.

Validation: No block in the Map views (2026-09-23, local working tree
after `c1421c9`): the hosted-view fixture asserts no paper block in the Map
section and that the region's top and the first sidebar row's top are
within a pixel. Native relationship suite 39/39, full `npm test` 777/777,
production build, typechecks, bundle audit, lint and documentation checks
passed; export `.scaffold/build/citation-tracker_09232233.xpi`. Not run: desktop check.

Validation: Ring-bound drag (2026-09-23, local working tree after
`5fca43e`): the renderer fixture drags a node and asserts its distance from
the root is unchanged and its angle follows the pointer. Native
relationship suite 39/39, full `npm test` 777/777, production build,
typechecks, bundle audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09232224.xpi`. Not run: desktop check.

Validation: Root drag pans (2026-09-23, local working tree after
`c632627`): the renderer fixture drags the root and asserts its position is
unchanged, the camera moved and no selection happened, then clicks it and
asserts the selection. Native relationship suite 38/38, full `npm test`
776/776, production build, typechecks, bundle audit, lint and documentation
checks passed; export `.scaffold/build/citation-tracker_09232215.xpi`. Not run: desktop check.

Validation: Map information design v1 (2026-09-23, local working tree
after `9968cd1`): the layout fixtures assert one ring per year nearest the
root's year first with undated works last, the direction order without a
root year, a branch's wedge on its own year's ring, 200 nodes apart and
retained positions kept; the hosted-view fixture asserts the undated ring
and that nodes carry no text. Native relationship suite 37/37, full
`npm test` 775/775, production build, typechecks, bundle audit, lint and
documentation checks passed; export `.scaffold/build/citation-tracker_09232204.xpi`. Not run:
desktop review of the year rings, node sizes and selection colours on the
50-citation graph.

Validation: Map readability and layouts (2026-09-23, local working tree
after `4c9a2da`): the layout fixtures add the grid mode's cell spacing
around the root; the hosted-view fixture switches the corner's Layout
button to the grid (the rings leave, the label names the grid) and back;
the renderer fixtures keep their node, edge and drag assertions with the
membership text line gone. Native relationship suite 37/37, full
`npm test` 776/776, production build, typechecks, bundle audit, lint and
documentation checks passed; export `.scaffold/build/citation-tracker_09232128.xpi`. Not run:
desktop review of both layouts on the 50-citation graph.

Validation: Header row floor (2026-09-23, local working tree after
`2be21a5`): the hosted-view fixture asserts the toggle's right edge is
inside the pane and the filter row is not clipped at the default width.
Native relationship suite 37/37, full `npm test` 775/775 (two resize
fixtures assumed the 320px minimum: the ratio fixture now reads the
floor from the divider's `aria-valuemin`, and the migration fixture
migrates a width above the floor), production build,
typechecks, bundle audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09232102.xpi`. Not run: desktop check at the user's font size.

Validation: Map region stage 2 (2026-09-23, local working tree after
stage 1): the layout fixtures assert the root at the origin and each level
at its ring's radius, ring 1 ordered by date from the top clockwise, a
branch's wedge centred on its parent, 200 nodes over two rings at least
180px apart, and retained positions kept with a new node's ring centred on
the root's retained point; the hosted-view fixture asserts ring 1's guide is
drawn. Native relationship suite 37/37, full `npm test` 775/775 (a first run
failed the wedge fixture and the SVG scale fixture: deeper wedges now take
one label cell per node so they can centre on their parent, and a graph
without a root places every node on a ring), production
build, typechecks, bundle audit, lint and documentation checks passed;
export `.scaffold/build/citation-tracker_09231937.xpi`. Not run: desktop review of the rings on a
real graph.

Validation: Map region stage 1 (2026-09-23, local working tree after
`986456a`): the hosted-view fixture asserts the block above the region
names the selected paper and follows Set as Current Paper, the three corner
buttons exist, Fullscreen sets the layout attribute and hides the left pane
and the button row, and Escape restores them; the read-only fixture asserts
the corner cluster leaves with the list view and the button row has no Fit
View. Native relationship suite 37/37 (a first run compared the block title
with a row title carrying the kept-for-reading marker; it now strips it),
full `npm test` 773/773, production
build, typechecks, bundle audit, lint and documentation checks passed;
export `.scaffold/build/citation-tracker_09231930.xpi`. Not run: desktop review of the region, the
resize following and fullscreen on a real graph.

Validation: No pinned paper (2026-09-23, local working tree after
`92cd948`): the model fixture places a focused 2020 paper between a 2024
and a 2016 paper instead of first. Native relationship suite 37/37, full
`npm test` 773/773, production build, typechecks, bundle audit, lint and
documentation checks passed; export `.scaffold/build/citation-tracker_09231913.xpi`. Not run:
desktop check of the scrolled position on the 260-paper list.

Validation: Monitoring switch (2026-09-23, local working tree after
`dd009e7`): the read-only fixture switches to Monitoring with the remote
paper selected and asserts the row is gone, the selection stays, the left
footer carries the not-monitored notice and Recent lists the paper again;
the model fixture asserts Monitoring lists monitored papers only. Native
relationship suite 37/37, full `npm test` 773/773, production build,
typechecks, bundle audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09231905.xpi`. Not run: desktop check that the selected row lands
at the top of a long list.

Validation: Publication-date order (2026-09-23, local working tree after
`52df906`): the model fixture orders dated papers newest first with the
undated paper last and same-date papers by title while ignoring unread
counts and check times, and reads the sortable head of multipart dates; the
former stable-order fixture is removed with the mechanism. Native
relationship suite 37/37, full `npm test` 773/773 (a first run failed the
global-list fixture, which still expected unread first; it now expects the
title order), production build,
typechecks, bundle audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09231858.xpi`. Not run: desktop review of the 260-paper list.

Validation: Check All (2026-09-23, local working tree after `2751d3d`): the
shell contract and the hosted-view fixture read the new label. Native
relationship suite 37/37, full `npm test` 773/773, production build,
typechecks, bundle audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09231848.xpi`. Not run: desktop review.

Validation: Monitoring and Unread (2026-09-23, local working tree after
`e333776`): the shell contract lists the Unread button and its command, the
model fixture lists only monitored papers with unread citations under
Unread, the hosted-view fixture asserts Monitoring, Unread and Refresh All
hide under the References views and return in that order under the
Citations List. Native relationship suite 37/37, full `npm test` 773/773,
production build, typechecks, bundle audit, lint and documentation checks
passed; export `.scaffold/build/citation-tracker_09231844.xpi`. Not run: desktop review.

Validation: View dropdown placement (2026-09-23, local working tree after
`fb64437`): the resize fixture asserts the dropdown is the first child of
the button row and absent from the sidebar, the hosted-view fixture asserts
View is followed by Filter and the sidebar header starts with its list
filters, and the shell contract no longer lists the view host. Native
relationship suite 37/37 (a first run failed the References View alignment
assertion, which measured from Filter; it now measures from the View host),
full `npm test` 772/772, production build,
typechecks, bundle audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09231832.xpi`. Not run: desktop review.

Validation: Map merge stage 5 and closing review (2026-09-23, local working
tree after `c7d80db`): the native relationship suite drops the Map-window
fixtures (routing, history, eviction, collection scope, reveals and the
window half of the abandoned-window fixture) and keeps the Center-hosted
Map fixtures, 37/37; full `npm test` 772/772 (the deleted collection map,
routing and reveal suites account for the lower count); production build,
typechecks, bundle audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09231758.xpi`. Not run: desktop review of the hosted graph.

Validation: Map merge stages 2–4 (2026-09-23, local working tree after
`c7d80db`): the hosted-view fixture switches to the References Map, asserts
A's references draw inside the Center with Fit View shown, clicks a node,
asserts the node card names it and that Set as Current Paper adds the work
to the list and selects it while the view stays; the read-only fixture
asserts the remote paper's Citations Map draws in the Center, no Map window
opens, and Fit View / Refresh Map appear and leave with the view; a new
fixture keeps a References List filter across a switch to the References
Map and back. Native relationship suite 75/75, full `npm test` 833/833,
production build, typechecks, bundle audit, lint and documentation checks
passed; export `.scaffold/build/citation-tracker_09231739.xpi`. Not run:
desktop review (drag, zoom and Fit on a real graph).

Validation: Map merge stage 1 (2026-09-23, local working tree after
`c7d80db`): the hosted-view fixture asserts the dropdown leads the left
pane's header row, that selecting another paper keeps the current view, and
that Monitored and Refresh All hide under the References List and return
under the Citations List; the read-only and neighbor-return fixtures drive
the interim Map opening through the dropdown; the resize fixtures replace
the sidebar Unread chip with the row's read state, the source window's
sidebar filter carried into a new window, and the `unread` open option; the
shell contract lists the view host. Native relationship suite 75/75, full
`npm test` 833/833, production build, typechecks, bundle audit, lint and
documentation checks passed; export
`.scaffold/build/citation-tracker_09231727.xpi`. Not run: desktop review.

Validation: Spacing and alignment (2026-09-23, local working tree after
`3bc98ad`): the read-only fixture asserts the block-to-first-card and
card-to-card distances in the Citations View, the overflow fixture asserts
the same two distances in the References View, and the hosted-view fixture
asserts the paper block and the first sidebar row share one top, each
within a pixel. Native relationship suite 75/75, full `npm test` 833/833,
production build, typechecks, bundle audit, lint and documentation checks
passed; export `.scaffold/build/citation-tracker_09231634.xpi`. Not run:
desktop review.

Validation: Main-window menus (2026-09-23, local working tree after
`3bc98ad`): the menu model test drops the retired saved-results gate; no
fixture drives the native item menu, so the new labels, groups and the
multi-selection Recent behaviour await desktop review. Native relationship
suite 75/75, full `npm test` 833/833, production build, typechecks, bundle
audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09231625.xpi`.

Validation: Card menu (2026-09-23, local working tree after `3bc98ad`): the
read-only fixture opens a citing card's More… menu, asserts its four labels
in order, commits View This Work's Citations and asserts the work joins the
list, is selected and the View dropdown reads Citations. Native relationship
suite 75/75, full `npm test` 834/834, production build, typechecks, bundle
audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09231614.xpi`. Not run: desktop review.

Validation: Paper block (2026-09-23, local working tree after `3bc98ad`):
the view contract test asserts the block's line order (title, date · venue,
DOI, monitoring dates) and a block without a published line; the hosted-view
fixture gives its item a date and journal and asserts the block shows
"2024-01-02 · Fixture Journal" and the DOI. Native relationship suite 75/75,
full `npm test` 834/834, production build, typechecks, bundle audit, lint
and documentation checks passed; export
`.scaffold/build/citation-tracker_09231604.xpi`. Not run: desktop review.

Validation: Pane insets (2026-09-23, local working tree after `3bc98ad`):
the paused-read fixture asserts the View dropdown, the first reference card
and the footer notice share one left edge within a pixel. Native
relationship suite 75/75, full `npm test` 834/834, production build,
typechecks, bundle audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09231553.xpi`. Not run: desktop review.

Validation: Footer notices (2026-09-23, local working tree after
`3bc98ad`): the paused-read fixture now asserts the pause is announced as a
status-role message, the read button carries `data-attention`, the
Unresolved choice counts the unresolved entries, and after the read
completes the notice is gone and the attention colour is off; the
read-only fixture reads the not-monitored notice from the message rows.
Native relationship suite 75/75, full `npm test` 834/834, production
build, typechecks, bundle audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09231548.xpi`. Not run: desktop review,
including the five-second fade itself, which the fixtures do not wait for.

Validation: Center follow-up (2026-09-23, local working tree after
`3bc98ad`): the hosted-view fixture additionally asserts that the paper
block's text is identical in the Citations and References scrollers, that the
location button sits before Refresh with the Show in Collection label and is
enabled, and that the filter dropdown reads the citations choice after the
switch; the view contract test covers the shared block with and without the
meta row. Native relationship suite 75/75, full `npm test` 834/834,
production build, typechecks, bundle audit, lint and documentation checks
passed; export `.scaffold/build/citation-tracker_09231533.xpi`. Not run:
desktop review.

Validation: Center merge stage 5 and review (2026-09-23, local working
tree after `3bc98ad`): the feedback unit suite now mounts a pane footer and
asserts the error-console rule, the footer rows and roles, the three-message
cap, the explicit notice action, the card-named message with its Show action
and that a closed view or a document without a footer receives nothing; the
hosted-view fixture additionally opens the paper window through
`showCitationCenter({ view: "citations" })` and asserts the reused window
switches a paper that remembered References to the Citations View. Native
relationship suite 75/75, full `npm test` 834/834 (the retired helpers'
tests went with them), production build, typechecks, bundle audit, lint and
documentation checks (14 historical notices, 367 local links) passed; export
`.scaffold/build/citation-tracker_09231413.xpi`. Not run: the desktop
review the merge plan lists as its acceptance.

Validation: Center merge stage 4 (2026-09-23, local working tree after
`3bc98ad`): the References window fixtures now run against the merged
window — the confirmed import after window closure, the foreground focus
check, the paused/continued read with the footer's Pause and the button
row's Continue, the fixed button row above an overflowing References View,
the viewing history across Center windows (rows newest first, Recent count),
the Map neighbor return into the originating Center with the filter kept,
and the abandoned-window reopen; the stylesheet, divider and collapse
fixtures that belonged to the deleted window are retired (the Center's own
divider, collapse and scroll fixtures remain), and the Map-only shrink and
collapse fixtures stay. The Monitored filter keeps the selected paper
visible again (a unit assertion covers it). Native relationship suite
76/76, full `npm test` 840/840, production build, typechecks, bundle audit,
lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09231355.xpi`. Not run: desktop review.

Validation: Center merge stage 3d (2026-09-23, local working tree after
`3bc98ad`): a new native fixture opens the Center on the References View for
a local paper, asserts the reference cards render inside the Center, the
view attribute, the hidden Citations scroller, the references filter value,
the Map and Refresh labels and the paper block, then opens a viewed
unmonitored paper (References View by default), switches it to Citations
(its read-only detail renders, labels follow), and returns to each paper on
its remembered view. Native relationship suite 78/78, full `npm test`
842/842, production build, typechecks, bundle audit, lint and documentation
checks passed; export `.scaffold/build/citation-tracker_09231341.xpi`. Not
run: desktop review.

Validation: Center merge stage 3c (2026-09-23, local working tree after
`3bc98ad`): a new native fixture records a remote work in the merged
history, opens the Citations Center, finds it under Recent flagged
unmonitored, selects it and asserts the citing cards come from a relationship
service citing read, the footer's read-only status, no writable card
actions, the hidden Unread choice, an unchanged citation state index and an
enabled Map button; the recent-papers filter fixture adds an unmonitored
candidate that Recent shows and Monitored / Unread never do; the view
contract test covers the "Not monitored · Retrieved" block. Native
relationship suite 77/77, full `npm test` 841/841, production build,
typechecks, bundle audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09231327.xpi`. Not run: desktop review.

Validation: Center merge stage 3b (2026-09-23, local working tree after
`3bc98ad`): the Citations Center fixtures now commit result filters through
the dropdown (value + "command") and read the current filter from it, and
the first resize fixture asserts the button row's box sits above the
scrolling detail, the View / Map / Refresh controls exist, Mark All as Read
is absent and the highlighted paper block leads the detail; the view
contract test checks the paper block first and no view actions in the
scrolling detail; the list element test replaces the two chip-row tests.
Native relationship suite 76/76, full `npm test` 840/840 (one fewer test
after the chip-row tests merged), production build, typechecks, bundle
audit, lint and documentation checks passed; export
`.scaffold/build/citation-tracker_09231316.xpi`. Not run: desktop review.

Validation: Center merge stage 3a (2026-09-23, local working tree after
`3bc98ad`): the References Center read fixture now drives Pause from the
pane footer's progress row, asserts the disabled read button during the
read, the Continue label and paused status row afterwards and the hidden
navigator footer after the index scan; the Citations Center shell fixture
lists the two footer mounts in place of the progress and feedback ids, and
the resize fixture's detail-progress display checks pass unchanged through
the footer's legacy ids. Native relationship suite 76/76, full `npm test`
841/841, production build, typechecks, bundle audit, lint and documentation
checks passed; export `.scaffold/build/citation-tracker_09231305.xpi`. Not
run: desktop review of the footers in the three windows.

Validation: Center merge stage 2 (2026-09-23, local working tree after
`3bc98ad`): a pure extraction, verified by the unchanged fixtures — the
native relationship suite passes 76/76 and the full `npm test` run
841/841, including every References Center fixture (reads, filters, cards,
imports, reveal, history, divider, collapse, footer). Production build,
source/test typechecks, bundle audit and full lint/documentation checks
passed. Not run: desktop review, which this stage does not need since the
DOM is unchanged.

Validation: Center merge stage 1 (2026-09-23, local working tree after
`3bc98ad`): new unit tests cover the unified entry model (union of monitored
and viewed papers, Recent / Monitored / Unread ordering, stable order,
counts) and the one-time history merge (legacy keys emptied, idempotent);
the native relationship suite passes 76/76 and the full `npm test` run
841/841 with the sidebar's Monitored filter value and label. Production
build, source/test typechecks, bundle audit and full lint/documentation
checks passed. Not run: a desktop look at the relabelled Monitored chip and
at the merged history after upgrading from the two-history build.

Validation: References Center navigator header (2026-09-23, local working
tree after `3bc98ad`): the native history fixture now also checks the
Recent (2) and Opened (1) chip labels, that Opened narrows the navigator to
the session's paper and Recent restores the history, and the relationship
suite passes 76/76; the full `npm test` run passes 838/838. Production
build, source/test typechecks, bundle audit and full lint/documentation
checks passed. Not run: desktop comparison of the two Centers' header rows
side by side.

Validation: Map dropdown polish (2026-09-23, local working tree after
`3bc98ad`): the native relationship suite passes 76/76 with a new fixture
that reads the three dropdowns' labels (References Map, All References,
Graph View), measures the chevron within 16px of the mode button's right
edge, switches to Citations mode and finds the mode label and the filter's
All Citations label updated; the full `npm test` run passes 838/838.
Production build, source/test typechecks, bundle audit and full
lint/documentation checks passed. Not run: desktop review of the chevron
placement at the column's real width and of the labels in Chinese.

Validation: Plural product-surface names (2026-09-23, local working tree
after `3bc98ad`): the 20 English strings that carry the window names were
renamed in `addon/locale/en-US/addon.ftl`, and every current document, the
handoff and the Unreleased notes follow (published changelog sections and
frozen records keep the names they were written with; the renamed headings'
anchors were repointed and `npm run check:docs` passes). Element IDs,
preference keys, window types and file names are unchanged, so no fixture
needed editing; the full `npm test` run passes 837/837. Production build,
source/test typechecks, bundle audit and full lint checks passed. Not run:
a desktop read-through of every English label in the three windows and the
item/collection context menus for stray singular forms.

Validation: Recent filter, Refresh All everywhere and the shared navigator
divider (2026-09-23, local working tree after `3bc98ad`): new unit tests
cover the history's parsing, pruning (newest first, duplicates, age and
count limits, limit 0) and the Recent sidebar ordering; the native
relationship suite passes 75/75 with two new fixtures — one opens a
References Center, closes it, opens another paper and finds the history row
beneath the new one with the new one selected; the other widens the
Reference navigator with Shift+ArrowRight, checks the 48px step, the grid
columns and the stored shared ratio — and the Citations Center native fixtures
now run with the history switched off (limit 0) so their row clicks keep
meeting All, with the paper-window fixture asserting Refresh All is present.
The full `npm test` run passes 837/837 (two fixtures were first adjusted:
the old no-Refresh-All expectation and a grid string the browser serializes
as `0px`). Production build, source/test typechecks, bundle audit and full
lint/documentation checks passed. Not run: desktop review of the Recent
filter with a real library (default choice on open, counts, order after
several sessions), of the Reference navigator's restored history and
divider feel, and of both Centers opening at one proportion; no fixture
exercises the Citations Center Recent filter in a live window.

Validation: Status-surface audit fixes (2026-09-23, local working tree
after `3bc98ad`): a temporary native measurement fixture (not kept) read
the progress footers' positions in fresh windows — References Center's
right-pane footer at the pane bottom (top 862 / bottom 908 of a 908px
window), Citations Center's detail footer and batch overlay at their pane
bottoms, the Map controls column spanning the main area — so the reported
high footer is not reproducible in a clean profile. The native relationship
suite passes 73/73 with a new fixture that loads 80 references and asserts
the pane overflows while the filter/read toolbar row and the read button
keep their height and the footer is hidden after completion; the full
`npm test` run passes 832/832. Production build, source/test typechecks,
bundle audit and full lint/documentation checks passed. Not run: desktop
confirmation on the user's profile after a full Zotero restart (the cached
stylesheet hypothesis), the dismiss control on References Center messages,
and the Map action-error persistence, which no fixture exercises.

Validation: Inline feedback placement, free window shrinking, collapsible
left columns and the non-wrapping toolbars (2026-09-23, local working tree
after `3bc98ad`): the feedback unit tests pass with two new cases (a card
anchor places the message inside its card and replaces it in place; a pane
anchor uses the pane slot, a document-only call uses the default slot, and
dismiss empties the slot) alongside the existing window-strip fallback
cases; the native relationship suite passes 72/72 with two new fixtures —
one resizes a Map and a References Center window to 400×300 and asserts the
windows actually shrink (no plugin floor), the Reference root scrolls
sideways to its 720px layout and the Map's info card stays within the
surface minus insets; the other collapses and expands the Map controls
column and the Reference navigator and checks the toggles' aria state —
and the Citations Center native resize fixture now asserts a 500px-wide
window scrolls its host to the 948px layout and that collapsing the
sidebar narrows the layout below 948px, hides the paper list and restores
the remembered ratio on expand. The full `npm test` run passes 831/831
(the view shell test includes the sidebar toggle and both feedback slot IDs;
the deleted `citationCenterMinimumOuterWidth` test is gone), and again
after moving the Citations Center toggle to the right end of its header row
following the user's desktop review. Production
build, source/test typechecks, bundle audit and full lint/documentation
checks passed. Not run: desktop review of where each Citations Center
message appears (card, sidebar slot, detail slot), of Windows snap-layout
tiling with the three windows, of the clipped toolbars and the Map's
vertical controls column at narrow widths, and of the three collapse
toggles under real use; no fixture measures toolbar clipping.

Validation: Pane progress footers and the state-driven read button
(2026-09-23, local working tree after `3bc98ad`): the native relationship
suite passes 70/70, including a new fixture that holds the first metadata
batch, asserts the right-pane footer text (resolved 0 of 2) and bar maximum,
clicks Pause and checks the Continue / Retry label, the hidden footer and the
paused status line with its pending count, then continues to completion and
checks the Refresh label, hidden footer, hidden status and the navigator's
hidden index footer. The full `npm test` run passes 828/828 with a new model
test that pauses a held batch, ignores its stale reply and resumes to a
complete list. Production build, source/test typechecks, bundle audit and
full lint/documentation checks passed. Not run: desktop review of the
footers in both windows (Citations Center's restore footer and Cancel, the
References Center bar's appearance during a real OpenAlex read, the
navigator footer's brief appearance) and the relabelling button under a
real slow read; the Citations Center refresh footer's existing fixtures are
unchanged and still pass.

## 0.19.0 - 2026-09-23

This release introduces Reference Center, the paper and collection Citation
& Reference Map, cross-window navigation among the three feature windows, and
the migration of Citation Center onto the shared native chrome-window
architecture. It is a middle-position increment because it adds new
behaviour; the user chose 0.19.0 over 0.18.3 under the release checklist.

Validation: Release preparation (2026-09-23): the last pre-release commit
`10ab10b` passed the full local `npm test` run at 826/826 and the native
relationship suite at 68/68 on Windows, and hosted CI run 35743083452 passed
lint, build and test on that commit. Production build, source/test
typechecks, bundle audit and full lint/documentation checks passed. Not yet
run for this release: desktop visual acceptance of the redesigned Map
toolbar, floating cards, window geometry and Back history (the user has
reviewed earlier builds, not this exact export); live OpenAlex reads against
a populated library; installing the published XPI over 0.18.2 and confirming
existing data survives; the manual production-XPI probe, which has not been
re-run since the AbortController adapter change; theme/scaling and macOS
checks; and hosted synchronization, which remains an unconfigured opt-in
preview. The per-change validation paragraphs below record each round's
evidence.

Validation: Publication addendum (2026-09-23): CI run 35744425210 passed
lint, build and test on the release preparation `fe5b6da`; the annotated
`v0.19.0` tag on that commit triggered Release run 35744826783, whose
verify-and-release job passed. The published release contains
`citation-tracker.xpi`; its embedded manifest declares version 0.19.0, add-on
ID `zotero-citation-tracker@wangshang-one`, the `release`-tag update URL and
Zotero range 6.999–10.0.*. The live `update.json` carries version 0.19.0, the
immutable `v0.19.0` XPI URL and a sha512 hash equal to the downloaded
published XPI. Not yet run: installing that downloaded XPI (clean and over
0.18.2), restart and basic-UI checks, data survival across the upgrade, and
desktop review of the Map redesign.

- Merge the two Map windows into one **Citation & Reference Map**
  (引用与参考关系图) per root, per the user's redesign. Entry from either Map
  button reuses the root's window and switches its References/Citing mode in
  place; direction is no longer a reuse key, and only Open in New Window
  duplicates. All controls sit in one toolbar row: the highlighted
  References/Citing toggle first, loaded-work search, the membership filter,
  a Graph/List view dropdown, Fit View, one **Refresh Map** read button (the
  header Pause/Continue controls are withdrawn; an interrupted base read now
  always offers its expansion-strip Continue entry, and Retry Local Data
  appears only after a local failure), **Back** with a new **Back to…**
  history dropdown that jumps to any retained earlier center, Open in New
  Window and **More Information**. The permanent bottom status bar is
  removed — phase, counts, source time and the membership legend move into
  the floating More Information panel and only exceptional conditions surface
  as notices — and the detail panel floats over the graph only while a paper
  is selected instead of reserving a right column. All three feature windows
  now open at one shared computed geometry (90%/88% of the available screen
  with a 980×720 floor), applied on load instead of their own fixed chrome
  sizes, and stale persisted width/height records no longer apply (a first
  static 1100×760 alignment proved insufficient because Citation Center
  computed its size and old persisted values survived). At the user's request
  the window-size memory is removed entirely: the
  `citationCenterWindow*`/`citationPaperWindow*` size preferences are deleted,
  no window saves its dimensions or maximized state, and manual resizing
  lasts only for that window's session; the sidebar split ratio remains the
  one remembered layout preference. The geometry now travels in every
  window's opening features so `centerscreen` centers the final size —
  resizing after load grew from the top-left corner, leaving Map and
  Reference Center off-center and able to extend past the screen edge — and
  their screen-position persistence is removed with it. Per the user's
  decision, identically stacked windows are accepted; no cascade offset is
  added. The user's desktop review
  of the merged toolbar then replaced the References/Citing buttons with one
  highlighted-value dropdown, withdrew the loaded-work search box (the list,
  filters and pagination reach every loaded work; match highlighting and the
  search-result notice went with it), and rebuilt all three dropdowns
  (mode, filter, Graph/List) as self-drawn buttons opening native
  menupopups — the pattern the Back-to… history and location menus already
  use. Both chrome-document HTML selects and XUL menulists mis-render their
  popup options here (a radio-dot column the window cannot style away, then
  doubled option text on the user's desktop), which the user rejected. The
  buttons show the current choice plus a chevron, their menus carry plain
  unmarked items, and they keep the select-style `value`/command contract on
  the same data-map-mode/filter/view attributes. The desktop review also
  tightened the floating layers: the bare Back-to… chevron now appears only
  once there is history to jump to, both the detail panel and the More
  Information panel close through a compact corner ✕ that stays visible
  while they scroll, the More Information button carries a pressed state
  while its panel is open, and Escape closes the info panel first, then the
  detail selection. Both panels share one floating-card style at the user's
  request: a rounded rectangle with a full border and shadow, replacing the
  detail column glued to the window border; after the user's follow-up both
  cards share the exact detail-panel geometry (taller, with the top edge
  reaching up to the toolbar's underside, 16px from the right edge and the
  original 12px above the bottom edge) and the More Information content is
  grouped under Status / Counts / Legend headings with one line per fact.
  The narrow-window drawer keeps the same inset card look. A further user
  review then moved both cards 32px in from the right edge, relabelled the
  mode dropdown's Citing choice as **Citations** (the expansion strip's
  direction labels follow), removed **Unresolved** from the Map's library
  filter (All, In Library, Not in Library remain; unresolved works stay under
  All) and removed the Map's **Open in New Window** button — the routing
  layer keeps its independent-window option, but the Map UI no longer offers
  comparison windows. Fixed a regression from giving both cards one
  geometry: More Information sat above the detail card and stayed open, so
  selecting a paper updated a hidden detail. The two cards now share one
  slot where the latest action wins — any selection (graph node, list row or
  an external reveal) closes More Information and shows the detail, opening
  More Information hides the detail while keeping the selection, and closing
  it (✕, its button or Escape) restores that detail.

Validation: Single Map window redesign (2026-09-22): the native relationship
suite passes 67/67 with its fixtures adapted to the merged window — view
switching drives the Graph/List dropdown, load-completion waits observe the
Refresh Map button, resume paths click the expansion strip's Continue Root
Neighborhood / Continue Base Graph entries, and the duplicate-window fixture
now asserts in-place mode switching plus explicit independence — and the full
`npm test` run passes 825/825 with the routing tests covering direction-less
reuse. Production build, source/test typechecks, bundle audit and full
lint/documentation checks passed. README and the Map plans carry the merged
window. The shared opening geometry and the removal of window-size memory
are revalidated by the native suite at 67/67 and the full run at 825/825:
the geometry unit tests cover the saved-value-free computation, the resize
suite asserts that reopened windows ignore earlier manual sizes, and after
the features-based centering the native Map fixture asserts the opened
window's outer size equals the shared computation. Actual multi-window
size, centering and stacking comparison remains part of the open desktop
review. After the
dropdown/search follow-up the native suite
passes 67/67 again (mode switching drives the References/Citing menulist
through its command event, the focus fallback assertions moved to the filter
control, and the former
search fixtures reach their targets through list pagination and per-mode
filter state) and the full `npm test` run passes 825/825, repeated after the
menulist conversion with the fixtures committing dropdown choices through
command. After the Citations/Unresolved/New Window review the native suite
passes 67/67 again: the three fixtures that used the withdrawn Unresolved
filter now use Not in Library with DOI-bearing works absent from the test
library, and the collection fixture asserts the Map has no Open in New
Window button while opening its comparison view through the routing layer.
A new native fixture reproduces the reported card-slot bug (info open, then
selecting a list row must show the detail, and Escape closes the info card
before clearing the selection); with it the native suite passes 68/68 and
the full `npm test` run 826/826. A review of the other windows' floating
layers found no second instance: Citation Center's batch-progress row is a
reserved layout row, and the shared feedback region is a dismissible alert
replaced per message.
Desktop review of the redesigned toolbar,
floating panels, Back history and opening size remains open.

- Give both Centers a two-row toolbar with direct three-window navigation, per
  the user's layout. Row one keeps the filter chips plus the paper's own
  actions — a new **Show in Collection/Collections…** location button for the
  selected Citation Center paper, Mark All as Read, and the read action — and
  row two links the three windows: **Open Citation Map** (citing view),
  **Open Reference Center** / **Open Citation Center**, and **Open Reference
  Map** (references view), the two Map directions regaining distinct names.
  Reference Center's Unresolved chip is withdrawn (unresolved entries stay
  under All with their badge), its read button is always **Refresh
  References** (Reload Source after an identity change; a running read
  disables it, replacing Pause/Continue), and both Centers' header **More…**
  menus are removed with their destinations promoted to row two. Card More…
  menus are unchanged.

Validation: Two-row toolbars (2026-09-22): the native relationship suite
passes 67/67 — the reference toolbar, reveal, import and Center-return
fixtures address controls by locale key and exercise the relabelled buttons —
and the full `npm test` run passes 825/825. Production build, source/test
typechecks, bundle audit and full lint/documentation checks passed. The new
Show in Collection header button and the Reference Center's citing-map and
Center-return buttons reuse existing navigation services; desktop review of
the two-row layout remains open.

- Simplify the toolbars and finish the Map naming, per the user's review.
  Citation Center's In Any Library filter is relabelled **In Library** and the
  No DOI chip is removed so the toolbar fits one row; DOI-less works stay
  reachable under All with their No DOI badge, and the internal counts still
  partition. Every Map entry now reads **Open Citation Map** (在引用关系图中/
  打开引用关系图), replacing the Citing/References/Collection Map label
  variants while the direction each entry opens is unchanged. Reference
  Center's Refresh/Pause/Continue become one state-driven read button (Pause
  while reading, Continue / Retry when interrupted, Reload Source after an
  identity change, otherwise Refresh References), and unresolved placeholder
  cards adopt the resolved cards' structure with an Unresolved badge row.

Validation: Toolbar simplification and Map naming (2026-09-22): the native
relationship suite passes 67/67 (button fixtures address controls through
locale keys, so the unified labels and the single read button are exercised
directly) and the full `npm test` run passes 825/825 with the chip fixtures
updated to four filters. Production build, source/test typechecks, bundle
audit and full lint/documentation checks passed. README, the discovery
design, the Citation Center checklist and both Map/Reference plans carry the
relabelled filters and unified Map naming. Desktop review remains open.

- Align the two Centers' remaining presentation differences. A shared
  `cc-primary` class carries the main-action Highlight emphasis: Citation
  Center's hand-styled work-action buttons move onto it, and each Reference
  Center card's main action (its location, or Add to Library…) now carries the
  same emphasis. Reference Center's header becomes one toolbar row of filter
  chips plus source actions, ordered like the Citation Center toolbar
  (refresh, pause/continue, recovery, location, Map, More…); its DOI line uses
  the same `DOI:` format instead of a resolver URL; and its cards gain the
  quiet OpenAlex button, leaving the More… menu without the duplicate entry.

Validation: Center alignment round (2026-09-22): the native relationship suite
passes 67/67, including reference card, import, reveal and toolbar fixtures
addressed by label rather than position, and the full `npm test` run passes
825/825. Production build, source/test typechecks, bundle audit and full
lint/documentation checks passed. Desktop review of the aligned headers and
primary-action emphasis remains open.

- Fix the defects an eight-angle review of the host migration confirmed.
  Reference Center's filter-chip row regains its flex layout through the
  shared `cc-chip-group` class; badges are unshrinkable again beside long
  location paths; card meta lines keep their spacing; hovering a selected
  sidebar paper or a pressed filter no longer repaints away its Highlight
  fill; the shared element rules are scoped to the three plugin host roots
  through zero-specificity `:where()` so native XUL widgets keep their
  theming; the Citation Center layout sizes to its host instead of the
  viewport, restoring the bottom progress row under window chrome; a
  remembered maximized state survives the chrome document's sizemode
  initialization; a close before the chrome document loads now runs teardown
  and releases the registry entry; the host adapter removes its load listener
  and releases the consumed shell props; the popup module drops its
  unreachable HTML-host fallback; the feedback region styles through a shared
  class; dead `document.body` code is removed; and the stale popup/host
  statements in the focus and product designs are corrected.

Validation: Migration review fixes (2026-09-22): eight parallel review agents
covered reuse, simplification, conventions, altitude, efficiency, line-by-line
diff, removed-behavior and cross-file tracing; their confirmed findings are
fixed above and the native relationship suite passes 67/67 with the full
`npm test` at 825/825, including a new computed-style guard that the
chrome-hosted Citation Center actually loads the shared stylesheet.
Production build, source/test typechecks, bundle audit and full
lint/documentation checks passed. Deferred with reasons recorded in the
handoff: a shared feature-window opener, an HTML element factory, stylesheet
tint variables, muted/ellipsis utility classes, and removal of the uncalled
`refreshCitationLibraryPresentation`. Desktop review of the fixes remains
open.

- Share one visual-constant stylesheet across all three windows (Stage D of
  the [migration plan](doc/archive/CITATION_CENTER_MIGRATION_PLAN.md)): the new
  `sharedWindow.css` owns buttons, pressed/selected contracts, chips, cards,
  badges, location text, focus outlines and empty states, loaded by Citation
  Center, Reference Center and Citation Map before their window-specific
  sheets, whose duplicated copies are deleted. Reference Center adopts the
  shared `cc-` class vocabulary, and Citation Center's buttons adopt the same
  self-drawn treatment the other windows already used, replacing their native
  theming. A merged card-builder module was deliberately not created; the
  reasoning is recorded in the plan.

Validation: Shared window stylesheet (2026-09-22): the native relationship
suite passes 67/67, including the stylesheet fixture now asserting the shared
badge class, and the full `npm test` run passes 825/825. Production build,
source/test typechecks, bundle audit and full lint/documentation checks
passed. Citation Center's self-drawn buttons and the unified hover states are
deliberate visual changes pending the user's desktop review.

- Extract Citation Center's inline styles into `citationCenter.css` (Stage C
  of the [migration plan](doc/archive/CITATION_CENTER_MIGRATION_PLAN.md)): the shell,
  sidebar rows, result cards, badges, location text, filter chips, toolbar,
  progress areas and empty states now carry stylesheet classes, with only
  runtime-computed values left inline (sidebar grid columns, layout minimum
  width, progress toggles, read-state opacity and badge kind colors).
  Selection and pressed states become stylesheet contracts on `aria-current`
  and `aria-pressed`; the sidebar All/Unread filters gain the same bold
  pressed treatment the chips use. Element IDs, data hooks and behavior are
  unchanged.

Validation: Citation Center stylesheet extraction (2026-09-22): the native
relationship suite passes 67/67 and the full `npm test` run passes 825/825,
with the view-contract and chip fixtures updated to assert the stylesheet
contracts instead of inline style values. Production build, source/test
typechecks, bundle audit and full lint/documentation checks passed. The
extraction reproduces the previous pixel values; desktop visual parity review
of the migrated window remains open.

- Migrate Citation Center to the shared native chrome window architecture
  (Stage A of the [migration plan](doc/archive/CITATION_CENTER_MIGRATION_PLAN.md)):
  the overview and paper windows now open the owned `citationCenter.xhtml`
  chrome document through a small host adapter instead of the plugin
  template's HTML dialog helper, keeping every existing interface builder,
  element ID and inline style. Popups join the window's `popupset` and receive
  Zotero's native placement/scrolling machinery, dropping the HTML-hosted
  anonymous-content workaround there; the feedback region, library-location
  refresh and minimum-width fallback handle the body-less chrome document.
  Registry keys, filters, reading positions, refresh/import flows,
  notification coverage and geometry preferences are unchanged.

Validation: Citation Center host migration Stage A (2026-09-22): the native
relationship suite passes 67/67, including Citation Center resize, sidebar
navigation, context-menu, notification-coverage and Center↔Reference↔Map
handoff fixtures against the chrome host; the full `npm test` run passes
825/825 after extending the feedback-document stub with `createElementNS`.
Production build, source/test typechecks, bundle audit and full
lint/documentation checks passed. Desktop visual/menu acceptance of the
migrated window and other-platform coverage remain open; Stages B–D of the
plan are not started except the popup-host portion delivered here.

- Hide unresolved reference IDs while a load or refresh is actively running:
  cards now stream in as their metadata resolves, and the raw-ID placeholder
  cards ("Reference ID known; metadata unresolved") render only once loading
  stops, where Continue / Retry can act on them. On warm cache opens the whole
  placeholder page previously flashed for a moment before the resolved cards
  replaced it. Chip counts, reveal planning, truncation and the no-match notice
  follow the streamed list.

Validation: Streamed reference rendering (2026-09-22): the native relationship
suite passes 67/67, including card streaming through injected batch responses,
reveal recovery and pause/continue fixtures. Production build, source/test
typechecks, bundle audit and full lint/documentation checks passed. Confirming
the flash is gone on the user's desktop remains open.

- Stop rebuilding Reference Center's whole card list on every state change.
  Opening a window renders several times in quick succession (local index
  arrival, source resolution, each metadata hydration batch), and each pass
  recreated every card, repainting the pane as a visible whole-page flash.
  Cards are now reused through a content signature covering everything a card
  displays and everything its handlers capture per render (parent key, known
  locations, import phase, writable libraries), with stable no-match/Show More
  trailer elements; an unchanged list skips the DOM rebuild entirely.

Validation: Reference render reuse (2026-09-22): the native relationship suite
passes 67/67, including import-completion card replacement, reveal recovery,
reading-anchor retention and the stylesheet/overflow fixture. Production
build, source/test typechecks, bundle audit and full lint/documentation checks
passed. The flicker itself was a desktop observation; confirming its absence
on the user's desktop remains open.

- Quiet Reference Center's routine status lines: the phase sentence appears
  only for exceptional conditions (removed source, changed identity, missing
  DOI, a source without an OpenAlex reference list, and errors), and the
  counts line only when the render limit truncates the list; chip counts and
  the action buttons already carry the routine information. The unused
  per-phase locale strings are removed. A native fixture now verifies that the
  window stylesheet actually applies (badge pill radius) and that wrapped
  navigator titles grow their rows.

Validation: Reference status reduction and stylesheet guard (2026-09-22): the
native relationship suite passes 67/67 including the new stylesheet/overflow
fixture, confirming the redesigned CSS loads and navigator rows grow in a
fresh profile. The user's desktop screenshots (plain-text badges, fixed-height
navigator rows, default heading margins under current scripts) match the
pre-redesign stylesheet, indicating a cached same-version stylesheet in that
profile rather than a build defect; confirming that a full Zotero restart or
reinstall clears it remains open. Production build, source/test typechecks,
bundle audit and full lint/documentation checks passed.

- Fix read-cancellation construction in privileged scopes:
  `createZoteroAbortController` now uses the scope's own `AbortController` when
  present and resolves Zotero's main-window constructor only when the bootstrap
  sandbox lacks it, matching the existing locale-bootstrap pattern. The
  previous unconditional `ztoolkit` resolution, introduced with the production
  bootstrap fix in `ad6b072`, threw `ztoolkit is not defined` in the isolated
  test host and failed 64 of 824 whole-suite tests with cascading window-leak
  failures. The Reference Center model fixtures now also run inside the native
  relationship suite.

Validation: Whole-suite recovery (2026-09-22): the full `npm test` run now
passes 824/824 on Windows Zotero 10.0.3, against 760 passed / 64 failed at
`ad6b072` before the fix; the failure set was diagnosed to this constructor
path, not an environmental interaction. The native relationship suite passes
66/66 including the newly imported Reference model fixtures. The production
bootstrap fallback branch is unchanged for sandboxes without the constructor,
but this round did not re-run the manual production-XPI probe.

- Remove Reference Center's navigator search, reference search box and sort
  selector at the user's request. Opened papers are listed most-recently-opened
  first with stable positions on reopen; references keep the fixed newest-first
  publication-date order with unresolved placeholders last. Membership filter
  chips, reading anchors, reveal recovery and imports are unchanged, and the
  unused search/sort locale strings are removed.

Validation: Reference Center control removal (2026-09-22): the native
relationship suite passes 66/66, including the rewritten newest-first navigator
ordering fixture, chip-filter reveal recovery and reading-position retention;
the full `npm test` run passes 824/824 after the cancellation fix above.
Production build, source/test typechecks, bundle audit and full
lint/documentation checks passed. Desktop visual acceptance of the simplified
window remains open. No version bump or release.

- Align Citation Map's controls with the shared visual language: 28px rounded
  buttons and inputs, Highlight-background pressed chips for the
  References/Citing and Graph/List toggles (Graph/List now expose their active
  state), sidebar-style list rows with a highlighted selection, unified heading
  sizes, muted 12px detail/footer meta text and the shared separator strength.
  Map buttons draw their own background as well, so wrapped list-row titles
  grow their rows instead of overflowing. Graph semantics, loading, expansion
  and navigation behavior are unchanged.

Validation: Map visual alignment (2026-09-22): the native relationship suite
passed 52/52 on Windows Zotero 10.0.3, including Map mode toggles, list
selection, expansion strips and detail focus fixtures, and passed again after
the self-drawn button correction. Production build, source/test typechecks,
bundle audit and full lint/documentation checks passed. Desktop visual
acceptance of the restyled Map remains open; the whole-suite `npm test`
interaction noted below is unchanged.

- Show only the fixed localized product names **Citation Center**, **Reference
  Center** and **Citation Map** in the native window title bars, replacing the
  previous `Citations Tracker: "<paper>"`, `Citation Tracker Center` and
  per-paper Map/Reference titles. Sidebar or Map navigation no longer retitles
  a window. Unify the remaining Chinese Map naming on 关系图, replacing the
  mixed 图谱 wording in the direct-paper entry, collection entry and scope
  notices.

- Align Reference Center's presentation with Citation Center's visual language:
  bordered result cards with a title and date·venue line, colored library-status
  badges with an inline location path, chip-style library-status filters with
  counts replacing the dropdown, uniformly styled action buttons and a
  highlighted navigator selection. Location paths are no longer duplicated next
  to their navigation buttons, and card metadata no longer repeats full author
  lists and DOI URLs. The right pane now scrolls as one surface like Citation
  Center's detail pane, preserving per-paper reading anchors, and buttons draw
  their own background so wrapped labels (long navigator titles) grow the
  button instead of overflowing the native fixed-height box. Search, sorting,
  filtering semantics, imports and navigation behavior are unchanged.

Validation: Window titles and Reference Center layout (2026-09-22): the native
relationship suite passed 52/52 on Windows Zotero 10.0.3, including the updated
fixed-title assertions across sidebar navigation and the chip-based reference
filter/reveal interactions, and passed again after the whole-pane scrolling and
self-drawn button corrections that answered the user's first desktop review. Production build, source/test typechecks, bundle
audit and full lint/documentation checks passed. A full single-instance
`npm test` run reports 64 failures, but the identical failure set (mostly
`ztoolkit is not defined` in relationship session fixtures) reproduces at the
unchanged parent `ad6b072`, so it is a pre-existing whole-suite ordering or
environment issue, not introduced by this change and not yet diagnosed. Desktop
visual acceptance of the restyled Reference Center and the fixed titles in a
real profile remains open. No version bump or release.

- Consolidate the Reference Center/Citation Map implementation and follow-up
  fixes into a local handover checkpoint, with current delivery state, manual
  acceptance priorities and test-isolation instructions for the next contributor.

Validation: Handover checkpoint (2026-09-22): retain the scoped evidence below:
238 isolated regressions, the latest 52 native relationship tests, final export
typechecks/bundle audit and production install/restart/menu checks. These were
run during implementation, not repeated merely for the handover documentation.
User testing restored the item menu after disabling Inciteful and restarting;
the external-plugin cause remains unconfirmed. Manual live-network/visual and
populated-profile acceptance remain open. Handover formatting/documentation
regressions and strict staged record/whitespace checks passed. No version bump
or release is included.

- Add the missing **Open in Citation Map** item-menu entry below Reference Center.
  Resolve the selected regular paper's DOI through the read-only relationship
  service and reuse/open its References Map without changing monitoring. Disable
  the entry with an explanation for missing/invalid DOI. Deduplicate pending
  openings and reject deleted/changed targets or late responses after teardown.

Validation: Direct paper Map entry (2026-09-22): 52 native regressions passed,
including direct DOI resolution, repeated opening, missing DOI, DOI changes,
deleted items and module disposal during resolution. Production installation,
cold restart and same-version replacement checks verify the complete item popup
and new entry's enabled/disabled state. Synthetic reads do not establish live
OpenAlex acceptance. Production build/export, source/test typechecks, bundle
audit and full lint/documentation checks passed. Version remains 0.18.2.

- Shorten the selected-paper menu label to **Open in Citation Center**, aligned
  with **Open in Reference Center**; simplify the Chinese label accordingly.
  Selection, visibility and window-opening behavior are unchanged.

Validation: Menu wording (2026-09-22): production build, source/test typechecks,
bundle audit and full lint/documentation checks passed. No new behavior tests
were added for this label-only change.

- Extend the manual production probe to build and open Zotero's complete item
  context menu before testing plugin entries, covering synthetic single papers
  with and without DOI. Allow an explicit XPI path to test the delivered artifact.

Validation: Item-menu investigation (2026-09-22): the exact local export
`citation-tracker_09221035.xpi` opened the native item popup in all four isolated
Zotero 10.0.3 phases (install, cold restart, same-version replacement, restart).
The user's reported missing item menu is not reproduced; this is additional
diagnostic coverage, not a runtime fix or proof the user's environment is working.
Evidence is in `.scaffold/production-lifecycle/1790041215193/results.json`.

- Fix Map drag ownership and cleanup after capture loss, cancellation, node
  removal/filtering, identity changes and view suspension. Preserve surviving-node
  drags across ordinary updates, and defer wheel zoom during a drag. Restore
  detail keyboard focus by stable node/action identity, with a search fallback
  when an action disappears or becomes disabled; background graph/list/detail
  updates no longer restore element focus.

Validation: Map interaction follow-up (2026-09-22): all 238 isolated regressions
and 48 native tests passed. Added synthetic pointer-event coverage for pointer
ownership, cancellation, capture loss, surviving/hidden/removed/reconciled nodes
and suspension; OS pointer capture is stubbed, so actual mouse/touch acceptance
remains open. A real native-window fixture verified focus continuity after a
destination rename, fallback after its removal and no foreground takeover during
a background update. Final production build, source/test typechecks and bundle
audit, full lint/documentation regressions and temporary-index strict
record/whitespace checks passed. Normal staging is unchanged. No version change,
export, commit or push.

- Fix production bootstrap compatibility for Reference Center and Maps: schedule
  Reference rendering through the owned chrome window and construct cancellation
  controllers through the existing Zotero runtime adapter. Add a separate manual
  production-XPI lifecycle probe so browser-page tests cannot mask missing globals.

Validation: Production relationship startup (2026-09-22): the persistent-install
probe reproduced `queueMicrotask is not defined` and `AbortController is not
defined` before their corrections. The corrected production XPI passed first
installation, cold process restart, same-version replacement and another restart
in a fresh Windows Zotero 10.0.3 profile. Each phase opened Reference Center and a
local-only collection graph through native menus; committed storage checksums,
synthetic items/collection membership and a plugin setting were preserved.
[Production evidence](artifacts/relationship-native/PRODUCTION_20260922.md)
distinguishes this from upgrades of populated profiles or live-service/visual
acceptance. All 238 isolated regressions and 45 synthetic native tests passed;
the final production build, source/test typechecks and bundle audit passed.
Full lint and documentation regressions passed. Strict change-record/whitespace
checks passed through a temporary index based on `3ad5ea4e`; normal staging was
unchanged. No version bump, user-profile
installation, export, commit or push.

- Bind Reference import preflight to the service lifetime so an old confirmation
  cannot resume after plugin stop/restart. Capture execution guards before initial
  progress publication; keep already-confirmed imports independent of window
  closure and isolate late progress/results from newer operations.

Validation: Reference import and restart acceptance (2026-09-22): 238 isolated
regressions and 45 synthetic native Windows Zotero tests passed. Two new isolated
fixtures reproduced stale-confirmation and initial-publication restart races
before the fix and passed afterward; in-flight old-result isolation also passed.
Native Reference windows exercise real summary saves and collection filing after
closure, including deleted-destination metadata retention, with translator
discovery stubbed before network access. Actual AddonManager disable/enable checks
verify old relationship-owner cleanup, new-service creation and repeated-enable
stability in test mode. Production build, source/test typechecks, bundle audit,
full lint and documentation regressions passed. Strict change-record and whitespace
checks passed through a temporary index based on `3ad5ea4e`; normal staging was
unchanged. Production
storage startup, cold restart/reinstallation, live translation/PDF/service reads,
manual UI and sustained-scale acceptance remain open. No version bump, export,
commit or push.

- Cancel pending collection Map openings during teardown, including native library
  loads that finish after disposal. Release renderer DOM/layout on final closure
  or eviction while retaining Back layouts during suspension. Reuse one graph
  projection when reconciling collection positions.

Validation: Map lifecycle and sizing review (2026-09-22): 235 isolated regressions
and 42 synthetic native Windows Zotero tests passed. The pending-opening teardown
fixture failed before the fix and passed afterward. Scoped service restart checks
cover retained history, window closure, transport joining and late replies;
large-list checks cover 1,001 nodes, bounded continuation and local search/paging.
[Native measurements](artifacts/relationship-native/ACCEPTANCE_20260922.md) record
SVG DOM/geometry timings and guard behavior, not paint or pointer performance.
Production build, source/test typechecks, bundle audit, full lint and documentation
regressions passed. Strict change-record and whitespace checks passed through a
temporary index based on `3ad5ea4e`, leaving normal staging unchanged. Full plugin
startup/reinstallation, accepted import after owner closure, live service, manual
UI and sustained-scale acceptance remain open. No version bump, export, commit
or push.

- Enable reference/citing branch expansion and collapse directly in collection
  Maps. Reuse the existing paging/ownership reader, preserve shared nodes and
  paused seed progress, and refresh accepted members before surviving branches
  within one request budget. Prune disconnected or collapsed operations, reject
  late responses and keep expanded selection/layout and Back history. Atomically
  admit replacement base/branch states and retain the old graph on refusal.

Validation: Stage 7 collection branch integration (2026-09-22): 235 isolated
regressions and 39 synthetic native Windows Zotero tests passed. Fixtures cover
shared/dependent branches, local-only seeds, paged incoming reads, budgeted
base-first refresh, queued collapse, late replies, failed replacement and admission
rollback. Native fixtures cover consecutive collection expansions, selected
descendant Back restoration without new reads and orphan cleanup after explicit
scope refresh. Production build, source/test typechecks, bundle audit, full lint
and documentation regressions passed. Strict change-record/whitespace checks
passed through a temporary index based on `3ad5ea4e`, leaving normal staging
unchanged. Responses
are synthetic and local records disposable; live-service, manual visual/theme/
scaling, full lifecycle/import and sustained-scale acceptance remain open.
No version bump, export, commit or push.

- Connect collection Maps to the collection context menu and shared native Map
  window. Add explicit subtree/scope refresh, current local-location overlays and
  scope-change notices; retain the old graph on failed replacement. Preserve
  selection/layout through confirmed identity changes and collection-to-paper
  Use as Center / Back. Keep local-only navigation valid while suppressing remote
  ID actions, and reject deleted/changed-DOI navigation targets. Direct collection
  branch expansion remains pending.

Validation: Stage 7 collection window integration (2026-09-22): 228 isolated
regressions passed. Native Windows Zotero fixtures exercise direct/descendant scope,
frozen membership, independent window reuse, local titles/navigation, selection and
position migration, collection Back without remote rereads, deleted scopes/items,
failed subtree replacement/retry and changed-DOI invalidation. All 38 native tests
passed. Production build, source/test typechecks, bundle audit, full lint and
documentation regressions passed. Strict change-record/whitespace checks passed
through a temporary index based on `3ad5ea4e`; normal staging was unchanged.
Tests use synthetic responses
and disposable records in an isolated profile; manual pointer/theme/scaling,
live-service and sustained-scale acceptance remain open. No version bump, local
export, commit or push.

- Add the collection Map data foundation: immutable native collection snapshots,
  optional descendants, local-only unresolved seeds, DOI-confirmed duplicate
  bindings and evidence-backed edges within scope. Bound reads and capture size;
  stage membership refresh, retain old facts on unavailable reads, reject late
  responses and validate current local identities. Collection UI entry and its
  expansion/history integration remain pending.

Validation: Stage 7 collection data foundation (2026-09-22): 228 isolated
regressions passed, covering identity conflicts/retry, ambiguous node migration,
bounded continuation, staged refresh, cancellation and capacity refusal.
All 34 synthetic native Windows Zotero tests passed; seed fixtures cover
descendants, duplicate membership, notes/trash,
collection removal, item moves and changed DOIs in an isolated Zotero profile.
Production build, source/test typechecks, production-bundle audit, full lint and
documentation regressions passed. Strict change-record and whitespace checks
passed through a temporary index based on `3ad5ea4e`; normal staging was unchanged.
No live-service, personal-library
scale or collection UI acceptance is claimed. No version bump, export, commit or push.

- Add Map Use as Center and Back in the same window, preserving direction,
  retained relationship facts, expansion progress and per-mode reading/layout
  state. Update window reuse to the current root and restore its original Center
  routing context on Back. Reject stale navigation actions and late responses;
  bound history and reclaim inactive views under shared capacity pressure with
  explicit notices rather than silently reconstructing prior graphs.

Validation: Stage 7 center/history integration (2026-09-21): 213 isolated
regressions and 31 synthetic native Windows Zotero tests passed. Native fixtures
cover cache-independent Back, search/filter/selection/layout/camera restoration,
both direction views and list scroll, current-root reuse, history-cap/memory
eviction, fresh-base reopening of expired modes, stale actions, late hydration
and owned-session cleanup. Production build, source/test typechecks, bundle audit,
full lint/documentation regressions and strict change-record/whitespace checks
passed. Record checks used a temporary index based on `3ad5ea4e`, leaving normal
staging unchanged. Collection scope and manual pointer/theme/scaling, live-service and
sustained-scale acceptance remain open. No version bump, export, commit or push.

- Connect Map one-hop reference/citing expansion and collapse, preserving shared
  nodes, independent direction views and root-relative Center routes. Retain
  per-operation progress and account for branch staging under the shared memory
  limit. Refresh the root before surviving branches; discard collapsed/orphaned
  jobs and late replies. Bound the expansion strip's height.

Validation: Stage 7 expansion/collapse integration (2026-09-21): 212 isolated
regressions passed, including shared and dependent branches, opposite root
direction, paging across operation switches, unavailable lists, capacity rejection,
staged/failed refresh and collapse during queued/in-flight refresh. The native
`test:relationships` suite passed 25 tests in the isolated Windows Zotero profile,
including same-window expansion/collapse, no implicit next layer, direction-view
restoration and existing Center routes. Production build, source/test typechecks,
bundle audit and full lint/documentation regressions passed. Strict change-record
and whitespace checks passed against the complete local task through a temporary
index based on `3ad5ea4e`; normal staging was unchanged. Use as center / Back and collection
scope remain unimplemented; manual pointer/theme/scaling and sustained-scale
acceptance remain open. No version bump, export, commit or push was made.

- Fix Reference/Map windows closing during their initial blank-document unload,
  remove closed native handles before reuse, and prevent older Map node reveals
  from overriding later selection, filtering, dismissal or re-entry. Add the
  isolated `test:relationships` native suite with an owned-process-only exit path.

Validation: Stage 6 native window acceptance (2026-09-21): 24 tests passed in
an isolated Windows Zotero profile with synthetic responses. The suite reproduced
the startup and superseded-reveal defects before their fixes, and now covers
Reference/Map returns, independent windows, mode state, list fallback, early close,
late responses, Citation filter recovery/state preservation and SVG DOM.
[Evidence and reproduction](artifacts/relationship-native/REPORT.md) distinguish
these results from still-unrun manual pointer/visual, theme/scaling, full
lifecycle/import, live-service and sustained-scale acceptance. Stage 7 expansion,
collection and Back controls remain unimplemented.
Production build, source/test typechecks, production-bundle audit, full lint and
documentation regressions, and strict change-record checks passed. The record
check used a temporary index; normal staging and version numbers were unchanged.

- Complete root-relative Map return actions: locate a direct neighbor in its
  root's Reference/Citing list, preserving filters and independent window context.
  Reveal loaded rows locally; distinguish hidden rows from missing membership,
  reject superseded recovery actions and revalidate local root identities.

Validation: Stage 6 neighbor-return integration (2026-09-21): 202 isolated
regressions passed, including canonical identities, direction/membership gates,
filtered pagination, ambiguous local copies and inactive-window focus guards.
Native Citation return fixtures cover filter recovery, stale clear buttons,
missing cards and committed-state preservation but have only been typechecked,
not run in Zotero. Actual Reference/Citation window routing, native focus/scroll,
renderer acceptance and real-service graphs remain unvalidated.
Build, source/test typechecks, production-bundle, full lint/documentation
regressions and strict change-record checks passed. Record checks used a temporary
index without changing normal staging; no version bump, commit or push was made.

- Add the initial independent Paper Map window with References/Citing read
  sessions, SVG/list/detail views, local navigation and selected-work Center
  routes. Add header/card Map entry actions while keeping monitoring and unread
  transactions unchanged. Bound page reads, stage incoming refresh replacement
  and retain list inspection when drawing fails or exceeds its guard.

Validation: Stage 6 initial integration (2026-09-21): 185 isolated regressions
passed across Map reads/routing/layout, graph semantics and existing relationship,
import and Citation model/navigation fixtures. The synthetic browser
[renderer probe](artifacts/citation-map/RENDERER_PROBE_20260921.md) exercised named
nodes, keyboard selection and the drawing-limit branch, with DOM-update timing
samples only. Screenshot capture was unavailable; native SVG fixtures have been
added but not run. Native window/lifecycle, pointer/visual acceptance, real-service
graphs and sustained scale were unvalidated. Root-relative neighbor returns and
Stage 7 controls were unfinished at this initial integration checkpoint.
Build, source/test typechecks, production-bundle, full lint/documentation
regressions and strict change-record checks passed. Record checks used a temporary
index without changing normal staging. The separate Citation Center view suite
could not start in the isolated harness because Zotero's `IOUtils` was absent;
it is not included in the 185 passing tests.

- Add the pure Citation Map scope/evidence model: normalized nodes, consistent
  citation direction, provenance-based levels, shared/cyclic branch collapse,
  staged refresh and retained fact snapshots. Preserve in-scope evidence after
  collapse and keep filtering separate from exploration membership. No Map UI
  entry or background request is enabled by this stage.

Validation: Stage 5 graph model (2026-09-21): 21 isolated Node/esbuild/Mocha
regressions passed, covering scope/edge separation, partial and replacement reads,
cancel/continue, stale replies, conflicting independent evidence, immutable history
and unresolved collection seeds. Build, source/test typechecks, production-bundle,
full lint/documentation regressions and strict change-record checks passed. Record
checks used a temporary index without changing normal staging. Renderer, native
Map interactions, real-service graph reads and
scale/memory measurements have not been run; collection enumeration and identity
reconciliation remain later integration work.

- Connect Reference Center imports to the existing explicit destination/save
  service, including another-library capability checks, duplicate/permission
  rechecks and retained outcomes when filtered cards disappear. Keep accepted
  imports alive after window closure and preserve saved items on filing failure.
  Add subject-specific More routes between Centers, external ID/DOI Reference
  targets and read-only Citation reveals with origin hints and preserved filters.

Validation: Stage 4 implementation (2026-09-21): all 149 isolated
Node/esbuild/Mocha regressions passed, including cancelled choosers, permission
changes, duplicate destination copies, accepted saves after close, partial filing
and remote identity enrichment. Existing import, OpenAlex and Citation Center
model/navigation cases also passed, including short/full OpenAlex IDs in shared
import progress. Build, source/test typechecks and production-bundle checks passed.
Full lint/documentation regressions and strict change-record checks passed;
record checks used a temporary index, leaving normal staging unchanged.
Native Center-return/filter-action fixtures were added but not executed in
Zotero. Actual native chooser/window geometry,
closed-owner saves, cross-window rendering and real-service behavior remain
acceptance work; Map is not implemented yet.

- Add a standalone Reference Center in the existing item-menu group. Keep only
  explicitly opened papers in its navigator, load the selected source lazily,
  preserve per-paper filters/search/reading position and offer independent windows.
  Add direct-reference cards, placeholder IDs, cross-library matching, native
  location menus and separate network continuation/render pagination. Guard local
  source changes, deletion, index failures, capacity admission and closed windows.

Validation: Stage 3 implementation (2026-09-21): all 104 isolated
Node/esbuild/Mocha tests passed across controller/data and existing
OpenAlex/Citation Center model/navigation fixtures. Coverage includes target
selection, partial reads, missing metadata, identity changes and late responses.
Build, source/test typechecks and production-bundle checks passed. Native XUL
XML parsing and inclusion of the window/CSS in the built XPI were verified.
Full lint/documentation regressions and strict change-record checks passed;
the latter used a temporary index, leaving normal staging unchanged.
Native Reference Center display, theme, keyboard/menu behavior and lifecycle
acceptance have not yet been run; no real-service or memory performance claim is
made. Reference imports, Center-to-Center routes and Map remain later stages.

- Add the plugin-owned relationship queue/cache and retained Reference read
  sessions: progressive hydration, bounded continuation, source-refresh recovery,
  identity invalidation and isolated cancellation. Reclaim inactive result payloads
  before pausing new model loads, preserving reading state and current views.
  Join active browsing work during runtime disposal. Share per-key OpenAlex
  rate-limit admission with monitoring while keeping quota probes available.

Validation: Stage 2 (2026-09-21): all 73 isolated Node/esbuild/Mocha tests passed
across relationship reads, queue/cache/sessions, existing OpenAlex transport and
runtime-lifecycle fixtures. Coverage includes callback cancellation, inactive
result eviction, atomic membership replacement and late quota-probe isolation.
Build (including source/test typechecks), lint and documentation checks passed.
At that stage no Reference Center window was exposed. Native startup/shutdown, real-service
interleaving and representative memory/responsiveness measurements remain unrun;
serialized model guards are not measured JS heap limits.

- Define the dependency-ordered Reference Center / Citation Map implementation
  plan and begin its relationship-read foundation. Add separate metadata/reference
  profiles, immutable snapshots, explicit unavailable/empty states, bounded batch
  reads with missing-ID reporting and a single-page citing adapter. Preserve the
  existing monitoring DTOs and complete-result transport callers; no new UI entry
  or background read is enabled yet.

Validation: first relationship-reader slice (2026-09-21): all 46 relationship and
existing OpenAlex tests passed in an isolated Node/esbuild/Mocha harness using
mocked Zotero HTTP, with no profile or live service access. `npm run build`
(source and test typechecks plus production-bundle check), `npm run lint:check`
and documentation regressions passed. Native Reference Center / Map windows,
real-host transport and live OpenAlex coverage were not tested in that slice;
window controllers were not yet implemented. Fixtures are in `test/relationships.test.ts`
and `test/openalex.test.ts`; native execution remains separate acceptance.

- Preserve source findings from the withdrawn native PDF page/session and
  browser-assisted retrieval investigation, including binary transfer, save-session
  boundary and the separate native translation actor's HTTP/teardown behavior.
  Distinguish existing Zotero behavior from proposed attachment-only
  routes; production retrieval and package version are unchanged.

Validation: PDF retrieval source review (2026-09-21, Zotero 10.0.3 build
20260917164924): inspected installed native page, translator, HTTP and attachment
implementations and upstream Connector sources pinned in the import design,
including attachment transfer, translation wrapper, actor HTTP, teardown and
messaging. Formatting and documentation
structure/link checks passed. This is source evidence only: session continuity,
cancellation, disposable-profile execution, publisher downloads and campus-network
success rates have not been tested. The user subsequently withdrew this expansion
from the development plan; the source audit remains reference material only.

- Remove PDF retrieval expansion from the plan at the user's request. Record the
  accepted citation-map direction and proposed independent-window interaction:
  one-hop References/Citing graphs with within-scope edges, explicit expansion,
  detail cards and local collection navigation. Separate scope/filter/display
  state and define collapse, refresh and partial-data behavior. Give the Map UI
  its own proposal with a wireframe and state presentation, keeping graph/data
  contracts and acceptance in the feature plan. Specify reuse boundaries,
  progressive query contracts, citation evidence, bounded memory caching and
  window-owned cancellation. Clarify DOI-less local navigation, collection seed
  eligibility, refresh evidence replacement, cancel/collapse distinctions and
  hidden-selection/partial-load presentation. No runtime feature is implemented.

Validation: inspected current OpenAlex selected fields, local navigation code
and official data/graph documentation (2026-09-21). Reviewed scope/expansion
examples, including shared expansion nodes, disconnected cycles, view filters and
partial refresh, document ownership, the UI wireframe and state presentation,
transport cancellation, full-result monitoring APIs and DOI-index limitations,
identity and seed boundaries, refresh/collapse races, stale evidence, hidden
selection and separate model/rendering budgets,
and separated proposals from existing Center behavior;
formatting and documentation checks passed. No graph implementation, performance
test or comparative database-coverage measurement has been run.

- Add the Reference Center proposal for an independent direct-reference list,
  state-dependent controls and reuse of local navigation/import services. Define
  shared relationship reads, field-aware caching and staged refresh, with the
  standalone list preceding Map implementation. Specify direct Center routes,
  directional Map entry/reveal and independent window state while preserving
  Citation Center monitoring/unread transactions. Cover identity changes, retained
  history, navigator-search stability and graph-renderer fallback.
  Add a synthetic interactive detail mockup and clarify action hierarchy,
  persistent import feedback, scoped counts and hidden-selection presentation.

Validation: reviewed current Center model/view/list coupling, monitoring cache and
service-owned import lifecycle against the proposal (2026-09-21). Reviewed Center
open-intent/coverage boundaries and cross-module identity, cancellation, filtering,
refresh, history and failure-recovery scenarios. Browser interaction checks on
the synthetic mockup verified filtered import completion, node selection,
explicit expansion and return-to-list reveal with filters retained. Screenshot
capture was unavailable; native visual geometry remains unverified. Formatting,
whitespace and documentation checks passed. These are design reviews only: no Reference Center
or Map runtime, native-host integration or performance tests were run.

## 0.18.2 - 2026-09-19

- Separate native Windows menu geometry/scrolling acceptance from cross-platform
  popup-constraint checks. Check library, root and two submenu levels on every
  host, and bound popup-opening waits so failures restore the synthetic fixture
  before later tests run. Other desktop geometry remains explicit acceptance.

- Fix the official New Collection child saving under the previous parent after
  keyboard selection of a parent menu. Route that command through its native
  submenu entry, preserve pointer/nested selection and reject inconsistent
  returned destinations before saving.

- Fix parent-collection keyboard selection accepting the previous destination.
  Unify parent commands and pointer selection, ignore descendant command bubbling,
  rebind native selection after menu rebuilds and reject displayed/stored target
  mismatches on Add. Preserve native Zotero save-error messages across window realms.

- Place Add to the right of Cancel in the import destination dialog, retaining
  New Collection on the left and Add's native confirmation role.

- Constrain import destination menus and submenus to the screen work area to
  avoid taskbar overlap. Move New Collection to the native bottom-left action
  button and align the full-width selectors, labels and current destination path.

- Replace the import destination's flat collection list with Zotero's native
  hierarchical menu, preserving root/parent selection and showing the complete
  selected path. Add an owned **New Collection…** action using Zotero's official
  dialog, with explicit destination validation, session-only failed drafts and
  separate creation/import confirmation. Preserve committed collections across
  cancellation or refresh failure; no destination-memory preference is added.

- Calibrate documentation requirements by risk: keep integrity, identity and
  irreversible-operation boundaries strict while allowing implemented recovery,
  environment-aware timing checks and proportional intermediate records.
  Correct fixed-interval, token-refresh and upload-confirmation acceptance;
  distinguish local commit from hosted upload failure. Clarify that maintained
  audits can be corrected while frozen evidence stays intact, and align the
  sync design with active collection targets. Runtime guards are unchanged.

- Clarify published-version selection and incomplete tag publication in the
  release checklist; local tags and the moving update-feed tag are not evidence
  of the last published version. Align manual sync checks with Mark as Read and
  discovery of new unread citations. Replace the schema design's historical
  status header with links to the original cutover record and current status.
  Specify sending-device upload before receiving-device manual sync and separate
  Zotero membership propagation. Correct the compatibility audit's active
  collection-monitoring commands and their acceptance scope. Keep exact storage
  growth expectations in the regression fixture instead of a drifting policy table.

- Separate current migration/sync validation scope from release requirements.
  Isolate older sync observations and prefilled environment/result tables in a
  frozen historical section; candidate fields no longer inherit an old version.
  Add current-owner notices to the original storage reports while preserving
  their bodies and runnable test entries.

- Add task-based documentation routes and a separate operational-guide category.
  Retire the beta.8 multi-item repair plan after reconciling identity/migration
  rules with current code and transferring outstanding acceptance to maintained
  checklists. Preserve its historical body and replace repeated performance
  measurements in the product design with their authoritative evidence link.

- Check merge-introduced version changes and final package/lockfile consistency,
  while allowing merges to inherit a prepared parent version without regressing
  below another parent. Let fixes to a
  verified prepared, untagged version update its dated notes and validation.
  Keep historical checks repeatable after tagging; require fresh records for
  changes after the tag even when the checked range includes old preparation.
  Reject placeholder bullets and empty scoped validation paragraphs in release
  records, preserving ordinary prose that mentions TODO labels.

- Consolidate handoff rules into their existing authorities, shorten validation
  records by scope/revision, and distinguish repository implementation from
  published release behavior. Check every scoped Validation paragraph.

- Harden Citation Center navigation against late queued requests and refresh
  completions. Explicit Unread entries override saved All filters after switching
  papers; cache reads from superseded selections and closed-window callbacks no
  longer update the view/cache, and old refresh cleanup cannot hide a newer
  operation's progress. Remove previous-paper actions during asynchronous
  navigation after saving reading state.

- Keep Citation Center sidebar navigation in the current window and preserve
  All/Unread after marking citations read. Move independent-window creation to
  the sidebar's Open in New Window context action, with English/Chinese labels.
  Update the title on selection and restore the requested paper when reopening
  its standard entry after navigating elsewhere.

- Establish a shared recording workflow for all models and sessions, with
  document classification/retirement rules, handover checkpoints, staged commit
  checks, CI range checks and dated release-record guards. Maintenance exceptions
  require a reason; each clone explicitly enables its local hook.
- Apply recording checks to complete tasks rather than every intermediate
  commit: ordinary local commits receive reminders; version/release guards and
  complete-range checks remain strict. Allow maintenance messages and test-only
  validation updates, remove the reason-length threshold, and scope required
  reading and verification to the change. Refresh validation for new behavior
  and allow normal release prose about TODO labels.

- Clarify documentation ownership, separate current behaviour from historical
  plans, and align Citation Center descriptions and manual checks with the
  implementation. Document the actual scope of sync optimization stages 3–6
  without treating partial mechanisms as completed acceptance.
- Extend documentation checks to reject duplicate classifications, broken local
  Markdown links/heading anchors and missing or repeated current-document titles.
  Frozen bodies remain unchanged; only their opening notices are link-checked.

Validation: Publication acceptance (2026-09-19): prepared commit `38daf8c`
passed [main CI](https://github.com/wangshang-one/zotero-citation-tracker/actions/runs/35446110716).
Annotated `v0.18.2` points to that commit; the
[release workflow](https://github.com/wangshang-one/zotero-citation-tracker/actions/runs/35446290647)
passed all gates, including 643 Linux regressions with the three documented
Windows-only tests pending. The private
[GitHub release](https://github.com/wangshang-one/zotero-citation-tracker/releases/tag/v0.18.2)
contains `citation-tracker.xpi` (270601 bytes). Downloaded XPI and the `release`
tag's `update.json` agree on `0.18.2`, permanent add-on ID, compatibility range,
immutable download URL and SHA-512. The XPI's SHA-256 also matches GitHub's asset
digest: `29ea2f9ea529418985007dbb6df52f1830431b10c8e885e198805015fbe12024`.
Clean installation, restart and upgrade over `0.18.1` were not exercised with the
downloaded asset; real-library/multi-monitor and two-device acceptance remains
open. Private distribution still requires authenticated download and manual
installation. Original preparation and earlier scoped evidence below is preserved.

Validation: Release preparation (2026-09-19, Windows/Zotero 10.0.3, `0.18.2`
working tree based on `88a7a4d`): all 646 native regressions, `lint:check`
(including 14 document and 29 record fixtures), production build, source/test
typechecks and bundle audit passed. Built XPI and `update.json` agree on version,
add-on identity, compatibility range and SHA-512; the XPI references the single
`update.json` feed. The version follows verified published `v0.18.1`, using the
user-requested patch increment. Preparation CI and tag publication are pending.
Downloaded-release installation, restart and upgrade over `0.18.1` have not been
run. Real-library/multi-monitor acceptance, other desktop hosts and the opt-in
Supabase two-device matrix remain untested. Earlier scoped evidence below is
retained with its original revision and limitations.

Validation: CI popup measurement correction (2026-09-19): main runs
[#86](https://github.com/wangshang-one/zotero-citation-tracker/actions/runs/35443809119)
and [#87](https://github.com/wangshang-one/zotero-citation-tracker/actions/runs/35443867439)
passed lint/build but failed the immediate positive-height assertion in the
Linux menu geometry test (642 regressions passed). Bounded waiting in
[run #88](https://github.com/wangshang-one/zotero-citation-tracker/actions/runs/35444682758)
confirmed an empty native rectangle and closed state despite laid-out DOM bounds.
The DOM-measurement attempt in
[run #89](https://github.com/wangshang-one/zotero-citation-tracker/actions/runs/35444978322)
then timed out opening a submenu and left its synthetic builder active, causing
cascading fixture failures. That measurement fallback is removed. Real geometry
remains a Windows regression; every host checks constraints on library/root and
two submenu levels, and popup waits reject before the suite timeout so cleanup
runs. At `deadf1c`,
[CI #90](https://github.com/wangshang-one/zotero-citation-tracker/actions/runs/35445332341)
passed build, lint and the Linux suite: 643 passed, with three explicit Windows
tests pending (geometry and two pre-existing localization checks). Windows/Zotero
10.0.3 passed all 646 regressions, `lint:check`, source/test typechecks, production
build and bundle audit. Linux/macOS real desktop geometry remains untested.
Plugin runtime and package version are unchanged.

Validation: Destination post-fix review (2026-09-19, Windows, Zotero 10.0.3,
unchanged runtime): three temporary native diagnostics passed: selection after
opening actual nested popups, one forwarded command after rebuilding the official
child menu, and rejection of a parent deleted while that child is open followed
by successful recovery to library root. No new reproducible defect was found in
these paths. The prior 645-regression result below is reused, not a new full-suite
run. Probes used only the isolated profile; multi-monitor/DPI, other host versions,
large-library responsiveness and real group-permission transitions remain outside
this review.

Validation: Destination child selection fix (2026-09-19, Windows, Zotero 10.0.3,
local working tree): 645 Zotero-hosted regressions, `lint:check`, source/test typechecks,
production build and bundle audit passed. Seven added native cases cover the
original parent-command failure, nested/leaf choices, pointer selection from a
different initial target, library root, cancellation and inconsistent returned
parents. Tests check displayed selection and saved parent, and run only in the
isolated profile. Native menu timing and Zotero's private controller are unchanged;
other hosts, mixed-DPI/multiple monitors and remote input timing remain untested.

Validation: Destination child follow-up review (2026-09-19, Windows, Zotero
10.0.3, unchanged runtime): 638 existing regressions passed; one temporary native
diagnostic failed. In the official New Collection child, a parent menu's
`doCommand()` (the native closed-list keyboard command path) updates the visible
target while the accepted parent stays at its initial library root. The plugin
then saves the collection at that root. This pre-fix diagnostic is not a passing
acceptance result; the subsequent fix is validated above and summarized in
[the focus design](doc/design/CITATION_WINDOW_FOCUS_DESIGN.md#import-destination-and-feedback). Test fixtures
used only the isolated profile. Other hosts and physical keyboard/remote-session
timing were not validated by this command-path diagnostic.

Validation: Destination keyboard/error fixes (2026-09-19, Windows, Zotero
10.0.3, local working tree): 638 Zotero-hosted regressions, `lint:check`, source/test
typechecks, production build and bundle audit passed. Permanent
[destination regressions](test/citationDestination.test.ts) now cover the two
previously failing native-command/cross-realm-error probes, mismatched displayed
targets, descendant command isolation and rebuilt native selection. Existing
mouse selection, create/cancel/retry, shutdown and geometry checks also pass.
Remote-session latency, mixed-DPI/multiple monitors, group-permission changes
and other host versions remain untested.

Validation: Destination implementation review (2026-09-19, Windows, Zotero
10.0.3, unchanged runtime): the existing 634 regressions passed. Four temporary
native diagnostics additionally passed long-path/button visibility and the
official child menu's work-area bounds in this environment, but reproduced two
defects in the pre-fix runtime: a parent-menu keyboard command changes the visible target
without changing the accepted destination, and a cross-realm save exception
loses its message. These diagnostics are observations, not fixes or a passing
acceptance claim; the subsequent fix is described above and in
[the focus design](doc/design/CITATION_WINDOW_FOCUS_DESIGN.md#import-destination-and-feedback).
Mixed-DPI/multiple monitors, group-permission changes and other host versions
remain outside this run. No remote latency measurement was performed.

Validation: Destination layout, taskbar and button-order correction (2026-09-19, Windows,
Zotero 10.0.3, local working tree): 634 Zotero-hosted regressions, `lint:check`,
source/test typechecks, production build and bundle audit passed. Native
[geometry regressions](test/citationDestination.test.ts) measure both long root
and nested popup bounds near the screen bottom, scroll their last entries into
view, and check field alignment and Cancel preceding Add in the bottom action row.
The native creation, confirmation and cancellation regressions also passed after
reordering the buttons. The user's screenshot
documents the earlier overlap; this run does not establish acceptance on their
exact screen setup, mixed-DPI monitors or other taskbar positions/platforms.

Validation: Hierarchical destination and native collection creation (2026-09-19,
Windows, Zotero 10.0.3, local working tree): 632 Zotero-hosted regressions,
`lint:check` including 14 document and 29 record fixtures, production build,
source/test typechecks and bundle audit passed. The
[native destination tests](test/citationDestination.test.ts) cover parent/root
and nested selection, duplicate names, rename/move/delete, stale callbacks,
capability fallback, successive creation, draft retry, duplicate actions,
owner closure during save and committed-save/menu-refresh failure recovery.
Large-library desktop scrolling, keyboard/foreground behavior, multiple editable
libraries, other Zotero versions/platforms and remote CI remain untested.

Validation: Risk-based documentation review (2026-09-19, Windows): formatting,
14 document and 29 record regressions, and structure/link checks passed.
Compared scheduling, forced authentication refresh, local-commit/upload order
and response confirmation with their implementation and existing fixtures.
This changes documentation expectations only; runtime guards are unchanged.
Native Zotero/device tests, timing measurements and remote CI were not rerun.

Validation: Release-boundary and historical-evidence cleanup, including the
publication-baseline, manual-sync, compatibility and storage-policy corrections
(2026-09-19, Windows): formatting, 14 document and 29 record regressions, and
documentation structure/link checks passed. Git fixture tests required execution
outside the sandbox after a `spawnSync git EPERM` restriction. Checked Mark as
Read, new-unread discovery, manual upload gating and collection-menu context
handling against the source. Reviewed the storage fixture's byte expectations;
no new capacity or timing measurement was performed. The original schema cutover
observations remain in the linked archive. Compared the two storage reports with their
original Git contents: only opening notices were added, and their local links
and anchors resolve. All seven full historical paragraphs and both old tables
remain in the checklist's historical section. This round changes Markdown only;
production build, native Zotero tests and remote CI were not rerun.

Validation: Documentation architecture cleanup on top of the local record-check
fixes (2026-09-19, Windows): `lint:check` passed with 14 document and 29 record
regressions; production build, source/test typechecks and bundle audit passed.
Task routes, guide classification and duplicate/link guards are covered by
[document fixtures](scripts/check-docs.test.mjs). The retired plan's body is
unchanged, and transferred rules were checked against current source. No plugin
runtime changed; native Zotero, real-device acceptance and remote CI were not
rerun. Historical measurements remain in their original evidence reports.

Validation: Record-check boundary fixes on top of `1cf6870` (2026-09-19, Windows):
`lint:check` passed, including 13 document and 29 record-check regressions;
production build, source/test typechecks and bundle audit passed. Isolated Git
fixtures cover merge-only changes, version regression rejection, prepared-version
fixes, historical reruns before/at lightweight and annotated tags, divergent tags
and post-tag record isolation; parser fixtures cover empty validation and nested
placeholder bullets in [the checker tests](scripts/check-records.test.mjs).
Native Zotero tests and remote CI were not rerun; plugin runtime is unchanged.

Validation: Documentation ownership/format cleanup (2026-09-19, Windows):
`lint:check` passed, including 13 document and 16 record-check regressions;
production build, source/test typechecks and bundle audit passed. Scoped-record
coverage is in [the checker tests](scripts/check-records.test.mjs). No plugin
runtime changed; native Zotero tests and remote CI were not rerun for this cleanup.

Validation: Sidebar navigation at `17912fe` (Windows): 622 Zotero-hosted tests,
`lint:check` and production export with source/test typechecks and bundle audit
passed. Synthetic unread data and delayed callbacks cover navigation, filters,
progress ownership and closed-window isolation; see
[the native regression](test/citationCenterResize.test.ts). Real-library visual
acceptance, macOS and the two-device matrix remain untested.

Validation: Earlier documentation governance at `7d9e2fa`:
[remote CI](https://github.com/wangshang-one/zotero-citation-tracker/actions/runs/35410068543)
passed records, lint, build and Zotero tests. That run does not validate later
navigation or documentation changes. The earlier scheduler review recorded
13 passing deterministic scenarios in
the scheduler probe (`artifacts/sync-reliability-review/scheduler-regression.mjs` at e536656).

## 0.18.1 - 2026-09-18

- Update `@supabase/realtime-js` from 2.112.4 to 2.116.0. This one ships inside
  the XPI and runs on the reader's machine, unlike the build tooling below.
- Update `zotero-plugin-scaffold` from 0.8.2 to 0.9.2. Dependabot groups this as
  a non-major change and it is not: for a `0.x` package semver puts breaking
  changes in the minor position, so it carries the weight of a major and was
  merged on its own rather than batched with the four tool upgrades still open.
- Publish deliberately, to exercise the release pipeline under scaffold 0.9. CI
  never runs the release workflow, which fires only on a tag, and the notes now
  come from a `release.changelog` hook that a scaffold upgrade could change
  without failing anything else. A green CI could not have told us.
- Restructure the documentation. `CODEX_HANDOFF.md` went from 1932 lines to 505:
  session records moved to `doc/archive/HANDOFF_ARCHIVE.md`, and the descriptions of how
  the plugin works moved to `doc/design/PRODUCT_BEHAVIOR_DESIGN.md` and
  `doc/design/CROSS_DEVICE_SYNC_DESIGN.md`, which is where that question is answered.
  `doc/DOCUMENTATION_RULES.md` states what each document must record, and
  `npm run check:docs` enforces the parts a machine can decide.
- Correct several documents that described behaviour removed on 2026-09-18: the
  import notification, the collection-filing retry, and the call into Zotero's
  available-file resolver. Each correction was checked against the source.

Validation: 622 tests, lint, type checks, production build and bundle audit
passed locally, and `npm audit` reports no vulnerability in the runtime
dependencies. The plugin's own code is unchanged from `0.18.0`; what changed in
the XPI is the bundled realtime client. Still open: the Supabase two-device
matrix and the macOS upgrade, so hosted synchronization remains a preview and is
not production-ready. Distribution stays private, so Zotero's updater cannot
reach this release; install the XPI by hand.

## 0.18.0 - 2026-09-18

- End the `0.17.0-beta` line. Versions are three-part with no prerelease
  suffix: a fix increments the last position, new behaviour increments the
  middle one, and `1.0.0` is reserved for the first public release. This is a
  deliberate change of scheme, not a skipped number.
- Publish one update manifest. The separate beta and stable feeds existed to
  keep two version lines apart, and there is now one line. The XPI from this
  release points at `update.json`; `update-beta.json` stays where it is,
  pointing at `0.17.0-beta.14`.
- Bind the open release gates to distribution instead of to the version string.
  A version number never carried that guarantee. What must stay closed while a
  gate is open is making the repository or its releases publicly readable. Each
  release now names the state of its gates in the Validation paragraph below,
  which can say which gate is open where a `beta` suffix could only say that
  something was unproven.
- Restore the local export filename. `npm run export:local` referenced an
  undefined name after the previous cycle's release-notes fix and could not
  produce an XPI.
- Publish the written release notes. The previous release's notes listed every
  conventional commit in the repository's history: the release job cloned a
  single commit, and the generator resolves its range from the preceding tag.
  The job now fetches the full history, and the notes are cut from this file.
- Record that both real-Windows focus acceptance gates have passed. Adding a
  citing work keeps the Citation Center in front, and a background check raises
  nothing. The focus behaviour is settled; the remaining unverified items are
  multi-monitor geometry and menu length in a large collection tree, neither of
  which bears on focus.

Validation: 622 tests, lint, type checks, production build and bundle audit
passed locally. The plugin's runtime code is unchanged from `0.17.0-beta.14`;
everything above is version, release and documentation work, and the only
difference a user meets is the update URL inside the XPI. Real Windows focus
acceptance: both gates passed. Still open: the Supabase two-device matrix and
the macOS upgrade, so hosted synchronization remains a preview and is not
production-ready, and the 32 MiB local transaction limit is unchanged.
Distribution stays private, so Zotero's updater cannot reach this release;
install the XPI by hand.

## 0.17.0-beta.14 - 2026-09-18

- Remove the temporary focus diagnostics. The intermittent focus loss during an
  import is located and gone: on real Windows the Citation Center now holds
  focus through every stage of an import, including completion. The cause was
  the outcome notification removed in the previous version, identified by two
  runs in which the Center lost focus about 120ms after that notification
  appeared and regained it almost exactly its 5000ms lifetime later.
- Stop calling the deprecated `Zotero.Libraries.isEditable`. Zotero 10 warns on
  every call, and this plugin asks the question on every card render and every
  import, so the old name was filling the debug log with its own noise.

Validation: 622 tests, lint, type checks, production build and bundle audit
passed locally. Real Windows focus acceptance: the import path is confirmed
clean and no longer carries diagnostics. The second gate, triggering a
background check while another application is focused and confirming that no
window is raised, remains open, so the focus behaviour is not yet claimed
settled in full. Hosted sync remains a preview and the 32 MiB local transaction
limit is unchanged. This release does not claim full cross-platform production
readiness.

## 0.17.0-beta.13 - 2026-09-18

- Carry import progress on the Add button itself: Add to Library, Adding…,
  Finding PDF…, then Show in Collection, which opens the item that was just
  created. The outcome panel along the bottom of the Citation Center and the
  transient outcome notification are both gone; they said the same thing the
  button can say, and the notification was a window of its own that took focus
  away from the Center for as long as it was visible.
- Attach a PDF only when OpenAlex already reports an open-access file. The
  plugin no longer calls Zotero's own file search and no longer reads publisher
  landing pages. Zotero's Find Available PDF stays where it belongs, on the
  right-click menu, under your control. Imports are now predictable: one that
  met a publisher answering 502 previously retried through a backoff of more
  than four minutes.
- Return to the window you clicked in after choosing an import destination.
  The chooser now declares that it belongs to that window, so closing it no
  longer activates the Zotero main window.
- Stop Zotero's own attachment progress window from appearing during an import.
  Metadata translation no longer downloads attachments, which also removes the
  duplicated search that fetched the same sources twice.
- Report a collection-filing failure accurately. It said the work could not be
  added, when the metadata had been added and only the filing had failed.
- Stop background citation notifications from opening a window or taking focus.
  They are now Zotero notifications, so the one-click jump to the unread view is
  gone; unread citations remain reachable through the Citation Status column,
  the collection tree reminders and the paper context menu.
- Report Refresh All failures instead of hiding them. A batch where papers
  failed previously looked identical to one that succeeded.
- Keep an unresolved load failure visible until it is resolved, instead of
  letting a background update replace it with the stale list it failed to
  refresh.
- Explain a failed navigation from the sidebar, matching the result cards.
- Add a No DOI result filter so citing works that cannot be matched are
  reachable and the local-library counts account for every result. Rename the
  In Library filter to In Any Library, which is what it selects.
- Report settings failures in the settings window rather than interrupting the
  Zotero main window, and stop recording ordinary interface states as errors in
  the Zotero error console.
- Recover statistics workers after transport failures on explicit refresh, mark
  monitoring-count changes stale, and invalidate local/disk statistics together
  when the local runtime changes.
- Expand Sync Data with distinct saved-state and snapshot limits;
  distinguish account payload from project quota and expose read-only refresh,
  timestamps and the Supabase dashboard.
- Measure committed storage in a dedicated background worker. Guard stale
  results across runtime/session changes and settings-window closure; preserve
  same-account cloud statistics with their original time when refresh fails.
- Remove Citation Center navigation toolbars and their history-only state.
  Keep sidebar navigation, per-paper reading state and existing Zotero menu
  entry points. Preserve view-error retry in an independent, normally hidden
  region with shell-owned layout.

Validation: 622 tests, lint, type checks, production build and bundle audit
passed locally. Real Windows focus acceptance: the first gate passed, and the
notification measured taking focus has since been removed, but that removal is
not yet confirmed on a real machine and the second gate, triggering a
background check while another application is focused, remains open. This
release therefore does not claim the focus behaviour is settled. It still
contains temporary focus diagnostics that write to Zotero's debug output; they
are removed once the acceptance run is clean. Hosted sync remains a preview and
the 32 MiB local transaction limit is unchanged. This release does not claim
full cross-platform production readiness.

## 0.17.0-beta.10 - 2026-09-15

- Repair per-item citation state projection and guarded hosted synchronization,
  preserving distinct Zotero item identities even when they share a DOI.
- Add independent paper windows alongside the monitoring overview, with window
  reuse, reading-position preservation, and overview Back/Forward navigation.
- Preserve import progress and partial-failure recovery across list updates and
  window closure; use the invoking window for collection selection and feedback.
- Fix imports in Zotero environments without structuredClone.
- Share equivalent UI refresh tasks while preserving per-window cancellation
  and notification visibility rules.
- Unify the two-pane layout and opening geometry. Paper windows retain local
  layout adjustments; only the overview provides Refresh All.
- Standardize local installation exports as citation-tracker_MMDDHHmm.xpi.

Validation: 594 tests, lint, type checks, production build/audit and 13 scheduler
regression scenarios passed locally. Real Windows focus acceptance, large-library
performance measurement and this UI candidate's two-device regression remain
pending. Hosted sync remains a preview; the 32 MiB local transaction limit is
unchanged. This release does not claim full cross-platform production readiness.

## 0.17.0-beta.5 - 2026-09-14

- Move the seven large Citation Tracker business-state values out of Zotero
  preferences into a worker-validated, generation-based file transaction
  store under the Zotero profile. Preserve complete monitoring, citation,
  coverage, canonical, lineage, and logical-clock state.

- Add a restart-safe one-time importer with an independent raw-source backup.
  Legacy values are cleared only after the new generation is committed,
  reloaded, and matched exactly; interrupted cleanup resumes on the next start.

- Serialize business mutations through one runtime queue and commit local
  state, canonical state, and logical-clock advances together. Reject stale
  synchronization plans instead of overwriting changes made while network
  work was in progress.

- Keep the current and previous verified generations, recover a damaged
  current pointer from the verified previous pointer, check transaction size
  and available disk space before writes, and wait for accepted transactions
  through plugin disable and profile shutdown.

- Remove the former startup canonical-to-preference repair path and the seven
  preference defaults. Preview and display paths now read the in-memory local
  state snapshot without performing hidden writes.

- Distinguish verified state damage from operational recovery failures and
  require an explicit choice before restoring a previous generation. Retry
  stale hosted apply plans against fresh local state using the shared bounded
  conflict budget.

Hosted synchronization remains a preview. The local 32 MiB transaction
safeguard remains in place; long-term capacity expansion and the remaining
failure-recovery and macOS/Windows validation gates are not completed by this
release.

## 0.17.0-beta.4 - 2026-09-06

- Fix the unresponsive library and collection selectors in Add Citing Work
  with a native Zotero destination dialog, destination validation, and clean
  cancellation when the plugin shuts down.

- Keep unread and current Citation Status rings the same size, refine digit
  sizing and placement, and preserve selected-row and collection-indicator
  presentation.

- Improve Citation Center resizing with minimum pane widths, a remembered
  split ratio, adaptive reset, and wrapping action buttons. Align sidebar
  documentation with its intentionally badge-free design.

- Fix the Zotero 10 startup column error by waiting for collection selection
  and item-tree readiness in order before registering Citation Status.

- Add a targeted Windows Zotero 10 workaround for missing native window-button
  translations that caused an undefined startup exception. Both startup errors
  were absent in the latest user-profile startup report with the installed
  build verified against the exported XPI.

- Add native dialog, pane-resizing, startup, and plugin lifecycle regression
  coverage. Keep the optional strict pixel-centering audit outside the default
  test suite, and provide timestamped local test exports in `.scaffold/build/`.

Hosted synchronization remains a preview; the broader cross-device validation
matrix is still required. The localization workaround is Windows-specific;
a generic undefined startup exception observed on Linux CI remains untraced.

## 0.17.0-beta.3 - 2026-09-04

- Fix collection-tree monitoring reminders disappearing after a normal Zotero
  restart by loading monitored items' field data and collection memberships
  before startup observers and reminder badges inspect them.

- Use Zotero's platform-native path joiner for local OpenAlex result-cache
  files, preventing mixed-separator paths from failing on Windows.

## 0.17.0-beta.2 - 2026-09-04

- Reorganize the Citation Tracker settings pane into Zotero-native feature
  groups with consistent hierarchy, indentation, spacing, and state
  presentation.

- Refine the OpenAlex connection controls and present connection status, daily
  credits, last check time, and retry information as separate status fields.

- Read OpenAlex credit information from the official rate-limit response body,
  with response headers retained as a fallback. Missing quota data is no longer
  misreported as `0 of 0`.

- Refine Supabase account, synchronization, device-list, local-data, and
  cloud-data presentation without changing the guarded synchronization
  transaction or stored synchronization state.

- Hide internal snapshot recovery tools from the ordinary settings pane and
  clarify the distinction between local synchronization data and hosted cloud
  data.

- Add regression coverage for OpenAlex quota parsing, connection-state
  presentation, sign-in button state, device-list presentation, and
  synchronization data summaries.

## 0.17.0-beta.1 - 2026-09-03

- Reorder the paper context menu around the selected paper. Existing usable
  results expose **Open This Paper in Citation Center** first, immediate checks
  and source-aware monitoring actions follow, and the lower-frequency global
  **Open Citation Center** entry remains at the bottom. Unchecked papers do not
  show a paper-specific opener. Dynamic separators distinguish result viewing,
  immediate checks, monitoring, and the global entry while remaining valid for
  single and multiple selections.

- Replace the development-only add-on ID
  `zotero-citation-tracker@local` with the permanent public identity
  `zotero-citation-tracker@wangshang-one` before the first GitHub release.
  Existing development installations must remove the old-ID add-on once and
  install the newly built XPI; Citation Tracker preferences and protected
  OpenAlex/Supabase credentials do not use the add-on ID and remain available.

- Record the agreed next lifecycle architecture without implementing it yet.
  A future plugin start will create one fresh `RuntimeSession` that exclusively
  owns single-use process service instances; the current restartable,
  generation-guarded lifecycle remains the working foundation until that staged
  migration is completed.

  Withdrawal addendum (2026-11-10): this proposal was withdrawn after source
  review; it is not current or deferred work. The original release note above
  records the historical decision only. Current behavior belongs to the
  [lifecycle design](doc/design/PRODUCT_BEHAVIOR_DESIGN.md#runtime-lifecycle-and-startup-boundaries).

- Make the paper context menu describe monitoring state precisely. Unmonitored
  papers offer Check and Monitor; effectively monitored papers offer Refresh;
  collection-only papers can add an independent direct rule; directly monitored
  papers offer Stop; and papers monitored both directly and through a collection
  offer Stop Independently. Adding an independent rule to an already covered
  paper does not schedule a duplicate new-target check. Citation Center gains no
  additional monitoring button.

- Record the 2026-09-03 focused Windows smoke validation: two installations
  retained distinct device identities, bidirectional automatic synchronization
  propagated state, and Zotero restart restored the plugin, Citation Status,
  and collection-tree UI. The broader release matrix remains required.

- Close the remaining process-lifecycle gaps after the startup architecture
  rebuild. Runtime shutdown is now joinable, generation-owned background work
  is awaited, and process services support a complete start-stop-start cycle.
  Hosted synchronization stops at guarded transaction boundaries and cannot
  apply or upload after its owning runtime has stopped. Main-window UI
  attachment is atomic and retryable, context-menu registration rolls back
  partial failure, notification dialogs are closed by shutdown, preference-pane
  registration is generation-owned, and the local citation-library index can
  be initialized again after disposal.

- Fix the lifecycle regression that could stop Citation Tracker before its
  startup hook ran in Zotero's bootstrap sandbox. DOM abort controllers are
  now resolved lazily from Zotero's main-window global through one platform
  adapter; process and per-window lifecycles share that boundary, while their
  pure controllers remain independently testable. This restores startup
  without reintroducing timing delays, polling, or duplicate registration.

- Replace the separate startup/UI readiness patches with one process lifecycle
  and one queued per-main-window UI lifecycle. Startup is idempotent and
  transactional, shutdown invalidates late asynchronous work and runs every
  registered cleanup in reverse order, and optional UI failures no longer
  prevent the core plugin from becoming available. Citation Status and native
  collection-tree reminders now wait on Zotero's own item/collection tree load
  promises before attaching, while DOM observation is limited to virtualized
  collection rows after the native tree is ready.

- Make Citation Center, hosted-session restoration, and UI refresh ownership
  explicit. Citation Center has one session/open-state source, subscribes
  before taking its authoritative state snapshot, and closes during plugin
  shutdown. Settings observes the process-owned hosted session instead of
  restoring it again. A session restoration that finishes after shutdown can
  no longer restart Realtime, and monitoring/sync commits now publish one UI
  invalidation instead of combining that event with a second direct repaint.
  Collection-inherited papers no longer offer a redundant direct Monitor
  action; an existing direct rule can still be removed independently.

- Restore collection-tree monitoring reminders reliably after startup. Each
  Zotero main window now keeps one event-driven registration pending until the
  native React collection tree and its DOM root both exist, then attaches the
  existing lightweight row observer exactly once. Pending and active window
  registrations are cancelled cleanly on window unload and plugin shutdown;
  no fixed delay or polling loop is used.

- Make Citation Tracker startup independent of Zotero's item-tree timing.
  Load complete data for monitored items before DOI-dependent startup services,
  register menus before optional UI integrations, and wait for the native main
  item tree to finish loading before registering Citation Status. Column
  registration is now idempotent across windows, retryable after a failed
  native reset, and cancelled safely during shutdown. Remove the deprecated
  `defaultIn` column option, isolate collection-reminder and notification
  initialization failures, and attach explicit rejection logging to startup
  background work.

- Read the one deployed historical schema-v2 snapshot shape that predates
  `coverageRecords` without weakening the current canonical validator. Verify
  the historical payload text, JSON value, SHA-256 hash, envelope, and row
  metadata exactly; normalize it only at input boundaries; and force a
  canonical rewrite only for the current device's own historical row. Also
  verify returned snapshot revision and app version, preserve structured error
  causes, distinguish invalid hosted data, rejected requests, and unverified
  writes, and avoid a second blocking device-list request after sync failure.
  Existing hosted rows are retained and no Supabase migration is required.

- Make hosted-response verification diagnosable and resilient without weakening
  validation. Every guarded transaction boundary now adds a safe operation
  label to structured errors. If the snapshot-write RPC returns an invalid or
  otherwise unverifiable success response, reread the authenticated device row
  and accept the write only when its device, lineage, generation, timestamp,
  canonical payload, and SHA-256 hash exactly match the attempted snapshot.
  Keep the coverage bootstrap pending until that confirmation succeeds,
  distinguish hosted-response failures from local-application verification in
  settings. Also render
  a safe empty Citation Status cell when Zotero supplies no cell value.

- Initialize canonical citation-coverage state from valid preexisting local
  conclusions during the next successful hosted transaction. The migration
  waits until every hosted snapshot has been merged, fills only paths still
  missing from canonical v2, never replaces a hosted conclusion, batches all
  inserted records under one logical mutation sequence, and records completion
  per installation only after the guarded transaction succeeds. This lets a
  second device receive an existing OpenAlex DOI-not-found result directly
  instead of showing an unverified ellipsis and requiring another API lookup.

- Protect hosted synchronization from local edits made while a network pass is
  in flight. Each attempt now verifies one token covering canonical state,
  lineage, logical clock, monitoring, citations, and coverage immediately
  before applying its merge; a changed token discards the stale plan and
  retries from fresh local and hosted state, with a three-attempt bound. Keep
  Citation Center refreshes tied only to synchronized user-visible state and
  cover hosted-state sidebar/detail invalidation explicitly.

- Unify Citation Center location display and Zotero navigation. The sidebar
  keeps one deepest representative path while its native context menu preserves
  every direct collection membership. In-library citing works now open the
  library root directly when unfiled and open a single collection directly
  when only one target exists; only multiple collection/location targets open
  the native flat chooser also used by the sidebar. Duplicate DOI items are
  grouped by navigation destination. Both
  entry points now share one Zotero-native selector that switches to the
  library tab, waits for the selected collection, and focuses the main window
  only after a successful item selection.

- Keep item-scoped OpenAlex failures from suspending the daily automatic pass
  for every monitored paper; only authentication, transport, quota, and server
  failures now block the remaining source-wide pass. Abort an active automatic
  request when checking is stopped or the plugin shuts down, and prevent the
  cancelled run from publishing a late notification or schedule. When a
  cached OpenAlex work ID returns 404, resolve its DOI once and retry with a
  replacement ID before reporting failure or marking the DOI unavailable.
  Avoid rewriting the local diagnostics preference after successful checks
  that have no persisted failure to clear.

- Make citation availability a single DOI-identity decision shared by the
  status column, context menu, automatic checker, and Citation Center. Reuse a
  current DOI-to-OpenAlex work mapping without another identity request, avoid
  rewriting unchanged coverage state, and let only an identity lookup miss
  mark a paper unavailable. A later citing-list 404 remains a request failure
  instead of silently changing source coverage. Routine single/all checks honor
  the negative-lookup cooldown; only Recheck Citation Availability bypasses it.
  Keep unverified DOI targets eligible for background checking but outside
  Citation Center until identity resolution succeeds, preventing a paper from
  appearing briefly and disappearing after Refresh All. A first manual check
  resolves identity in Zotero's main window before offering Check Now.
  Serialize complete check transactions per Zotero paper so automatic and
  Citation Center refreshes cannot race or commit out of order. Keep active
  checks in memory only, clear completed diagnostics, and retain only genuine
  failures across restarts.

- Limit every Citation Center entry path and Refresh All to papers currently
  checkable through OpenAlex. An unavailable paper now stays in Zotero's main
  view, where **Recheck Citation Availability** performs only a DOI-to-OpenAlex
  identity lookup. A successful lookup offers **Check Now** and **Not Now**;
  only Check Now opens the center and requests citations. A confirmed miss or
  transient request failure stays outside the center with its distinct status.
  Render unavailable sidebar status with the same fixed-viewBox SVG used by
  Zotero's item column, avoiding CSS circle distortion. Keep In Library, Not in
  Library, and the available Zotero library location in one non-wrapping status
  row; long locations use the remaining width and ellipsize consistently after
  initial rendering or a live library-state update.

- Route normal citation checks into the reusable Citation Center and start its
  selected-paper refresh there. Keep unavailable-coverage verification in a
  main-window-owned native prompt. Remove the legacy standalone progress dialog
  and blocking JavaScript alert that could send all Zotero windows behind
  another application on Windows.

- Rename the paper context-menu retry action to **Recheck Citations for This
  Paper** so it reads as a normal repeat operation rather than an error-only
  recovery command.

- Standardize the unavailable-coverage mark as an upper-left-to-lower-right
  circle-slash whose stroke meets the surrounding ring. Apply the same geometry
  in Zotero's Citation Status column and the Citation Center sidebar. Hide the
  complete unavailable icon by default and reveal it at the same visual weight
  as the normal check mark only while its status cell is hovered, without
  separating the ring from its slash or introducing a warning color.

- Format Citation Status tooltips as compact sentence-level lines instead of a
  single wide paragraph. Status, cause, timestamp, and next action now remain
  visually separated in Zotero's native tooltip, while the continuous
  accessible label is unchanged. Shorten unavailable-coverage wording in both
  English and Simplified Chinese.

- Replace the ambiguous Citation Status clock and red warning triangle with one
  circular visual language: a green numbered ring for unread citations, a
  neutral check for current results, a blue refresh mark while checking, an
  ellipsis before the first check, a muted diagonal slash when OpenAlex coverage is
  unavailable, and a restrained orange exclamation only for actual failures.
  Patents are classified as unsupported by the current source; missing or
  invalid DOIs and DOI records not found by OpenAlex remain distinct coverage
  states instead of permanent check failures. OpenAlex DOI misses are retried
  automatically after a bounded interval and can be retried immediately by an
  explicit user refresh.

- Add DOI-bound citation-coverage records to canonical Supabase schema v2.
  Coverage assessments now converge across devices with the existing Lamport
  merge rules, while request diagnostics, retry attempts, and service-health
  failures remain machine-local. Citation Center, item context menus, automatic
  checking, and the native status column consume the same coverage semantics.
  Cache validated citation, coverage, and diagnostic preference payloads by
  their exact stored content so rendering many Zotero rows performs indexed
  lookups instead of reparsing and rescanning the complete state per cell.

- Restore `Monitor This Collection` as a recursive, durable monitoring rule
  without restoring the retired collection-results UI. Citation Center,
  automatic checks, Citation Status, and collection-tree reminders now consume
  the deduplicated union of directly monitored papers and papers covered by
  monitored collections. Newly added collection members and later DOI
  additions or corrections receive targeted automatic checks. Zotero notifier
  handling now ignores unrelated item, collection, and collection-member
  changes, rebuilds pending rules when group libraries load, and records a
  canonical tombstone when an explicitly monitored collection is permanently
  deleted. Trashed collections remain pending so restoring them restores their
  rule. Explicitly monitored
  collections use a ringed tree marker while marker color continues to convey
  unread state. Canonical v2 synchronizes only collection rules and resolves
  their Zotero membership independently on each device.

- Add Citation Center view-contract tests for stable controller DOM targets,
  peer sidebar commands, detail-toolbar actions, and cancellation wiring. Make
  Fluent labels injectable for isolated view construction while retaining the
  same runtime defaults, and add a Zotero 10 manual matrix covering entry
  points, refresh/cancel, cache restoration, native indicators, themes,
  scaling, localization, and accessibility.

- Remove the unreferenced pre-Citation-Center cached-item action module and the
  collection-check-only scope helper/test. Prune 19 matching obsolete English
  and Chinese messages while retaining `monitoredCollections` exclusively for
  canonical-v2 compatibility, tombstones, and imported historical snapshots.

- Split Citation Center's reusable model, declarative view construction, and
  Zotero/request controller into separate modules without changing its DOM
  contract or user behavior. This removes static shell and card markup from
  the already state-heavy dialog controller and gives subsequent maintenance a
  narrower regression surface.

- Keep an open Citation Center synchronized with monitoring, citation,
  exact-result-cache, hosted-state, and Zotero library changes. Build one
  item-indexed citation-state snapshot per refresh instead of repeatedly
  parsing and scanning the complete local state for every sidebar row and
  detail lookup.

- Remove the Citation Tracker section and side-navigation icon from Zotero's
  native right-hand item pane. Citation review remains available through the
  Citation Status column, item context menu, notifications, and Citation Center.

- Rework the Citation Center sidebar into a persistent navigator of every
  currently monitored paper, ordered with unread papers first. Paper-specific
  entry points select and reveal their exact Zotero paper without hiding the
  rest of the monitored set. The sidebar has its own bounded scroll region,
  compact All and Unread views, two-line paper titles, and conditional unread-
  count badges instead of persistent citation summaries. Each row now shows the
  monitored Zotero item's library and collection path. The right detail pane
  removes the redundant new/total citation summary, starts at the top, resets
  its scroll position when selection changes,
  hides its visual scrollbar while retaining wheel and touchpad scrolling. The
  result toolbar keeps Mark All as Read visible between the filters and Refresh
  Citations, disabling it when nothing is unread; the native title bar now
  closes the full-window center without a redundant footer or bottom gap. A
  mouse- and keyboard-resizable divider starts from a bounded responsive width,
  remembers an explicit user width locally, and resets to the adaptive default
  on double-click while enforcing readable minimum widths for both panes. The
  center also restores its last normal window size or maximized state without
  persisting monitor coordinates. The sidebar refresh-all
  action now shares its top filter toolbar instead of reserving a full-width
  footer. Compact paper-level progress appears as a non-layout-shifting overlay
  at the bottom of the sidebar, with cancellation available only while a batch
  is active. The selected-paper refresh retains its toolbar action and
  reports paging progress in a normally hidden detail footer without clearing
  the current results. Both paths rebuild the sidebar state after committing so
  unread filters, badges, selected details, and Zotero-wide citation indicators
  repaint together.

- Keep opening and navigating Citation Center strictly observational: neither
  action starts an OpenAlex check. Move the selected-paper refresh action beside
  the result filters, distinguish loading saved details from checking OpenAlex,
  suppress redundant full-list result counts, place library locations before
  their status badges, remove the duplicate footer refresh control, show read
  actions only when applicable, expose the resizable divider with theme-aware
  interaction feedback, and tighten citation-result cards for faster scanning.

- Repair legacy pre-pagination citation baselines that stored only OpenAlex's
  first 100 results. On the next complete check, historical works from omitted
  pages are restored to the baseline while genuinely later publications remain
  unread.

- Replace the separate global-monitor and single-paper review workflows with
  one lightweight Citation Center. The left pane lists monitored papers and
  the right pane reuses the selected paper's complete exact-cache result view.
  The item context menu can open the center directly, while Check Citations for
  This Paper opens the same center with that paper selected even when its
  unread count is zero.
- Keep Citation Center selection semantically read-only. When canonical v2
  state identifies citations but this device lacks the matching machine-local
  result cache, reuse stale local metadata and automatically fetch only the
  missing metadata for the exact canonical OpenAlex IDs. This restoration does
  not discover citations or change baseline, unread, totals, or last-checked
  state; Check Now remains the explicit full refresh. Selection changes and
  window closure cancel stale restoration or refresh work, while progress,
  cancellation, failure, and retry remain inside the right pane.

- Add a fail-closed citation reminder to Zotero's native collection tree as a
  supported Citation Tracker interface. Monitored collections use a quiet
  theme-adaptive dot and collections with unread citations use a green dot.
  State is aggregated from monitored papers to their collections, ancestors,
  and library roots without modifying Zotero items or collections; unsupported
  tree markup simply disables the decoration.

- Reduce the Citation Status library column to a glanceable notification
  indicator: a blue count badge represents unread citations, while a quiet
  theme-adaptive circle check represents an up-to-date paper without repeating
  total/read statistics. Compact checking, failure, and not-yet-checked symbols
  remain distinct and expose their explanation through a tooltip.

- Integrate direct-paper monitoring into Zotero's library interface: add a
  sortable Citation Status item-tree column and multi-selection monitoring.
  Remove collection monitoring and the old collection-oriented monitor-center
  workflow while retaining canonical Supabase v2 compatibility with existing
  synchronized state.

- Add a versioned, validated, atomic machine-local cache for the complete
  OpenAlex result set from each successful citation check. Cache files are
  written only after canonical citation state commits, remain outside Zotero
  metadata and Supabase v2 snapshots, and cannot block monitoring when local
  cache I/O fails. The Citation Center reuses a cache only when its
  check timestamp still matches canonical state and safely refreshes from
  OpenAlex after cross-device updates or cache loss.
- Refine the complete single-paper results used in the Citation Center around
  its main review task:
  label unread filtering accurately, show live counts on every filter, simplify
  result totals and check timestamps, remove the redundant Known badge, and
  prioritize Zotero library actions over external links. Each card now offers
  an individual Mark as Read action after OpenAlex, while the selected-paper
  toolbar retains the dialog-wide Mark All as Read action. Card hierarchy, keyboard state,
  wrapping, and long collection paths remain clear in narrow and high-DPI
  windows.
- Keep the shared hosted device registry fresh without expanding the Realtime
  publication: device names reload when the settings window regains focus and
  at most once per minute while it remains open. Rename, retire, sign-in, and
  manual refresh still update immediately, and closing settings removes the
  timer and focus listener.
- Move the OpenAlex API key from a plaintext preference into Zotero's protected
  Login Manager, migrate existing local keys without losing them when protected
  storage is temporarily unavailable, and authenticate requests with the
  documented Bearer header so credentials no longer appear in request URLs.
  Add a process-wide OpenAlex health service: every real request refreshes the
  persisted key-fingerprint-bound status, a low-frequency background probe
  covers idle installations, rate-limit resets and bounded transient backoff
  schedule automatic recovery, and deduplicated notifications surface only
  actionable or repeated failures. Settings now read the already-maintained
  status without testing merely because the pane opened; Check Connection is a
  manual retry, and the redundant API-key explanation is removed.
- Share identical signal-less OpenAlex reads only while the request is in
  flight, and serialize concurrent imports of the same DOI into the same
  library. Caller-owned cancellation remains independent, destination filing
  remains per action, and failed context-menu, result-dialog, or settings
  actions are logged and shown instead of becoming unhandled promise
  rejections.
- Give citation-result filters a clear system-highlight selected state while
  retaining their `aria-pressed` semantics, and remove low-value text search
  from the focused single-paper citation-result dialog.
- Refine the settings hierarchy and copy after a Zotero-native UI review:
  rename Check Mode Setting to Citation Checks, simplify the healthy hosted-
  configuration status, clarify that Sync Data statistics are read-only while
  confirmed cleanup can change hosted data, and document Sync Data as a peer
  feature group in the preferences UI guide.
- Remove the redundant hosted-credential explanation below Check
  Configuration; the protected-session password placeholder already
  communicates that the password is not stored.
- Serialize conservative Supabase storage maintenance with guarded citation-
  chunk and snapshot writes by locking the authenticated account row before
  cleanup examines references. Existing v2 projects receive migration
  `202608310007_serialize_storage_maintenance.sql`; migrations `001` through
  `006` remain unchanged.
- Verify every local preference restoration during synchronized-state and v2
  apply rollback. A silently ignored rollback write now becomes an explicit
  verification failure instead of leaving partial state detectable only in
  logs.
- Define one documentation owner for changing engineering status.
  `CODEX_HANDOFF.md` now owns current test, migration, validation, and next-work
  facts; README remains user-facing, ROADMAP contains product direction and
  release gates, and NEXT_DEVELOPMENT_PLAN is a completed-round archive without
  obsolete intermediate test totals.
- Split the monolithic Supabase client into a compatibility facade plus
  centralized transport/error handling, strict v2 row validation, account and
  contract operations, device lifecycle operations, optional storage RPCs,
  and canonical snapshot/chunk operations. Existing imports and public method
  signatures remain unchanged.
- Split the oversized settings controller into a compact preference entry
  point, an isolated Developer Tools controller, and a hosted account/device/
  Sync Data controller. The refactor preserves existing Zotero-native markup,
  event ordering, and the guarded Supabase v2 transaction path.
- Add a non-mutating existing-v2 upgrade-readiness SQL report. It safely checks
  canonical tables, schema-2 enforcement, RLS, guarded writes, authenticated
  and anonymous RPC grants, numbered migration outcomes, Realtime publication,
  optional-capability decoupling, and the manual PostgREST cache boundary
  without aborting when a function is missing. The setup guide now gives one
  ordered 001-007 upgrade procedure and preserves migration history.
- Add migration `202608310006_harden_contract_check_privileges.sql` after the
  first real-project readiness report found that an out-of-order `005` could
  create the contract-check function with PostgreSQL's default PUBLIC grant.
  The repair revokes PUBLIC/anon execution and grants only authenticated
  execution without calling the function or changing synchronized data.
- Make Sync Data cleanup actionable instead of device-list-driven. The hosted
  v2 summary now separates active and retired snapshots, reports only retired
  snapshots that the current device can causally prove safe to remove, and
  estimates their reclaimable snapshot bytes. The cleanup button stays hidden
  when retired audit rows remain but no snapshot is eligible. Existing v2
  projects receive migration
  `202608310005_add_actionable_storage_summary.sql`.
- Recognize PostgREST migration errors returned through Zotero's nested HTTP
  exception shape, cache the local overview by canonical-state SHA-256, defer
  settings calculation until after the current UI event, and enforce separate
  detailed-measurement budgets for 25,000 and 125,000 known works.
- Simplify the engineering-oriented Sync Storage dashboard into compact Sync
  Data. Ordinary settings now show known citing works, actionable snapshot
  pressure, one approximate synchronized-payload total, and conditional
  retired-device cleanup; canonical document/chunk breakdowns and raw Zotero
  object paths are no longer exposed as user-facing controls.
- Remove detailed storage measurement from the default automatic/Realtime sync
  path. Explicit UI actions request a lightweight overview, full developer
  measurements serialize each chunk once, and a regression proves background
  transactions omit optional diagnostics. The 125,000-work growth fixture is
  materially faster without changing any exact v2 byte expectations.
- Separate required hosted-sync readiness from optional cloud-data summary and
  maintenance capabilities. Older projects can continue guarded synchronization
  while showing precise, non-blocking detail errors. Existing v2 projects
  receive migration `202608310004_make_storage_capabilities_optional.sql`.
- Complete the Round 6E synchronization lifecycle matrix. A restart/no-op
  regression proves unchanged canonical snapshots and already-hosted immutable
  chunks are not uploaded again. A rollback-only disposable Supabase script
  covers storage-summary RLS isolation and maintenance of referenced,
  unreferenced, and other-account chunks; the documented matrix keeps local,
  disposable-SQL, and real-device evidence distinct.
- Add read-only strict-v2 storage diagnostics and growth fixtures without
  introducing a new sync format or retention behavior. Detailed measurements
  remain available to explicit developer and regression paths.
- Add an authenticated read-only hosted storage summary RPC using
  `SECURITY INVOKER`, the existing per-user RLS policies, and explicit
  anonymous-role revocation. Settings report retained snapshot and citation
  chunk counts plus their UTF-8 payload byte estimates. Existing v2 projects
  receive numbered migration `202608310003_add_storage_summary.sql`; the
  summary is an optional capability rather than a core-sync requirement.
- Move **Clean Retired Device Data** from Device List into the peer Sync
  Storage section. A tested orchestration boundary always completes the normal
  guarded v2 sync transaction before maintenance, never calls maintenance after
  a sync failure, refreshes local/hosted metrics and the device registry, and
  reports removed snapshots, retained snapshots, and deleted chunks exactly.
- Establish a non-destructive long-term growth policy from strict-v2 measured
  fixtures ranging from 1,250 to 125,000 known citing works. Exact regression
  measurements show citation chunks, not the snapshot envelope, dominate
  growth. Citation baselines remain product state: no age/count retention
  threshold or automatic pruning is introduced, and any future compaction must
  preserve exact materialization and deterministic cross-device merge.
- Replace per-window DOI scans with one process-owned, lazy local-library index
  covering regular top-level items in loaded user and group libraries. Zotero
  item, collection-membership, collection, and group notifications invalidate
  derived data; concurrent builds are deduplicated and shutdown releases the
  observer explicitly.
- Show target-library, other-library, collection-path, library-root, and
  duplicate-match details without exposing local object IDs. Exact normalized
  DOI remains the only authoritative local match.
- Share one result-list model across paper results, collection results, and the
  unread inbox. Add All, New, In Library, and Not in Library filters, local
  search, accessible native controls, and 50-item incremental rendering with
  high-citation fixture coverage.
- Re-resolve actual Zotero library membership after citation import, replace
  stale import actions with the correct post-import actions, and keep metadata
  imports when collection filing fails. Collection filing has a separate,
  explicit retry that does not repeat metadata import.
- Cover local-index lifecycle, action selection, import/PDF outcomes,
  high-volume filters, incremental rendering, and safe Show in Library focus
  behavior in the isolated Zotero suite.
- Show each paper's baseline-establishment and most recent successful-check
  time in citation results. Collection checks now report their current run
  times and outcome and retain a bounded 256-target machine-local history whose
  successful timestamps advance only after a fully successful run. Add a
  separate bounded machine-local record for running, failed, and cancelled
  paper checks. Execution diagnostics remain deliberately outside strict v2
  hosted snapshots, while canonical paper success timestamps continue to sync.
- Remove the redundant Add to Collection action from citation results for
  works already in the target library. Show in Library now keeps the results
  window open after selecting the item. It selects through the active Zotero
  pane and requests application activation and main-window focus without
  minimizing or maximizing either window. Citing-work results use a normal
  resizable window.
- Make destination-aware citation import compatible with Zotero 10's plural
  collection-selection API, preserve cross-compartment error messages, verify
  DOI imports that save without returning an item, and fall back to confirmed
  OpenAlex summary metadata when a newly registered DOI is not yet translated.
- Enable Zotero-native attachment retrieval for explicit DOI imports and run
  direct OpenAlex PDF-location retrieval followed by Zotero's available-file
  resolver when a newly imported item still lacks an accessible PDF. Publisher
  landing pages are also inspected for standard PDF metadata and explicit PDF
  article links before the final resolver pass. Landing-page discovery and PDF
  download share one Zotero cookie sandbox so publisher session cookies are not
  lost between requests. Invalid publisher redirects are not retained as child
  attachments. Retrieval failure no longer prevents successful metadata import;
  availability still depends on publisher access, institutional authentication,
  proxy or VPN behavior, and the user's network.
- Display PDF discovery and its final attached, unavailable, or failed outcome
  on the citation action button without synchronizing device-local attachment
  state.
- Add an authenticated, read-only Supabase v2 configuration check covering the
  canonical tables and schema constraint, RLS, guarded writes, Realtime
  publication, device lifecycle, and storage maintenance. It runs after
  sign-in, remains available on demand, and reports incomplete installations
  without changing synchronized data. Existing v2 projects receive a numbered,
  non-destructive contract-check migration.
- Consolidate device-specific synchronization information in the Devices list.
  The current installation is sorted first and shows its device ID, connection
  or recovery state, and last successful synchronization; other installations
  show their last-seen time without implying live presence. Every row now keeps
  Rename and Retire actions directly below its own details, while Retire remains
  disabled where it is unsafe. Device-list management actions follow the
  heading without persistent explanatory or device-count text. The two list
  actions share one full-label width, and each device's Rename and Retire
  buttons use a second consistent width without ellipsis punctuation.
- Keep hosted-sync field labels left-aligned while sharing one right input edge,
  reserve explicit native spacing around Zotero's password reveal control, and
  clarify the email label using Zotero-style sentence case.
- Add hosted device management to the native settings pane. Signed-in users can
  refresh the device registry, rename installations, and explicitly retire a
  different device through the guarded v2 lifecycle RPC. The current device
  cannot retire itself, retired devices cannot write again, and their existing
  snapshots remain available as merge history.
- Preserve user-assigned device names during later synchronization passes instead
  of overwriting them with the platform-derived default name.
- Keep Rename and Retire actions aligned on every device row; Retire remains
  visible but disabled for the current installation and already retired devices.
- Clarify the empty password field after sign-in with a localized protected-
  session placeholder; the actual account password remains deliberately unstored.
- Add conservative hosted-storage maintenance. After synchronizing the current
  device, users can remove retired snapshots only when a newer active snapshot
  proves they were available for merge, then delete only citation chunks no
  retained snapshot references. Retired device audit rows remain intact.
- Clarify that citation and monitoring preference payload version 1 is a local
  storage format independent from hosted sync schema v2, and report the
  classified failure reason after a manual hosted synchronization fails.
- Recover transparently when Supabase rejects an otherwise unexpired access
  token: force one refresh-token exchange and retry the guarded v2 transaction
  once, while refusing to loop after a second authentication rejection.
- Add bounded 5-second-to-5-minute Realtime reconnection after closed, timed-out,
  or rejected channels. Successful subscriptions reset the backoff; credential
  and configuration failures remain action-required instead of reconnecting in
  a loop.
- Make automatic-sync scheduling lifecycle-safe across settings changes and
  plugin restarts. A finishing old run can no longer overwrite a newer timer,
  and overlap with a manual transaction is deferred without recording a false
  persistent failure.
- Treat exhausted revision-CAS conflicts as retryable recovery and malformed
  hosted responses or invariant violations as action-required verification
  failures.
- Remove the remaining template translation manuals and toolkit example code,
  version obsolete preference cleanup, restore unused TypeScript checks, and
  pin the shared CI setup workflow to an audited commit.
- Separate v2 snapshot-size, conversion-diagnostic, import-error, and apply
  result rendering from the settings controller without changing the native
  settings hierarchy or behavior.
- Complete the direct canonical-v2 synchronization cutover. The clean Supabase
  baseline provides account lineage, device lifecycle, immutable exact citation
  chunks, canonical SHA-256 payload verification, schema-2 per-device
  snapshots, per-user RLS, guarded RPC-only writes, revision CAS, and Realtime
  publication. Two distinct Windows installations produced schema-2 rows and
  passed bidirectional synchronization on the rebuilt disposable project.
- Use one strict v2 path for monitoring/citation mutations, Developer Tools,
  manual/interval/Realtime synchronization, hosted merge/application, Lamport
  conflict ordering, local rollback, immutable chunk upload, and snapshot
  writes. Account lineage is authoritative, first-device races retry, and
  unchanged snapshots are not rewritten.
- Remove the schema-v1 writer, dual-version dispatcher, v1-to-v2 converter,
  capability bridge, additive bridge migrations, and bridge-only tests. The
  runtime now fails closed on schema-1 or unknown canonical/hosted payloads and
  does not provide a rolling hosted-data migration.
- Report v2 bundle bytes, hosted-limit percentage, pressure level,
  target/paper/work counts, and the largest citation contributors. Warning and
  critical thresholds remain 70% and 90% of the 25 MiB hard limit.

- Make Zotero multi-window lifecycle handling process-safe. The plugin now
  creates one read-only toolkit instance for its whole lifetime; opening a main
  window cannot replace it, and closing one main window cannot unregister
  menus, columns, observers, dialogs, or other resources still used elsewhere.
- Make shutdown cleanup idempotent and release process-owned resources only
  from the actual plugin shutdown hook.
- Replace unconditional full visible-item monitoring refreshes with precise
  target scopes. Direct paper changes refresh that paper; collection changes
  refresh regular items in the affected recursive collection scope; hosted
  apply refreshes the symmetric difference between old and new monitor lists.
- Handle Zotero collection-item notifier IDs directly so moving a paper into or
  out of a collection refreshes only that paper. Collection moves/deletions,
  malformed preferences, and unresolvable notifier payloads retain the safe
  full-visible-view fallback.
- Version the one-time migration of the invalid legacy Zotero SyncedSettings
  key. Startup now scans and clears that key only until migration version 1 is
  verified; hosted sync application only reloads the local monitoring cache and
  can no longer rescan every library or rewrite monitoring preferences.
- Make the legacy migration retry-safe: read every eligible library before
  changing state, persist merged monitoring records before clearing old keys,
  and leave the migration incomplete when any read or clear fails.
- Commit monitoring preferences, citation preferences, and their canonical
  synchronization document through one verified local transaction. Failed
  writes now roll back every touched preference, canonical preparation errors
  are no longer swallowed, and hosted synchronization is invalidated only
  after the whole local commit succeeds.
- Batch citation read-state changes now produce one canonical update and one
  hosted-sync invalidation instead of one update per monitored paper.
- Support Zotero 10 multi-collection context actions. Selected collections can
  now be checked, monitored, or stopped as one batch; recursive collection and
  item scopes are deduplicated across overlapping parent/child selections and
  across libraries.
- Make each multi-collection monitor/stop command one local state transaction:
  it now persists once, refreshes monitoring indicators once, assigns one
  canonical mutation stamp to the batch, and emits one hosted-sync
  invalidation instead of repeating those effects for every collection.
- Upgrade `zotero-plugin-toolkit` from `5.1.0-beta.13` to `5.2.0` and
  `zotero-types` from `4.1.0-beta.4` to `4.1.3`. Migrate the toolkit aggregate
  import to its new `/ztoolkit` export and handle the newly typed nullable
  active Zotero pane.
- Complete a Zotero 10 compatibility audit against the official developer
  migration notes. Collection checks now use the plural selection API on
  Zotero 10, retain a guarded fallback for older Zotero releases, and stay
  bound to the collection that opened the context menu.
- Set the manifest compatibility ceiling to Zotero's documented `10.0.*`
  range. Add regression coverage proving that the removed singular collection
  getter is never touched when the plural API is available.
- Recorded a successful Windows-to-Windows bidirectional Realtime and restart
  smoke test with distinct machine identities after the UUID boundary audit.
- Use one RFC UUID implementation across device identity, document lineage,
  portable mutation stamps, snapshot envelopes, Supabase requests/responses,
  Realtime events, settings display, and Developer Tools import/export. Valid
  stored IDs are canonicalized to lowercase; unsafe UUID-shaped values are
  rejected before merge or network access. Import preview still uses a valid
  temporary ID without changing machine-local preferences.
- Remove the remaining shared-folder directory and device-filename helpers from
  the hosted snapshot envelope module.
- Remove the machine-local device ID from synchronization apply plans and their
  rollback snapshots. Remote merges and Developer Tools imports can no longer
  rewrite installation identity, even temporarily.
- Treat the stored canonical document as the authoritative synchronization
  lineage after initialization. A missing, damaged, or divergent
  `syncDocumentId` preference is repaired from canonical state instead of
  generating a new lineage that immediately conflicts with that state.
- Notify the active automatic synchronization path after a Developer Tools
  snapshot preview is successfully applied. Realtime mode can now upload that
  explicit local state change immediately, while failed previews emit no
  invalidation and hosted download application still cannot create a loop.
- Restart automatic scheduling and re-establish the selected Realtime mode after
  a successful manual Sync Now recovery. Clearing an action-required failure no
  longer leaves automatic synchronization silently stopped until restart or a
  mode change.
- Remove unused template preferences and the orphaned shared-folder device
  health localization left behind after the old settings UI was retired.
  Existing installations clear the two template preference keys at startup.
- Centralize device-ID validation and creation for hosted transactions,
  automatic recovery, canonical mutations, and Realtime subscriptions. Invalid
  UUID-like preference values are now replaced before they can split local
  identity handling or be rejected by the hosted RPC.
- Remove the unreachable shared-folder synchronization implementation, its
  tests, and obsolete folder-specific recovery messages. Automatic recovery now
  classifies only failures that the active authenticated Supabase transport can
  produce, including an explicit action-required configuration failure.
- Make Stop Monitoring actions in the Citation Monitor Center write canonical
  removal tombstones and notify real-time synchronization, including when the
  original Zotero item or collection is no longer locally available.
- Keep the per-installation device ID separate from a merged document's
  `updatedBy` header. Version 0.16.43 rotates the machine-local ID once on
  upgrade to recover installations whose IDs were collapsed by earlier
  preview builds; stale hosted rows remain read-only merge inputs.
- Pass the Zotero main window's DOM WebSocket constructor explicitly to the
  bundled Supabase Realtime client instead of relying on sandbox-global
  discovery. Avoid the failing `hiddenDOMWindow` getter on current Zotero
  builds. Realtime failures now distinguish unavailable transport, timeout,
  rejected subscription, and general connection failure in the settings pane.
- Refresh visible item-row caches after synchronized monitoring state is
  applied, so direct green dots and inherited amber rings update immediately on
  the receiving device without requiring a local monitoring action.
- Made real-time synchronization an explicit first choice under Automatic Sync.
  Fixed intervals now remain pure interval modes, while real-time mode shows its
  connection state and retains a 15-minute polling fallback.
- Removed the redundant Realtime `user_id` subscription filter and rely on the
  existing authenticated per-user RLS select policy, avoiding filtered-channel
  setup failures while preserving account isolation.
- Added authenticated Supabase Realtime snapshot invalidation. Automatic mode
  now requests an immediate guarded upload after local Citation Tracker changes
  and an immediate guarded catch-up after another device writes; periodic
  polling remains the disconnect fallback.
- Simplified automatic hosted-sync intervals to 1, 5, 10, and 15 minutes for
  faster cross-device propagation; the default remains 15 minutes.
- Recorded a successful Windows-to-Windows 1-minute automatic synchronization
  check for bidirectional paper-monitor addition and removal.
- Recorded a successful concurrent different-target check in which both Windows
  devices retained both monitored papers after automatic convergence.
- Report manual hosted-sync results as added, removed, unchanged, updated,
  uploaded/no-op, merged snapshot, and retained-unavailable counts instead of
  the ambiguous number of processed targets.
- Make the retained legacy transport tests use cross-platform temporary paths;
  the inactive folder transport remains unavailable at runtime.
- Show the existing Citation Tracker icon on item and collection context-menu
  submenus.
- Use Zotero 10's `collectionTreeRows` menu context; the removed singular
  `collectionTreeRow` property throws when read and prevented collection monitor
  commands from reaching local persistence.
- Bind collection monitoring commands to Zotero's right-clicked collection row
  instead of re-reading a potentially different active selection.
- Added Zotero 10 compatibility and made portable item/collection sync paths
  independent of cross-compartment object instance checks.
- Replaced the active folder-sync transport with authenticated Supabase
  per-device snapshots for both manual and automatic synchronization.
- Added hosted sign-in, protected refresh-token storage, startup restoration,
  upload/download, deterministic account-lineage adoption, payload integrity
  verification, and bounded revision-conflict retry.
- Hardened the snapshot RPC against missing JSON envelope fields by using
  null-safe comparisons.
- Removed folder selection and folder-health controls from the settings pane.
- Realtime push and the real macOS/Windows two-device matrix remain release
  gates; automatic mode currently catches up at startup and on its interval.

> Versions 0.16.28 through 0.16.54 have no sections here. What those versions
> did is recorded in `doc/archive/HANDOFF_ARCHIVE.md`, under the version-by-version
> synchronization notes, which is the only surviving record of them.

## 0.16.27 — 2026-08-24

- Prepared the initial hosted Supabase synchronization database contract with
  per-user row-level security, authenticated RPC-only writes, guarded device
  registration, optimistic revision/generation checks, and Realtime publication.
- Added a versioned SQL migration and a private-project setup guide.
- This release prepared the contract only; the subsequent unreleased work above
  connects it and makes it the active transport.

## 0.16.26 — 2026-08-16

- Activated the final v2 per-device snapshot transport for both manual and
  automatic folder synchronization.
- Added strict device envelopes, bounded directory discovery, lineage and clock
  validation, deterministic merge, own-device-only atomic verified writes,
  generation advancement, and durable-state no-op detection.
- Replaced independent manual/automatic boolean preferences with one `syncMode`
  value, and replaced citation-check booleans with one `checkMode` value.
- Added startup cleanup for superseded mode toggles and obsolete sync-recovery
  payloads so only the final mode model remains active.
- Added settings interfaces for current device identity, current sync location,
  last success, multi-device readiness, refresh, and blocking candidate details.
- Added persistent machine-local recovery for automatic folder synchronization
  and automatic citation checks, with restart-safe bounded backoff and localized
  retry/action-required status.
- Removed all runtime compatibility with the obsolete
  `citation-tracker.sync.json`. A clean v2 device directory now starts only from
  current local state; the old shared-file writer, reader, backup writer, and
  conflict/archive entry points are absent.
- Renamed Developer Tools diagnostic output to
  `citation-tracker.snapshot.json` and clarified snapshot export/import labels.
- Added regression coverage for v2 snapshot validation, discovery, clean
  first-device bootstrap, own-file writing, transaction ordering/exclusion,
  unsafe inputs, recovery, and settings-facing health classification.
- Added network-free regression coverage for OpenAlex cursor pagination and
  cancellation, completion-notification selection, and DOI-based Zotero import.
- Added an executable macOS/Windows two-device validation checklist. The v2
  transport remains a preview until that real-device release gate passes.

## 0.16.25 — 2026-08-16

### Changed

- Moved synchronization status below the active manual or automatic controls

## 0.16.24 — 2026-08-16

### Changed

- Renamed the Citation Checks settings section to Check Mode Setting

## 0.16.23 — 2026-08-16

### Changed

- Removed the redundant explanatory sentence from automatic sync mode

## 0.16.22 — 2026-08-16

### Changed

- Removed the redundant Sync Location subheading and renamed the path-row label
  to Current Sync Location

## 0.16.21 — 2026-08-16

### Changed

- Left-aligned the dynamically displayed citation-check and synchronization
  frequency rows with their corresponding mode rows

## 0.16.20 — 2026-08-16

### Changed

- Reworked Sync Location into a compact Zotero-style file row with a label,
  copyable read-only path field, and native Choose button

## 0.16.19 — 2026-08-16

### Changed

- Temporarily removed the explanatory paragraph below Cross-Device Sync

## 0.16.18 — 2026-08-16

### Changed

- Replaced independent citation-check switches with an exactly-one manual or
  automatic check mode
- Show Check Now only in manual mode and Check Frequency only in automatic mode
- Made overdue checking after Zotero startup a fixed automatic-mode safety
  behavior instead of a user-facing setting

## 0.16.17 — 2026-08-16

### Changed

- Restored Zotero's default content-area Citation Tracker pane title

## 0.16.16 — 2026-08-16

### Changed

- Standardized English feature titles and subheadings to Title Case

## 0.16.15 — 2026-08-16

### Changed

- Removed the redundant manual-sync explanatory sentence
- Aligned Sync Now with Check Now at the feature-group content edge using the
  same native button presentation

## 0.16.14 — 2026-08-16

### Changed

- Replaced the manual/automatic sync checkboxes with a native horizontal radio
  group that always has exactly one selected mode
- Migrated legacy invalid states deterministically: automatic remains automatic;
  otherwise manual becomes selected
- Display only the settings belonging to the selected sync mode

## 0.16.13 — 2026-08-16

### Changed

- Replaced web-style preference checkboxes and buttons with Zotero-native XUL
  controls and command events
- Removed custom button sizing and parent-level disabled opacity so Zotero and
  the operating system control appearance and interaction states
- Retained HTML only for password input, wrapping status text, paths, and
  structured diagnostics

## 0.16.12 — 2026-08-16

### Changed

- Replaced web-style frequency selectors with Zotero's native macOS-compatible
  menulists
- Delegated selector height, rounded corners, typography, arrow, focus state,
  and intrinsic width to Zotero and the operating system

## 0.16.11 — 2026-08-16

### Changed

- Made frequency selectors size themselves to their longest option instead of
  filling the settings column
- Restored normal body size and weight for selected values and centered their
  text inside the compact selector
- Added localized colons to field labels in English and Simplified Chinese

## 0.16.10 — 2026-08-16

### Changed

- Documented mandatory Zotero-native settings-pane design rules for future
  contributors and Codex sessions
- Let Zotero control top-level feature-title typography and spacing while using
  distinct, progressively tighter spacing for subheadings, settings, and notes
- Removed the artificial gap between peer setting rows and tightened dependent
  sync-mode controls to match Zotero's compact preference rhythm

## 0.16.9 — 2026-08-16

### Changed

- Rebuilt the settings pane around Zotero's documented top-level `groupbox`
  structure and native `main-section`/`indented-pref` layout classes
- Delegated feature-title typography and feature-group spacing to Zotero's own
  preference stylesheet
- Reduced custom CSS to control alignment, status output, and long-path wrapping

## 0.16.8 — 2026-08-16

### Added

- Independent checkbox for enabling periodic citation checks

### Changed

- Moved Check Frequency below the overdue-startup option
- Disabled the frequency selector and recurring timer when periodic checking is
  not selected
- Standardized spacing for feature titles, secondary headings, setting rows,
  explanatory notes, status rows, and peer feature groups

## 0.16.7 — 2026-08-16

### Changed

- Removed the explanatory sentence below Automatic Citation Checks
- Presented enablement, frequency, and overdue-startup checking as three
  peer-level settings with consistent alignment and typography

## 0.16.6 — 2026-08-16

### Changed

- Refined settings layout to follow Zotero's compact native preference style
- Reduced heading size, outer padding, and excessive vertical spacing
- Kept controls near their labels and removed sync-mode cards and section rules
- Preserved hierarchy through headings, whitespace, indentation, and disabled
  states only

## 0.16.5 — 2026-08-16

### Changed

- Removed Zotero's duplicate content-area Citation Tracker heading while
  preserving the sidebar label
- Standardized Automatic Citation Checks, OpenAlex Connection, Cross-Device
  Sync, and Backup and Diagnostics as peer-level feature titles

## 0.16.4 — 2026-08-16

### Changed

- Removed decorative vertical rules from nested settings; hierarchy now relies
  on indentation, spacing, typography, and disabled-state emphasis

## 0.16.3 — 2026-08-16

### Changed

- Reorganized settings into clearly separated citation-checking, sync-location,
  sync-mode, and backup/diagnostics groups
- Indented dependent controls beneath their parent feature or sync mode
- Added consistent typography, spacing, field alignment, status rows, and visual
  disabled states
- Added short English and Chinese explanations for manual and automatic modes

## 0.16.2 — 2026-08-16

### Added

- Automatic sync frequency choices: 5, 15, 30, or 60 minutes

### Changed

- The automatic sync frequency control is enabled only while Automatic Sync is
  selected; 15 minutes remains the default

## 0.16.1 — 2026-08-16

### Added

- Mutually exclusive Manual Sync and Automatic Sync options
- Automatic synchronization at startup and every 15 minutes when enabled
- Full current sync-file path displayed directly in settings

### Changed

- Both modes share the same user-selected synchronized folder
- Enabling either mode automatically disables the other; both may be disabled

## 0.16.0 — 2026-08-16

### Added

- User-selected synchronized folder stored only on the current device
- Explicit **Sync Now** using `citation-tracker.sync.json`
- Plaintext privacy confirmation before first sync in each selected folder
- In-process locking, deterministic merging, backup creation, atomic writes,
  read-back verification, and bounded concurrent-change retries
- Last-successful-sync display and localized English/Chinese status messages

### Safety

- Manual sync errors do not disable local citation checking
- Automatic background synchronization remains disabled pending two-device
  validation

## 0.15.12 — 2026-08-16

### Changed

- Import application results now use a heading and separate lines for paper
  targets, collection targets, citation records, unavailable targets, and
  unavailable portable citation records
- Legacy local conversion warnings are visually separated from the portable
  import result to avoid confusing skipped local records with unavailable
  imported records

## 0.15.11 — 2026-08-16

### Fixed

- Import application now matches portable user/group library paths against all
  locally loaded Zotero libraries before resolving object keys, avoiding a
  `getPathLibrary()` mismatch seen with the local user library

## 0.15.10 — 2026-08-16

### Fixed

- Portable Zotero paths are now resolved through `getPathLibrary()` and the
  object key, avoiding URI-prefix incompatibility that incorrectly classified
  all imported citation records as unavailable

## 0.15.9 — 2026-08-16

### Fixed

- The import-application confirmation dialog now uses the Citation Tracker
  title instead of the generic JavaScript Application title

## 0.15.8 — 2026-08-16

### Fixed

- Older valid sync exports no longer fail the whole preview when one portable
  Zotero object cannot be resolved while preparing the local application plan
- Import validation/merge success is now reported separately from whether the
  result can be applied safely on the current device

## 0.15.7 — 2026-08-16

### Added

- Separately confirmed application of a validated sync import preview
- Verified canonical local state saved before active plugin preferences change
- Full preference rollback and monitoring-cache reload after an application
  failure
- Canonical mutation tracking for monitor, unmonitor, citation-check, and
  mark-as-read actions after import

### Safety

- Missing local Zotero objects remain in portable state without creating or
  modifying library objects
- Existing local records that cannot be represented by the imported document
  are retained
- Applying an import changes only Citation Tracker preferences

## 0.15.6 — 2026-08-16

### Added

- Strict versioned validation and canonical serialization for portable sync
  JSON
- Deterministic in-memory merge rules for monitoring, citation, and per-work
  read state
- Diagnostics-only conversion preview from existing local state
- Explicit sync-data JSON export with atomic writing and read-back verification
- Read-only sync JSON import preview with strict validation, future-clock
  protection, deterministic in-memory merging, and a localized result summary
- Automated tests and English/Simplified Chinese strings for the export and
  import-preview workflows

### Safety

- Exported state excludes secrets and Zotero metadata
- Conversion and merge operate on copies and do not modify local Citation
  Tracker state or original Zotero items
- Import application and automatic cross-device synchronization remain disabled

## 0.15.0 — 2026-08-15

First public preview candidate.

### Added

- Single-paper and recursive collection citation checks through OpenAlex
- Newest-first citing-work results with OpenAlex and official links
- Citation baselines, unread/new citation state, and mark-all-read actions
- Direct paper and recursive collection monitoring
- Tracking status column with direct and inherited indicators
- Configurable automatic citation checks
- Citation Tracker settings pane
- Unified Monitoring Center
- Custom Citation Tracker branding and icon

### Known limitations

- Monitoring and citation state are local to one Zotero installation
- Windows testing is incomplete
