# Zotero Citation Tracker

Development: [workflow](doc/guides/DEVELOPMENT.md) | [repository layout](doc/guides/REPOSITORY_LAYOUT.md) | [document index](doc/README.md).

Citation Tracker watches selected papers and recursive collections for new works
that cite them. Citation data comes from OpenAlex.

This README follows the current repository revision and may include unreleased
changes. For an installed version, read its release tag's README and the
corresponding [changelog entry](CHANGELOG.md).

This is a personal project, published so that its author can install and update it
on several computers. You may use it under its licence, but there is no support, and
issues and pull requests are not taken. Synchronization has no shared service: whoever
wants it registers with Supabase and sets up a project of their own
([setup guide](doc/guides/SUPABASE_SYNC_SETUP.md)). Everything else works without it.

Citation Tracker is a preview release. Back up your Zotero data and review the
known limitations before relying on it for long-term monitoring.

## Current features

- Check citation counts and complete citing-work lists by DOI, manually or on
  a schedule. Monitor individual papers or collections and their subcollections.
- Track baseline, new and unread citations, with reminders in Zotero's item and
  collection trees. Background checks stay in the background and notify you
  when new citations arrive.
- Review results in the Citation Tracker — an overview or
  independent paper windows — whose right pane switches between a paper's
  citations and its direct references, with unread and local-library
  filters, navigation to existing copies, and a reading position kept per
  paper without replacing another paper's window.
  The four views share the same native window; release validation is recorded in
  the [changelog](CHANGELOG.md), remaining acceptance in the [roadmap](ROADMAP.md).
- Import DOI-backed citing works into an editable library and collection, with
  duplicate protection and PDF retrieval from OpenAlex links, or locate items
  already in Zotero.
- Optionally synchronize your computers through a Supabase project of your own: a
  change on one reaches the others within seconds.

The interface follows Zotero's English or Simplified Chinese language setting.
Citation Tracker windows use the native system interface font and follow Zotero's
interface text-size setting, including already-open windows. Unread numbers inherit the list font and size without a surrounding ring; Map text size is separate from graph zoom.
The plugin does not edit metadata, tags, notes or collection names of original
Zotero items.

## Install

It runs on Zotero 10. Zotero 11 refuses it for now.

The permanent add-on ID is
`zotero-citation-tracker@wangshang-one`. Development builds installed with the
older `zotero-citation-tracker@local` ID must be removed once before installing
the first public build. Existing Citation Tracker preferences and protected
credentials remain available.

