# Zotero Craft

Development: [workflow](doc/guides/DEVELOPMENT.md) | [repository layout](doc/guides/REPOSITORY_LAYOUT.md) | [document index](doc/README.md).

Zotero Craft (until version 0.25.0 Zotero Citation Tracker) watches selected papers and recursive collections for new works
that cite them. Citation data comes from OpenAlex.

This README follows the current repository revision and may include unreleased
changes. For an installed version, read its release tag's README and the
corresponding [changelog entry](CHANGELOG.md).

This is a personal project, published so that its author can install and update it
on several computers. You may use it under its licence, but there is no support, and
issues and pull requests are not taken. Synchronization has no shared service: whoever
wants it registers with Supabase and sets up a project of their own
([setup guide](doc/guides/SUPABASE_SYNC_SETUP.md)). Everything else works without it.

Zotero Craft is an independent plugin. It does not come from the makers of Zotero, a registered
trademark of the Corporation for Digital Scholarship, and is not affiliated with them.

Zotero Craft is a preview release. Back up your Zotero data and review the
known limitations before relying on it for long-term monitoring.

## Current features

- Check citation counts and complete citing-work lists by DOI, manually or on
  a schedule. Monitor individual papers or collections and their subcollections.
- Track baseline, new and unread citations, with reminders in Zotero's item and
  collection trees. Background checks stay in the background and notify you
  when new citations arrive. A work that is in your library already, or that was
  published more than a year before it was found, is listed without a reminder.
- Review results in Zotero Craft. Its right pane switches between a paper's
  citations and direct references, with unread and local-library filters and a reading position for each paper.
  The four views share the same native window; release validation is recorded in
  the [changelog](CHANGELOG.md), remaining acceptance in the [roadmap](ROADMAP.md).
- Import DOI-backed citing works into an editable library and collection, with
  duplicate protection and PDF retrieval from OpenAlex links, or locate items
  already in Zotero.
- Optionally synchronize your computers through a Supabase project of your own: a
  change on one reaches the others within seconds.

The interface follows Zotero's English or Simplified Chinese language setting.
Zotero Craft windows use the native system interface font and follow Zotero's
interface text-size setting, including already-open windows. The bell of unread citations and its number scale with the list font; Map text size is separate from graph zoom.
The plugin does not edit metadata, tags, notes or collection names of original
Zotero items.

## Install

| Version of the plugin | Runs on        |
| --------------------- | -------------- |
| 0.27.x and earlier    | Zotero 10 only |
| 0.28.0 and later      | Zotero 11 only |

Zotero 11 turns the earlier versions off, and Zotero 10 is not offered 0.28.0. Update Zotero first and then the plugin, on all your
computers on the same day. The data, settings and sign-ins stay as they are.

