# Citations Center focus design

This document describes current window ownership, import feedback and background
notification behaviour. The original proposals, withdrawn alternatives and
Windows observations are preserved in the
[2026-09-18 review](../archive/CITATION_WINDOW_FOCUS_REVIEW_20260918.md).

## Import destination and feedback

The import destination chooser is a real XUL dialog. `citationDestination.ts`
opens `citationDestination.xhtml` from the clicked button's window with
`chrome,dialog,centerscreen,resizable,dependent=yes`. Native ownership keeps
closing the chooser from activating the Zotero main window instead of its
originating Citations Center. Closing the owner or stopping the plugin cancels
owned chooser windows. Since the user's request of 2026-12-27 the latest switch
waits for the answer. The chosen work and destination stay together through import,
and the result names that work.

The dialog provides editable libraries and their collections, revalidating the
destination on confirmation. Invalid choices keep it open. A locked target
library disables library selection while still allowing collection selection.

Inside this XUL document, Zotero's `createMenuForTarget` builds the hierarchical
collection menu. Roots, parents and leaves are selectable; the chosen full path
is shown below it. Explicit library/collection IDs own the selection, since
nested menu choices cannot use the flat menulist's `selectedItem`. Reopening the
root popup refreshes names and hierarchy. Invalidated selections require a new
choice, never a silent fallback to Library Root. Missing menu-helper capability
uses the original flat native selector. The native helper builds recursively;
hierarchical display does not imply lazy loading or proven speed improvements.

Parent menus route their own native keyboard `command` through the same validated
selection callback as pointer clicks; descendant commands are not reinterpreted
as selecting an ancestor. Rebuilding rebinds the native top-level menulist
selection, while nested destinations remain explicit IDs. Add rejects a mismatch
between the displayed token and the stored destination. Failure messages use the
shared cross-realm reader so native Zotero exceptions retain their actual cause.

Each popup, including nested collection menus, receives a native constraint
rectangle from the chooser's current screen work area, inset by eight CSS pixels.
Gecko can otherwise allow menus to overlap system bars. Native positioning,
flipping and scrolling still own overflow handling. Library and Collection use
the same width and left edge as their labels and the selected path. New Collection
uses the dialog's native `extra2` button at the left of the bottom action row;
Cancel precedes Add on the right, while both retain their native button roles
and Add remains the default confirmation action.

**New Collection…** opens Zotero's `newCollectionDialog.xhtml` as a dependent
child of this chooser. It receives the explicit library and parent, without
using `ZoteroPane.newCollection()` or changing main-window selection. The child
returns inputs; the plugin revalidates permission and parent membership before
`Zotero.Collection.saveTx()`. Zotero's default naming behavior is retained.
Within this owned child, parent-menu keyboard commands invoke the native submenu
entry for that same parent. Root, parent and leaf choices update local selection
tracking and rebind the native flat selector where possible; descendant commands
cannot select an ancestor. The returned library/parent must match that tracked
choice before any save. This adapter uses native menu commands without modifying
Zotero's private dialog controller, global menu helper or hover timing.
During the child/save operation, only this chooser's Add, New Collection and
selectors are disabled. Cancel preserves the previous target; save failure
retains the draft for deliberate retry within this session. Changing targets
clears that draft. Missing creation capability leaves existing-target import
available and reports the limitation.

Successful creation records the new ID before rebuilding the menu, then selects
it. A rendering failure blocks Add and New Collection until a view-only refresh
succeeds; it never repeats the save. The user must still confirm Add. Canceling
or failing a later import does not delete the new collection. Owner closure or
plugin shutdown closes the child; an already-started save may finish, but cannot
update a closed chooser or start an import. No last-destination preference or
background selection synchronization is introduced.

Do not replace this dialog with `nativePopupMenu.ts`: although its popups are
native now that the feature windows are chrome-hosted, it is reserved for
bounded lists of an item's actual locations, not every collection in a library. The
anchored import-menu proposal was withdrawn on 2026-09-18 after the large-library
scrolling failure; its original text remains in the historical review.