1. Download `citation-tracker.xpi` from the
   [latest release](https://github.com/wangshang-one/zotero-citation-tracker/releases/latest).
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

Select one or more regular items, then choose **Zotero Citation Tracker > Open in
Reference List** from the item context menu. It opens the one **Citation
Tracker** window on the paper's **Reference List**; every selected paper
joins the left list's Recent history and the first is shown. Only the shown
paper starts an OpenAlex read. Ordinary clicks switch papers within the
window; a row's context menu offers **Open in New Window**.

The left list is the same in every view: **Recent** lists the papers you
viewed in the Center (monitored or not, local or an OpenAlex work opened from
a card), newest first, kept across windows and restarts under the shared
limits (50 papers, 90 days); **Monitoring** lists every monitored paper and
**Unread** those with unread citations, both newest publication first
(papers without a date last, then by title; the order never changes while
the window is open); both, and **Check All**, show under the Citations
views only. Switching to Monitoring or Unread keeps the selected paper and
scrolls its row to the top of the list, so the papers around it are a
wheel-turn away; if the selected paper is not monitored the list shows in
full and the left footer briefly says so. The right pane's fixed button row starts
with the **View** dropdown, then a **Filter** dropdown that follows the view,
the paper's **Show in Collection / Library** action and a read button
(**Refresh References**). References are listed newest first by
publication date, with unresolved entries last. **In Library** covers all
accessible libraries; missing metadata or DOI appears as **Unresolved**, not
**Not in Library**. The highlighted paper block at the top of the view is the
same in every view — title, publication date and journal or conference,
DOI, plus monitoring since and last checked for a monitored paper — so
switching views never redraws it; a DOI-less
source still supports local navigation.

**Refresh References** rereads the source list, resuming through retained
facts. While a read runs the button is disabled and the pane's bottom footer
shows a progress bar with **Pause** — the reference list being read, then
resolved / total references; after a pause, the per-run batch limit or a
failure the button reads **Continue / Retry**, turns the Unresolved badge's
orange, and a brief footer notice says how many references remain; the
**Unresolved** filter choice lists them. **Reload Source** replaces the button
after a changed DOI. Leaving References for another view pauses its read and
retains accepted data; returning waits for **Continue / Retry**. Confirmed imports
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

In the Reference List, a card's **More…** menu has four entries about that work:
**View This Work's Citations** and **View This Work's References** open the
work in this window on the named list (the work joins the Recent list; a
work with a copy in your library opens as that local paper), and **Open This
Work's Citation Map** / **Open This Work's Reference Map** switch to the
named graph view for it.
A monitored paper's Citation List shows its recorded results; an
unmonitored paper or an OpenAlex work gets a read-only list read on demand
(nothing is recorded, no unread state exists, the Unread filter choice is
hidden and a brief footer notice says so).

### Browse a paper's Map

The graph is a view of the same window (2026-09-23): the **View** dropdown
that leads the right pane's button row offers **Citation List**,
**Citation Map**, **Reference List**, **Reference Map** and **Citation & Reference
Map**, which shows both relations [in one Map](#one-map-with-references-and-citing-works). The view is
global — switching it keeps the selected paper, selecting a paper keeps the
view — and both panes follow it: under the Citations views the left pane's
header row offers Recent, Monitoring, Unread and Check All, under the
References views and the Citation & Reference Map Recent alone.
Right-click one regular paper and choose **Zotero Citation Tracker > Open in
Citation Map** or **Open in Reference Map** to open the Center on that
graph directly; either entry needs a valid DOI (a missing or invalid DOI
disables it with an explanation) and enrolls nothing.
In an open Map, changing the selected paper's DOI replaces its old graph;
removing the DOI clears it. Equivalent normalized DOI forms retain the read.

In a Map view one menu of the right pane's button row says which works are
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
The row goes on with separate **Year** (All, Recent 3/5/10 publication
years) and **Level** (1-3) menus, the paper's **Show in
Collection / Library** action and **Refresh Map**. Below the row the
graph is drawn in a framed region that fills the pane (the paper's block is
not repeated here; its top is level with the left list's first row) and
follows the left pane's collapse and the window's size without moving the
graph. Returning after resizing another view preserves that Map's centre and
zoom. The region's top-right corner holds three menus, the layout (**Orbits** or
**Clusters**, see below), **Lines** (how the lines
show the direction of a citation, see below) and **Years** (**Show** or **Hide** the
years on the rings), and two icon buttons: **Fit View** (a ring with
a dot: the whole graph, or with In Library the shown works, centred in the
frame at a fitting size, the view a graph opens with) and **Fullscreen** (a single square, the window's own maximize glyph),
which shows the pane alone in the window until the same button (two
overlapping squares, the restore glyph) or Escape restores the layout.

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
status; the button is disabled only while a read runs, and the pane's footer then shows
the progress with **Pause**. The Map from before stays until the new one is complete. A
failed read turns Refresh Map orange until it succeeds. The bar shows actual works read once the source reports a total;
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
DOI; four figures — **Cited By** on OpenAlex, **Cites in Map**, **Cited in
Map** and **Published**; its Monitored and New Citation badges; and below them
what you can do with the work. **Library** names its places in your library, or says
that it is not there or, without a DOI or during a check of the library, **Unresolved**. **Open** has **Show in Library** (with ▾ a choice of several places),
**Official Page** and **OpenAlex**; one that leads nowhere is greyed. **Position**
has three buttons, **Star**, **Planet** and **Moon**. The symbol of each shows the centre and two
orbits with its own place in orange; the button of the work's present position is
marked, and a click on another one moves the work there. **Star** draws the Map around
the work, which joins the Recent list, and the former Map keeps its state; **Planet**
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
collection map, no Graph/List toggle and no Back history any more: the left
list and Recent are the history.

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

Open **Zotero Settings > Citation Tracker** to configure the OpenAlex API key,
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
citations. Background checks do not open Citations Center, take focus or mark
results read; no-change checks remain silent. Click a new-citation notification to
open its first paper on its unread citations, with the other papers in the list on the
left. A right click only closes it, and it goes by itself after a few seconds.

### Read citations

Use **Open Zotero Citation Tracker** for the monitoring overview.
**Open in Citation List** opens the selected paper's Citation List without
refreshing it (recorded results for a monitored paper, a read-only list
otherwise); several selected papers join the Recent list and the first
opens. The overview and independent paper windows can
coexist; reopening a paper activates its entry window and selects that paper.
Ordinary sidebar clicks switch papers in the current window, preserving the
sidebar filter. Use the sidebar context menu's **Open in New Window** to open
an independent window without changing the source window's selection.

The sidebar offers **Recent**, **Monitoring** and **Unread**. Recent lists the
papers you viewed in the Center, newest first; the history is kept on this
computer only, holds at most 50 papers and forgets anything not viewed for 90
days (the `recentPapersLimit` and `recentPapersDays` preferences; a limit of
0 switches the history off). An ordinary window opens on Recent when the history has
entries, otherwise on Monitoring. **View n Unread Citations** from a Zotero item
opens both the left Unread list and the right Unread Citations filter. The right pane's button row holds the
**View** dropdown (Citation List, Reference List, Citation Map,
Reference Map, Citation & Reference Map), the **Filter** dropdown
(**All Citations**, **Unread Citations**, **In Library**, **Not in Library**,
each with its count; the dropdown looks pressed while a narrowing choice
is active), **Open in Citation Map**, **Show in Collection / Library** and
**Refresh Citations**. A work without a usable DOI stays under All Citations
with its No DOI badge. Below the button row the highlighted paper block
(title, publication date and venue, DOI, and monitoring since / last checked
for a monitored paper) and
the result cards scroll together. Citing-work cards show a DOI when OpenAlex
provides one, and identify an alternate source when no primary venue is given.
Results show library and collection locations and links to OpenAlex and official
pages. On monitored results, Unread is green and Read is gray; In Library is blue
with the library/collection path, and Not in Library is gray. Citing-work cards
have no **More…** menu. The green **Mark as Read** button on a citing work marks it as read
in the list of every paper it cites, also in one where it is found later. Two versions of
one work, such as a preprint and the article, count as one. A card whose alert counts as
read has the gray **Mark as Unread**, which brings the alerts back, also after a restart;
the count, sidebar, status indicators and Map follow. The
selected card and paper's sidebar row stay in place, with their unread state
shown as Read, until you select another paper or choose the filter again. Under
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
shows its progress in the pane's bottom footer with **Cancel**; a batch shows
its progress in the left footer. Every transient message — a failure, an
import outcome, a hidden-paper notice — appears in the footer of the pane it
concerns (a card's message names the work and offers **Show**), at most three
at a time. Windows retain independent filters and reading positions. Resize
the divider to adjust the panes; double-click it to restore the default
split. The default split keeps the left toolbar visible, including when the
selected sidebar filter has no papers. Manual resizing can
make that pane narrower than the toolbar, clipping the filter buttons,
without a fixed minimum expanded width. Near the left edge, dragging previews
folding the sidebar into its narrow toggle strip; release to fold or drag
back right to cancel the preview. The strip's divider can be dragged right
to expand it again. Escape cancels a drag. The expanded ratio is remembered;
folding is local to the current window. Double-click also expands a folded
sidebar and restores the default.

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

## Citation Status

| Indicator           | Meaning                  |
| ------------------- | ------------------------ |
| Green unread number | Unread citations         |
| Neutral check       | Current results          |
| Blue rotating arrow | Check in progress        |
| Horizontal dash     | Awaiting the first check |
| Muted circle slash  | Unavailable, see below   |
| Orange exclamation  | Failed check             |

Status SVGs scale with the list font; the checking arrow is static when reduced
motion is requested. The circle with the slash means one of two things. Shown
only under the pointer, it says that OpenAlex does not cover the paper, and its
tooltip gives the reason. Shown all the time, it says that the plugin cannot read
the unread state at the moment. Only a paper being checked has the turning arrow.

Collection reminders use solid dots: green for unread citations and a neutral
color when there are no unread citations. My Library and each group have one too,
for all their monitored papers, also those in no collection. An additional outer
ring indicates direct collection monitoring. A circle with a slash in place of the
dot means that the unread state cannot be read at the moment. Selected marks follow
Zotero's native text color; unread and current dots intentionally look alike while
selected. Hover descriptions
retain their specific status. Selected item status icons and numbers also follow
the native text color. The Map draws the same facts in its own language (see
the Map views above): an atmosphere for a paper you hold, brighter when you
monitor it, and an amber/gold glow for an unread citation.

Unavailable coverage is distinct from a request failure. Patents are unsupported;
missing or invalid DOIs and DOIs not found by OpenAlex are unavailable. For an
unmatched DOI, use **Recheck Citation Availability**. If it becomes available,
**Check Now** starts a citation check; **Not Now** leaves it for the normal
schedule. Unavailable papers stay outside Citations Center.

## Privacy and synchronization

Citation Tracker sends a paper's DOI to OpenAlex when checking citations and
uses your configured API key for authentication. Zotero WebDAV synchronizes
attachments, not Citation Tracker state.

The plugin keeps its data in a database of its own, in the folder `citation-tracker` of
the Zotero data directory, and never changes Zotero's database. Known citations are never
removed by age or number.

Synchronization is optional and needs a Supabase project of your own. Follow the
[setup guide](doc/guides/SUPABASE_SYNC_SETUP.md); it also says how to go over from version
0.21.0. The first **Sign In and Synchronize** or **Start Synchronizing** links the computer:
its data is merged into the account, which cannot be taken back. With **Automatic sync** a
change reaches the other running computers within seconds; with **Manual sync** it waits for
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
  the [cross-device checklist](doc/validation/CROSS_DEVICE_SYNC_TEST_CHECKLIST.md) has been
  gone through on real computers, and nothing on macOS.
- Automatic citation-check recovery still needs manual restart, offline,
  rate-limit and corrected-credential validation.
- The storage is made for about 5,000 monitored papers and was measured at that size with
  generated data, not with a real library
  ([numbers](doc/plans/STORAGE_SYNC_REDESIGN_PLAN.md#capacity-at-5000-papers)).

## Development

Requirements: Node.js LTS, npm, Git, VS Code, and Zotero 10.

```sh
npm install
npm run setup:hooks
npm run build
npm run lint:check
```

The development XPI is generated at:

```text
.scaffold/build/citation-tracker.xpi
```

Install it with **Tools → Plugins → gear menu → Install Plugin From File…**.
For local installation delivery, run `npm run export:local`. The export directory
is always `.scaffold/build/`, and the filename is `zotero-citation-tracker_MMDDHHmm.xpi`
(local month/day/hour/minute, zero-padded, 24-hour time), for example
`zotero-citation-tracker_09152035.xpi`. Filenames contain no beta/version text;
same-minute exports replace the same filename. Standard build and GitHub release
assets retain `citation-tracker.xpi`; internal manifest versions are unchanged.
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
It offers existing records, bounded cached details and saved citation edges;
publishing it does not enable external access. The **MCP Access** settings
group shows interface status and opens a compatible Zotero MCP Server settings
pane, where service consent, pairing and revocation remain centralized. The jump
stays disabled when that companion is absent or incompatible. Tracker releases
before 0.22.0 and the older synthetic MCP package do not provide this
integration.

The companion's new contract requires fresh approval and does not inherit old
generated-data grants. References/transient map expansions remain unavailable;
reads do not check citations, mark them read, edit monitoring or change sync
state. Monitoring coverage is explicitly unavailable while the business-owned
passive index is cold. See the
[product design](doc/design/LOCAL_STATE_DESIGN.md#source-owned-mcp-read-interface).

Run the relevant offline suites without starting Zotero:

```sh
node scripts/test-tracker-read-facade.mjs
# Optional: also validate against the sibling's older generated-data contract.
node scripts/test-tracker-read-facade.mjs --mcp-root ../zotero-mcp-server
```

The runner uses memory fixtures, rejects host I/O/network calls and saves reports
under `.scaffold/baselines/`. The sibling MCP repository owns isolated native
generated-profile acceptance of the exact API/cache/UI helpers. This does not
replace Tracker product installation, actual storage/monitoring integration,
real-library acceptance or capacity measurement; those remain explicitly arranged
follow-up work. Validation belongs to [Unreleased](CHANGELOG.md#unreleased).

## License

AGPL-3.0-or-later. Built with the
[Zotero Plugin Template](https://github.com/windingwind/zotero-plugin-template).
The licences of the packages inside the add-on are in
[THIRD_PARTY_LICENSES.txt](addon/THIRD_PARTY_LICENSES.txt), which the XPI carries.