Until version 0.25.0 the plugin was called Zotero Citation Tracker. If you still use that one, go over with
[0.26.0](https://github.com/wangshang-one/zotero-craft/releases/tag/v0.26.0) first: it is the only version that takes over its data, settings and sign-ins.
From 0.21.0 or earlier the way is [0.25.0](https://github.com/wangshang-one/zotero-craft/releases/tag/v0.25.0), then 0.26.0, then the latest.

1. Download `zotero-craft.xpi` from the
   [latest release](https://github.com/wangshang-one/zotero-craft/releases/latest).
2. In Zotero, choose **Tools → Plugins**.
3. Open the gear menu and choose **Install Plugin From File…**.
4. Select the XPI and restart Zotero if requested.

Zotero then updates the plugin itself when a new version is published. To look for
one at once, open the gear menu in **Tools → Plugins** and choose **Check for
Updates**.

Maintainers should follow the complete
[release checklist](doc/RELEASE_CHECKLIST.md) before pushing a version tag.

## Use

### Browse references

Select one regular item, then choose **Zotero Craft > Open in
Reference List** from the item context menu. Zotero Craft shows that paper's
**Reference List** in the window you used last. With several items
selected the entries that open a paper are disabled and say **Select one paper**. Only the shown
paper starts an OpenAlex read. Ordinary clicks switch papers within the
window; a row's context menu offers **Open in New Window**.

The left list is the same in every view and always there. It has two parts: **All** lists
every monitored paper and **Unread** those with unread citations, both newest publication
first (papers without a date last, then by title; the order never changes while the window is
open). **Check All** stands beside them. A paper with unread citations shows their number in
green at the end of its first line. Switching to All or Unread keeps the open paper and
scrolls its row to the top of the list, so the papers around it are a
wheel-turn away. If the chosen part has no row for the open work, the footer of the list names it
and says why: it is not monitored, not among the unread, or its citations are not
confirmed, as after a change of its DOI. Such a monitored paper is not in the
list and not in its numbers.

A toolbar leads the right pane. The switch **List | Map** and the switch **Citations |
References | Both** choose the view; Both is a Map only. Then come the filters of the view, and at
the end **Paper Info** and the read button (**Refresh References**). In a narrow window
what has no room goes on to a second line. References are listed newest first by
publication date, with unresolved entries last. **In Library** covers all
accessible libraries; missing metadata or DOI appears as **Unresolved**, not
**Not in Library**.

**Paper Info** opens a card about the open work, the same in every view: title, authors,
publication date and journal or conference, DOI, how often it is cited, its place in your library with **Show in
Library**, **Official Page** and **OpenAlex**, and for a monitored paper since when and the last
check. Escape, a second press or a click elsewhere closes it. A DOI-less
source still supports local navigation.

**Refresh References** rereads the source list, resuming through retained
facts. While a read runs the button is greyed and the pane's bottom footer
shows a progress bar with **Pause** — the reference list being read, then
resolved / total references; after a pause, the per-run batch limit or a
failure the main button is an amber **Continue**, with Refresh beside it as an ordinary
button, and a brief footer notice says how many references remain; the
**Unresolved** filter choice lists them. **Read Again** replaces the button
after a changed DOI. Leaving References for another view pauses its read and
retains accepted data; returning waits for **Continue**. Confirmed imports
continue independently. The left footer shows a brief line while the local library index is
checked. **Show More** displays already loaded rows without another network
request. Filter counts describe OpenAlex's reported references, which may not
cover the publisher's complete bibliography.

Use **Add to Library…** on a resolved, DOI-backed reference to choose an editable
destination. Confirmation rechecks duplicates; an existing destination
copy is shown without adding it to a different collection. Accepted imports keep
running after switching papers or closing the window. A brief work-specific
outcome remains in the footer even if a filter removes its card; collection-filing
failure preserves the saved item and offers its actual location.
Disabling the plugin cancels subsequent import steps; already saved items remain.
Re-enabling it does not automatically resume an old request.

The buttons of a result stand in its last line, among them **Official Page** and **OpenAlex**; a page
that the work does not have is greyed. In the Reference List the last one is **Open in**, a menu that opens
the work in this window: **Open in Citation List**, **Open in Citation Map**, **Open in Reference List** and
**Open in Reference Map** (a work with a copy in your library opens as that local paper).
A monitored paper's Citation List shows its recorded results; an
unmonitored paper or an OpenAlex work gets a read-only list read on demand
(nothing is recorded, no unread state exists, the Unread filter choice is
hidden and a brief footer notice says so).

### Browse a paper's Map

The graph is a view of the same window: **Map** in the first switch of the toolbar shows it, and
the second switch says of what, **Citations**, **References** or **Both**, which shows both relations
[in one Map](#one-map-with-references-and-citing-works). The view is
global — switching it keeps the selected paper, selecting a paper keeps the
view — and the left list is the same in all of them.
Right-click one regular paper and choose **Zotero Craft > Open in
Citation Map** or **Open in Reference Map** to open the Center on that
graph directly; either entry needs a valid DOI (a missing or invalid DOI
disables it with an explanation) and enrolls nothing.
In an open Map, changing the selected paper's DOI replaces its old graph;
removing the DOI clears it. Equivalent normalized DOI forms retain the read.

In a Map the first menu of the toolbar says which works are
shown: **All Citations** (**All References** in the Reference Map, **All Works** in the
Citation & Reference Map), **Unread
Citations** (not in the Reference Map), **In Library** or **Not in Library**, each with
its number of works at the present Level and Year. A work that cannot be checked,
one without a DOI for example, is counted under All only. **In Library** shows
only the works around the paper that are saved in one of your Zotero libraries;
every work stays in its place, and In Library keeps a zoom of its own. Where the
works that lead to a saved one are hidden, its card names them. Until your
library has been checked for the first time the footer says how many works are
not checked yet; a later check keeps the shown works until it ends. All and In
Library hold for all Maps and are remembered; Unread Citations and Not in
Library last for that Map while the window is open.
The toolbar goes on with separate **Year** (All, Recent 3/5/10 publication
years) and **Level** (1-3) menus, then **Paper Info** and **Refresh Map**. Below it the
graph fills the pane. It
follows the divider and the window's size without moving the
graph. Returning after resizing another view preserves that Map's centre and
zoom. The region's top-right corner holds three menus, the layout (**Orbits** or
**Clusters**, see below), **Lines** (how the lines
show the direction of a citation, see below) and **Years** (**Show** or **Hide** the
years on the rings), and two buttons with a sign alone: **Fit View** (a
target: the whole graph, or with In Library the shown works, centred in the
frame at a fitting size, the view a graph opens with) and **Fullscreen** (arrows outward),
which shows the pane alone in the window, with the title of the star, until the same button (arrows
inward) or Escape restores the layout. At the bottom left stand what the light around a work means,
**Unread** or **In Library**, and the colour bar of the citation counts.

The graph is meant to be read as structure and trend, so nodes carry no
labels. In the layout **Orbits**, the default, the selected paper sits at the centre of faint concentric rings,
one per **publication year**, the nearest year to the paper's own
innermost and undated works on the outermost ring; on a ring its direct
references or citing works sit at their dates' angles within the year (1
January at the top, clockwise) when there is room, and run evenly from the
top clockwise by date when there is not. **Years** in the corner hides the years written on
the rings and shows them again; the rings and the works stay where they are, and the choice
holds for all Maps and is remembered.
The layout **Clusters** puts works that cite each other
together instead, whatever their year, so that the groups around the paper
show; there are no rings then, so **Years** is greyed, and a work's year is in its tooltip and card. The same
graph always opens the same way. The choice holds for all Maps and
is remembered, and each layout keeps its own places and its own view.
A work has one of three positions in a Map. The **star** is the paper that the Map is
drawn around. Every other work is a **moon**, and you can make as many of them
**planets** as you like, in any layer, also one found through another planet: a planet
also shows the works around itself, one step in the Map's direction and also beyond
Level 3. Make it a moon again and only this goes; the other planets stay, with the
works that lead to them.
Level 2 reads the works around every work of the first layer, Level 3 those around the
second as well. The star is read first, then the planets as you chose them, then each
layer, beginning with the works that have the most lines. One run sends at most 200
requests to OpenAlex, retries included; what was read before costs none. When more is
left, the footer says how many sources are pending and offers **Continue**, which also
repeats a source that failed or stopped short. A higher
Level, a new planet and Refresh Map start a new run, too. Works of the further layers
land on their own years' rings near the work that led to them. Lowering Level hides
what lies beyond it while retaining accepted facts. Year filters the display only; a
planet outside its range remains as muted context. A planet that a refresh no longer
finds loses its position, and the footer says how many did.
A node is a sphere whose **size and body colour represent
its citation count** on OpenAlex, kept the same size on screen at every zoom. The Map follows Zotero's light/dark theme, including a manually chosen theme.
Switching themes keeps the graph position and selection. Light mode uses
neutral membership glows and an amber unread glow; dark mode retains white
membership glows and a gold unread glow. The marks
on a node are the same in every window of the plugin:

| Mark                | Meaning                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| The body's size     | How often the paper has been cited on OpenAlex, against this graph's own highest count            |
| The body's colour   | The same count, read as heat: a cold dark body is little cited, a bright yellow one is much cited |
| A grey body         | The citation count is not known                                                                   |
| No atmosphere       | No confirmed local/monitored status                                                               |
| A faint atmosphere  | A copy is in your library                                                                         |
| A bright atmosphere | You are monitoring it                                                                             |
| An amber/gold glow  | A new, unread citation of a monitored paper, breathing slowly until you read it                   |

The star is the body at the centre of the year rings and carries a **reticle** of four
ticks; a planet has the same with two ticks, left and right, at its own place on the
rings. The marks sit outside any atmosphere or unread glow. The bodies still report
citations and library status like every other work. The cool-coloured ticks gently
expand and fade; reduced-motion settings leave a clear static marker.

Edges bow gently, so that two works citing the same third one do not
draw one line on top of the other. By default light travels along them, from
the cited work to the work that cites it. The menu **Lines** has three groups:
**Motion** (Dynamic, or Static with arrows instead of light), **Style** (Light
Point or Comet; Arrows when Static) and **Color** (Aurora or Ice, for the light
and for the arrowheads). It stays open so that you can set more than one; the
choices hold for all Maps and are remembered. With a work selected only its own
lines carry light. The light rests while the window is inactive. When the system
asks for reduced motion or uses forced colours, the Map shows arrows, and the
tooltip of **Lines** says why. For a still image in which the direction must be
seen, choose **Static**.

An arrow follows the citation forward in time as well: it leaves
the work that was cited and points at the work that cites it, its tip stopping just outside that work whatever the zoom. So a
**Citation Map's arrows spread out of the star** into everything
that has picked it up, and a **Reference Map's flow inward** from
everything it was built on. Cross-citations
are faint until you select a node, which colours what it cites (orange)
and what cites it (blue) and steps the rest back. Hovering a node shows its
title, authors, year, venue and citation count; dragging a node slides it
along its year ring (never off it), or anywhere in **Clusters**, and where you leave it is kept for the window's session. Dragging
the selected paper itself pans the graph, since it is the centre.
**Refresh Map** rereads the star first, then planets and layers, replacing
its own relationship facts without changing monitored baselines or unread
status; the button is greyed only while a read runs, and the pane's footer then shows
the progress with **Pause**. The Map from before stays until the new one is complete. A
failed read turns Refresh Map amber until it succeeds. The bar shows actual works read once the source reports a total;
before that it shows an indeterminate source lookup. Metadata resolution has
its own count, and the bar disappears when the read ends. Switching views,
directions or papers pauses a running Map read;
returning resumes that interrupted read, within the same run. An explicit Pause
or a failed read requires **Continue** in the footer unless you start a new Refresh. Refresh
begins a new read even after a Pause or a failure; pressing Pause during that read stops it again.
each paper's graph is kept for the window's session under a shared memory
budget, and a graph evicted under pressure reloads fresh when shown again.

The left pane stays the paper list in every view, and the Map's right pane
is the graph's frame alone: nothing scrolls, the wheel zooms anywhere in
it, and nothing is drawn over the graph but the controls in its corner.

**Clicking a node reads the graph**: it selects the node and colours what
it cites orange and what cites it blue, without opening a card. The chosen
node and its direct neighbours sit in front, with their incident edges above
the spheres; unrelated nodes and edges step behind and become faintly blurred.
Clearing selection restores the ordinary presentation.
**Right-clicking a node opens its card** over the graph, with the rest of
the frame dimmed (the context-menu key does the same on a focused node).
The card gives the work's title, authors, date · venue and
DOI; four figures — **Cited by** on OpenAlex, **Cites in Map**, **Cited in
Map** and **Published**; whether it is monitored or a new citation; and below them
what you can do with the work. **Library** names its places in your library, or says
that it is not there, that it has **No DOI** to find it by or, during a check of the library, **Unresolved**. **Open** has **Show in Library** (with ▾ a choice of several places),
**Official Page** and **OpenAlex**; one that leads nowhere is greyed. For a work in none of your
libraries the first of the three is **Add to Library**, which adds it as in the lists. **Position**
has three buttons, **Star**, **Planet** and **Moon**. The symbol of each shows the centre and two
orbits with its own place in orange; the button of the work's present position is
marked, and a click on another one moves the work there. **Star** draws the Map around
the work, and the former Map keeps its state; **Planet**
opens the works around it, and **Moon** closes them again. The tooltip of a button says what it does. On the
star itself the other two are greyed, because a Map needs its star: make another work the star first.
A planet reads only the current Map direction and shares a read that Level already
made; a source whose read stopped offers **Continue** under **Reading**.

Close the card with its **✕**, with Escape, or by clicking anywhere
outside it; that click closes the card and does nothing else, so it can
never select another node by accident. **Closing the card keeps the node
selected**, so its colouring stays readable. Clicking the empty canvas
clears the selection.
While sources are pending or unresolved, the star's own among them, the footer counts them
and says up to which Level everything has been read. As soon as no read runs, its one
**Continue** goes on with all that can be read on, whatever the Map shows, also before the
first Map is there. A reference list that OpenAlex does not have is not among them: when
nothing else is left there is no **Continue** in the footer, and **Refresh Map** or the
**Continue** on the card of that work asks for it again. Shared nodes are drawn once; a planet that becomes a moon
does not discard facts still used by Level. The canvas supports pan, zoom,
node drag and keyboard selection. A Map of more than 200 works or 2,000 lines
is drawn as an overview, and the footer says of how many: the star, the selected
work and the planets with the works that lead to them, then their neighbours in turn, then
the first layer and the further ones, each time the work with the most lines to those
already chosen, so that what many of them share stays visible. Every
accepted fact is kept; a drawing failure keeps
**Retry** in the footer without fetching. Closing
the window releases every graph. There is no separate Map window, no
collection map, no Graph/List toggle and no history of what you opened.

#### One Map with references and citing works

**Citation & Reference Map** in **View** draws the star between its two lists: on the left
the works that it cites, on the right the works that cite it, in both layouts. A heading in
the frame names each side with its number of works after the chosen list and Year. The lines
between the star and its references are orange and those between the star and its citing works
blue, with their arrows or their light, and the headings have the same colours; the lines
among the other works stay neutral, and their light keeps the chosen colour. A work in both
lists is drawn once, on the left, with both its lines, and its tooltip and card say **In both
lists**; it counts in both headings.

In **Orbits** each half has years of its own, the one nearest to the star's year innermost,
older years first on the left and newer ones first on the right. A half runs from January at
the top to December at the bottom. In **Clusters** a gap in the middle parts the two sides.
Dragging a work keeps it on its side.

This Map reads one level, so **Level** and **Planet** are greyed; the levels and planets of
the other Maps stay as they are. The first works of both lists come first, then the rest of
the references and the rest of the citing works. When one list fails or does not exist at
OpenAlex, the other one goes on; **Pause** stops both. The heading and the footer say which
side is not complete, and why. **Continue** goes on with what is left and repeats what failed. A list of references that
OpenAlex does not have is asked for again by **Refresh Map** only. During a Refresh each side
keeps its works until its new list is complete. Of more than 200 works each side gets half of
the places, and what one side does not need goes to the other; the footer gives the numbers of
both.

### Configure and monitor

**Theme** in the settings gives the plugin's windows a theme: **Auto** has that of Zotero, which
follows the system unless you chose otherwise in Zotero's General settings; **Light** and **Dark**
hold for the plugin alone.

Open **Zotero Settings > Zotero Craft** to configure the OpenAlex API key,
manual or automatic checks, and optional hosted synchronization. Settings show
OpenAlex connection health, recovery, last-check and available daily-credit
information. The API key is stored in Zotero's protected login store.

Right-click a paper for **Check Citations for This Paper**, or select one or
more papers to monitor. A monitored paper instead offers **Refresh Citations for
This Paper**. Monitoring a collection also covers papers added to it or its
subcollections later.

A paper covered by a collection can be monitored independently. **Stop
Monitoring This Paper Independently** removes only the direct rule; collection
monitoring can still apply. Use Zotero's context menus to change monitoring.

The first successful check establishes a baseline. Later checks identify new
citations. Background checks do not open Citations Center or take focus, and
no-change checks remain silent. A new citation that is already in your library, or
that was published long before it was found, does not remind you. Click a new-citation notification to
open its first paper on its unread citations, with the other papers in the list on the
left. A right click only closes it, and it goes by itself after a few seconds.

### Read citations

**Open Zotero Craft** shows the Citation List for the current paper.
**Open in Citation List** opens the selected paper's Citation List without
refreshing it (recorded results for a monitored paper, a read-only list
otherwise). Since 2026-12-27, opening a paper from Zotero or a notification brings
the last active window of the plugin forward. If you have none open, a new one opens.
In every view, opening a paper from Zotero selects **Unread** if you monitor it and it has
unread citations. Otherwise a monitored paper opens on **All**. While the count is unknown
you see All. When it arrives, the list follows the count once if you haven’t chosen a part or opened another work.
Your filter on the right stays as you left it.

For a paper you don’t monitor, the list shows just its title and **Unmonitored** at the top.
Neither part is selected. Click **All** or **Unread** to see that list and keep the paper open.
Its name moves to the footer. If you start monitoring it while the list is empty, the window selects
the part for that paper. Opening another work from a result or the Map keeps the part you chose.
If neither is selected, another unmonitored work takes the first one’s place and a monitored one selects its part.
Choose **Open in New Window** on a sidebar row to compare papers. Links in a result
open in the window of that result.

In **Settings > Window**, choose **Auto**, **80%**, **90%** or **100%** (maximized) for
new windows on this computer. Auto starts at 90% of the usable width and 88% of
the height, then remembers the last window you closed, including whether it was maximized.

The rail at the left edge shows the open part of the program, **Papers**, with their citations and references; **Data** is
greyed until a later version brings it. At its foot stand the state of the
synchronization, whose button opens the sync settings, and **Settings**.
Opening Zotero Craft without a paper keeps the current part of the list. A new window without a paper opens on **All**.
**View n Unread Citations** from a Zotero item
opens both the left Unread list and the right Unread Citations filter; for a paper you don’t monitor the left list stays empty. The toolbar of the right pane holds the
two switches for the view, the **Filter** dropdown
(**All Citations**, **Unread Citations**, **In Library**, **Not in Library**,
each with its count; the dropdown looks pressed while a narrowing choice
is active), **Paper Info** and
**Refresh Citations**. A work without a usable DOI stays under All Citations
and shows no DOI line. Each result starts with its title, bold while unread, and how often it is cited.
The authors, date and venue together, and the DOI each have their own line, with a sign before it. A work without a title or DOI
shows its OpenAlex ID. Empty lines are skipped and long lines wrap. Below the details you see
where the work is in your library, and its buttons.
Authors and count appear with the next check of a paper. An alternate source is named as such when no primary venue is given.
On monitored results the envelope of **Mark as Read** is green while the work is unread, and that of
**Mark as Unread** gray; the library/collection path of a work
in your library is blue, and Not in Library is gray. **Official Page** and
**OpenAlex** open its pages in the browser. The **Mark as Read** button on a citing work marks it as read
in the list of every paper it cites, also in one where it is found later. Two versions of
one work, such as a preprint and the article, count as one. A result whose alert counts as
read has **Mark as Unread**, which brings the alerts back, also after a restart;
the count, sidebar, status indicators and Map follow. The
selected card and paper's sidebar row stay in place, with the title no longer
bold, until you select another paper or choose the filter again. Under
Unread, the next row highlights first and the old read row closes from its
bottom edge upward over 300 ms. Rows below follow it upward; rows above
stay in place. If an unread
work's cached details are missing, a card naming its OpenAlex ID still lets you
open it or mark it read. A successful complete refresh removes alerts for works
no longer returned; an incomplete cache alone does not clear alerts.
Right-click
a sidebar paper to navigate to its location in Zotero.

**Refresh Citations** checks only that paper; **Check All** runs the
monitoring pass — a citation check of every monitored paper, the same work
as **Check Now** in Settings — and is available in every Center window,
whichever filter or view is shown. A running check
shows its progress in the pane's bottom footer with **Cancel**. You can switch
papers and come back to that paper to cancel. A batch shows its progress in
the left footer. Every transient message — a failure, an
import outcome, a hidden-paper notice — appears in the footer of the pane it
concerns (a card's message names the work and offers **Show**), at most three
at a time. Windows retain independent filters and reading positions. Resize
the divider to adjust the panes; double-click it to restore the default
split. The default split shows the whole head of the list. The list is never narrower than
320 pixels and cannot be folded away; where its head has too little room, **Check All** shows
its sign alone, on a second line if it must. The arrow keys move the divider, Home and End take it to its limits, and
Escape cancels a drag. The ratio of the two panes is remembered.

### Import citing works

**Add to Library** opens a native destination dialog for choosing an editable
library and optional collection through a hierarchical menu. **New Collection…**
opens Zotero's collection-creation dialog; the new collection becomes selected,
and you then confirm **Add** to import. Canceling the import keeps any collection
you already created. Existing items instead offer navigation to their actual
locations; multiple locations use a menu.

Import progress appears on the button that started it. PDF retrieval uses
OpenAlex's direct file links and depends on access and network availability.
The plugin does not call Zotero's PDF finder; **Find Available PDF** remains
available in Zotero. A missing PDF does not remove imported metadata. If filing
into the chosen collection fails, the item is retained and the failure is
reported; file it manually in Zotero.

## The citation column

The column with an eye at its head in Zotero's list, **Monitor** in Zotero's menu of columns, shows:

| Indicator           | Meaning                  |
| ------------------- | ------------------------ |
| Green bell, number  | Unread citations         |
| Gray outline bell   | No unread citations      |
| Blue turning arrows | Check in progress        |
| Gray bell with z    | Awaiting the first check |
| OpenAlex mark, "?"  | Not found in OpenAlex    |
| Orange circle, "!"  | Failed check             |

Status SVGs scale with the list font; the checking arrows are static when reduced
motion is requested. The mark of OpenAlex with a question mark is shown only under
the pointer; its tooltip gives the reason. A gray circle with a slash says that the
plugin cannot read the unread state at the moment. Only a paper being checked has the turning arrows.

In Zotero's left pane a collection that you monitor, itself or through one above it, has a folder
as its icon, and one where only papers inside are monitored a document. The sign in its corner is
that of the column: two turning arrows during a check, a green bell for unread citations, an orange
exclamation mark when the last check of a monitored paper inside failed, so that new citations may
be missing, and an eye otherwise. If several hold, the first of these is shown. A gray
circle with a slash means that the state cannot be read at the moment, a faint icon that it is not
known whether the row is monitored. Every other icon is Zotero's own, also that of My Library and of a group. In the selected row of the
focused pane the icon has the color of the text, as Zotero's own; pointing at an icon says the state in words, with the numbers.
Selected item status icons and numbers also follow
the native text color. The Map draws the same facts in its own language (see
the Map views above): an atmosphere for a paper you hold, brighter when you
monitor it, and an amber/gold glow for an unread citation.

Unavailable coverage is distinct from a request failure. Patents are unsupported;
missing or invalid DOIs and DOIs not found by OpenAlex are unavailable. For an
unmatched DOI, use **Recheck Citation Availability**. If it becomes available,
**Check Now** starts a citation check; **Not Now** leaves it for the normal
schedule. Unavailable papers stay outside Citations Center.

## Privacy and synchronization

Zotero Craft sends a paper's DOI to OpenAlex when checking citations and
uses your configured API key for authentication. Zotero WebDAV synchronizes
attachments, not Zotero Craft state.

The plugin keeps its data in a database of its own, in the folder `zotero-craft` of
the Zotero data directory, and never changes Zotero's database. Known citations are never
removed by age or number.

If this computer still has data from version 0.21.0 or earlier, install [0.25.0](https://github.com/wangshang-one/zotero-craft/releases/tag/v0.25.0) first,
the last version that can take over that data, and check your lists there. Then go on with 0.26.0 as in [Install](#install).
Files of such a version in the folder of Zotero Craft make the plugin ask about the missing store; it leaves them untouched. Under the
former name it does not look for any.

Synchronization is optional and needs a Supabase project of your own. Follow the
[setup guide](doc/guides/SUPABASE_SYNC_SETUP.md); it also says how to go over from version
0.21.0. The first **Sign In and Synchronize** or **Start Synchronizing** links the computer:
its data is merged into the account, which cannot be taken back. A saved sign-in alone does not link a computer.
With **Automatic sync** a change reaches the other running computers within seconds; with **Manual sync** it waits for
**Synchronize Now**. Without a connection everything goes on and is sent later.

The plugin does not encrypt the data in your project; only the signed-in user can read
it through the project's interface. It holds the Zotero keys of the monitored papers and
collections, the DOIs and OpenAlex IDs of the papers, the times of the checks, what you
have read, and of the citing works the title, first author, date, source and DOI. It does
not hold the titles of your own papers, the names of collections, file paths, notes or the
OpenAlex key. How it works is in
[the plan of the store](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#sync-protocol).

## Known limitations

- Synchronization is a preview and off until you set it up. It is new; not every case of
  the [store protocol](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#sync-protocol) has been
  gone through on real computers, and nothing on macOS.
- Automatic citation-check recovery still needs manual restart, offline,
  rate-limit and corrected-credential validation.
- The storage is made for about 5,000 monitored papers and was measured at that size with
  generated data, not with a real library
  ([numbers](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#capacity-at-5000-papers)).

## Development

Requirements: Node.js LTS, npm, Git, VS Code, and the Zotero that the version [runs on](#install).

```sh
npm install
npm run setup:hooks
npm run build
npm run lint:check
```

The development XPI is generated at:

```text
.scaffold/build/zotero-craft.xpi
```

Install it with **Tools → Plugins → gear menu → Install Plugin From File…**.
For local installation delivery, run `npm run export:local`. The export directory
is always `.scaffold/build/`, and the filename is `zotero-craft_MMDDHHmm.xpi`
(local month/day/hour/minute, zero-padded, 24-hour time), for example
`zotero-craft_09152035.xpi`. Filenames contain no beta/version text;
same-minute exports replace the same filename. Standard build and GitHub release
assets retain `zotero-craft.xpi`; internal manifest versions are unchanged.
Do not create separate candidate/export folders. Necessary rollback archives are
kept separately in `.scaffold/baselines/`.
Machine-specific Zotero paths belong in `.env` and must not be committed.

For development acceptance, run `npm run verify`; it runs lint, the Zotero-hosted
tests and a final production build. The [document index](doc/README.md) links to
designs and manual validation checklists.

New sessions with any model should begin with [AGENTS.md](AGENTS.md),
[ROADMAP.md](ROADMAP.md) and [CODEX_HANDOFF.md](CODEX_HANDOFF.md). Settings UI rules are in
[doc/PREFERENCES_UI_GUIDE.md](doc/PREFERENCES_UI_GUIDE.md).
Follow the [change recording workflow](doc/CHANGE_RECORDING_WORKFLOW.md) for
document updates, handover, commit checks and release evidence.

### MCP read integration development

Since 0.22.0 the plugin publishes a source-owned read interface after its startup.
It offers records, details and citation links from the open store. Publishing the interface
does not grant access. The **MCP Access** settings
group shows interface status and opens a compatible Zotero MCP Server settings
pane, where service consent, pairing and revocation remain centralized. The jump
stays disabled when that companion is absent or incompatible. Releases
before 0.22.0 and the older synthetic MCP package do not provide this
integration.

The companion's new contract requires fresh approval and does not inherit old
generated-data grants. References/transient map expansions remain unavailable;
reads do not check citations, mark them read, edit monitoring or change sync
state. Monitoring coverage is explicitly unavailable while the business-owned
passive index is cold. See the
[product design](doc/design/LOCAL_STATE_DESIGN.md#source-owned-mcp-read-interface).

Run the API cases with `npm run test:selected -- trackerReadAPI` in a test profile.

## License

AGPL-3.0-or-later. Built with the
[Zotero Plugin Template](https://github.com/windingwind/zotero-plugin-template).
The licences of the packages and of the icons inside the add-on are in
[THIRD_PARTY_LICENSES.txt](addon/THIRD_PARTY_LICENSES.txt), which the XPI carries.