`citationWorkActions.ts` reports import progress on the initiating button:
Add to Library, Adding, Finding PDF only when a direct candidate is attempted,
then navigation to the imported item. There is no import-result notification
window or accumulated outcome panel. Failures use a dismissible message placed
where the user is looking through `citationWindowFeedback.ts` (2026-09-23):
inside the card whose action produced it, otherwise in the feedback slot of the
Citations Center pane it concerns (the sidebar slot under the filters for paper
list, filter and batch matters; the detail slot above the selected paper for
its own actions and load failures). The fixed strip along the window edge
remains only for a document that declares no slot. A collection-filing
failure retains the item and offers no filing-retry action.

## Background notifications and deliberate navigation

`citationNotifications.ts` uses a toolkit `ProgressWindow` explicitly hosted by
`Zotero.getMainWindow()`. It reports citation and paper counts and marks no citation
read. A progress notification is still a window mechanism; the contract is that
background work opens no Citations Center or action dialog and activates no application
window.

Only a click of the user on it opens the Citations Center (user decision, 2026-12-26).
The primary button closes the notification and opens the first of its papers that Zotero
still has (not deleted, not in the trash) on its unread citations, with the list on
Unread, like the item menu. Both open Citations in the last active Tracker window.
Without a surviving paper the window shows Unread. A new one begins with the first paper that has unread
citations, if there is one, and an open one may keep the paper it shows. It acts once for
each notification, and an opening that fails is only logged.
Any other button closes it, and after 8 seconds it goes by itself. Its line says what the
click does, stands in one row, and the pointer over it is a hand. The other notifications
of the plugin have no action and no hand. Zotero closes the window at `mouseup`, before
there is a `click`, so `createNotification` listens to that.

Every notification goes through `createNotification` (`src/utils/notification.ts`),
which also gives the window its look: the background and text colours of Zotero's
theme, light and dark, and the plugin's icon at the title. Zotero lets its progress
window draw its own title bar (`customtitlebar`); on Windows a window without one then
keeps an 8 px frame outside of what it draws, which showed as white strips. The
notification therefore takes that attribute away.

The surface is a rounded rectangle with the corners and the edge of the Map's card
(user decision, 2026-12-26). On Windows and macOS the root is transparent, so that the
desktop shows outside of the corners; on Linux that needs a compositor, and the window
fills the corners there, outside of the round edge. Windows also draws a square line around such a window, which
`hidechrome` on the root takes away.

Unread citations remain reachable through the status column, collection
reminders and paper context menu. Notifications exclude targets already covered
by the active center's viewport. Normal no-change checks are silent.

Explicit Show in Library/Collection actions use `zoteroItemNavigator.ts` to
select the requested destination and bring Zotero forward. This user-requested
navigation is distinct from import completion or a background notification.

## Citations Center ownership and geometry

Since the user's request of 2026-12-27 the last active Tracker window comes
forward and restores if minimized. A refused focus still leaves the request
there. A starting window counts immediately. A failed start releases its ID
and reports the cause. The [main window](MAIN_WINDOW_DESIGN.md#11-narrow-windows)
opens through the chrome host on the Zotero main window's screen.

Do not use permanent always-on-top settings, recurring focus calls or delayed
focus restoration to compensate for incorrect ownership.

## Verification and remaining checks

The historical review records two Windows focus acceptances on 2026-09-18:
import completion retained Citations Center focus, and background checking did
not raise a window over another application. The import result includes timed
observations; the background result is a user observation, not equivalent
instrumented evidence. These are historical results, not a new validation run.

The [Citations Center checklist](../validation/CITATION_CENTER_TEST_CHECKLIST.md) owns repeatable
manual scenarios. Multi-monitor placement and large-collection keyboard/menu
reachability remain unverified and are separate from those two focus results.
Native destination-dialog tests and notification presentation tests exercise
mechanisms, but do not establish foreground behaviour on a real desktop.
