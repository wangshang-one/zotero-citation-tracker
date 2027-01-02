# Citations Center Zotero 10 test checklist

Use this checklist for the unified Citations Center, native unread indicators,
and background notifications. Automated tests protect state/model rules and
the declarative DOM contract; the visual, native-menu, window-lifecycle, and
real OpenAlex paths below still require a Zotero 10 desktop run.

Do not use a production Zotero profile for destructive import checks. Record
the Zotero version, Zotero Craft build, operating system, display scaling,
theme, language, and OpenAlex credential mode with each run.

- [ ] With a large disposable library, open Citation Center cold and operate
      Zotero's main window while local matching scans. Compare a warm reopen;
      the main window should keep responding and exact DOI/collection matches
      should appear once the scan completes. Repeat during a burst of item
      updates: the index should settle once after the updates stop. Record
      main-window responsiveness and cold/warm times separately from card
      scrolling and paper-switch times. Also check whether sustained item
      updates delay detail display indefinitely and that an overtaken scan's
      provisional matches are corrected after updates stop. Synthetic event-loop
      regressions do not establish desktop frame rate.

## Native typography and scaling

The native regression fixtures cover text roles at 100/125/150% Zotero text
scale, open-before/open-after changes, multiple owned windows, destination
roots, live unread text inheritance, observer disposal, hidden
Map transforms and actual Center focus/manual split retention. See
[Unreleased](../../CHANGELOG.md#unreleased) for executed revision/results; these are
not physical-monitor or macOS acceptance.

- [ ] On Windows and macOS separately, verify default and enlarged interface
      text in overview/per-paper windows, both lists, all Maps and the chooser.
      Include mixed Chinese/Latin, accented names, Greek/math symbols, rich/long
      titles, long paths and unread labels 1, 7, 8, 11, 88 and 99+.
- [ ] Check light/dark and forced colors, Windows 100/125/150/200% display scaling,
      macOS Retina/default/scaled modes and moving windows between monitors.
      Record platform availability; absence is untested scope, not a failure.
- [ ] Change Zotero text size before and after opening two windows; repeat with
      hidden Maps, fullscreen, the list at its floor, narrow window and user split.
      Preserve reading anchor, selection, focus, camera and explicit read state.
      The toolbar goes on to further lines and is never cut; look for vertical glyph clipping,
      footer collisions or inaccessible actions.
- [ ] Exercise late font loading and close/reopen/disable/re-enable, checking for
      stale digits, late callbacks or cumulative listeners. Automated synthetic
      invalidation does not establish every platform's installed font fallback.

Keep the accepted palette. This matrix records remaining visual acceptance, not
new font preferences, bundled fonts, geometry redesign or a blanket release gate.

## Native-indicator contrast trial

The 2026-11-10 trial implements the user's requested selected-foreground and
uniform solid-dot treatment. The user accepts the palette in their current environment,
including ordinary unselected green; see [Unreleased](../../CHANGELOG.md#unreleased).
Keep the current palette. Unchecked combinations below are available for future
verification, not a current defect list, required repair backlog or release gate.
They must not reopen this color task without new evidence or a user request.
The trial replaces
fixed green collection fills on selected rows and the item column's former 35%
status-color mix. Current rendering belongs to the
[product design](../design/PRODUCT_BEHAVIOR_DESIGN.md#citation-status-rendering).

Since 2026-12-28 the icon of a collection carries the mark, in place of a dot, with the signs of the Status column:
[the rules](../design/PRODUCT_BEHAVIOR_DESIGN.md#icons-in-the-collection-tree). The shapes tell the states apart when
selected or in forced colors.

Selected item glyphs inherit the actual native row foreground at full
opacity instead of mixing green into it. Numbers, checkmarks, failure and checking
shapes already distinguish states. Selected collection icons use the same
foreground rule. Normal unread remains green;
no ordinary light-theme contrast measurement is claimed. Inactive
selection must follow its own native text/background rather than forcing white.
Forced colors use system foregrounds and retain the eye of direct monitoring.

The review covers all related surfaces but does not prescribe one hex value for
every role. The words of a state have
[the colours of the window](../design/MAIN_WINDOW_DESIGN.md#4-colour), without a fill. Map node unread glows use their own theme-aware materials. Retain
these meanings; do not globally replace green or recolor graph bodies. Group
future tokens by semantic role and surface (bare glyph, badge fill, selected
foreground), reusing the existing shared presentation/CSS rather than adding a
new theme framework. Arithmetic tests of the values do not cover native tree
markers or composed parent opacity.

- [x] User confirms the current display, including ordinary unselected green,
      is acceptable; retain the palette without further changes.
- [ ] For additional environments, review the icons of the collections, with the eye of a directly
      monitored one; preserve reminder meaning, position and
      monitoring behavior. Scale status SVG viewports with native text and center all content in the column.
- [ ] Measure rendered computed foreground/background and ancestor opacity in
      light/dark themes, active/inactive selection, hover and forced colors.
      Use 4.5:1 for small numbers/text and 3:1 for meaningful graphic boundaries
      as design targets, not a claim of accessibility certification. Inspect
      thin strokes on screen even when color arithmetic passes.
      Existing ordinary collection green `#3fb950` computes to 2.54:1 against
      pure white, and item green `#2ea66a` to 3.10:1. These hypothetical-background
      calculations do not measure the native theme; explicitly include ordinary
      light-theme rows rather than checking selection alone.
- [ ] Exercise collection direct/aggregate scope crossed with unread/current;
      item unread counts 1/5/88/99+, current, checking, failed and unavailable.
      Unavailable icons must retain their existing hover-only behavior.
- [ ] Compare the results of both lists, the selected row of the sidebar, Paper Info,
      the Mark as Read/Unread buttons and the states in a card of the Map;
      scope fixes to demonstrated contrast failures, not unrelated map styling.
- [ ] Extend the foreground-inheritance and state-distinction regressions with
      composed native contrast measurements. Verify focus transfer between both trees,
      custom system selection colors, 100/125/150/200% scaling and theme changes
      in disposable native Zotero fixtures. Record untested platforms explicitly.

The design targets follow W3C guidance on
[non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)
and [visible alternatives to color](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html).

## Test data

Prepare at least four monitored papers:

- one with unread citations and a current exact-result cache;
- one with no unread citations and a current cache;
- one whose canonical citation state exists but whose local cache is absent;
- one in multiple nested collections, including a long collection path.

Also keep one unmonitored regular item with a DOI and one citing work already
present in the target Zotero library.

For coverage-state checks, prepare a patent, an item without a DOI, an item
with a malformed DOI, a valid dissertation DOI, a valid Chinese-journal DOI,
and a DOI that OpenAlex does not currently resolve. Test an actual offline or
server failure separately; it must not be confused with source coverage.

## Entry points and window registry

- [ ] In a single regular item's Zotero Craft submenu, confirm the peer
      labels **Open in Citation List**, **Open in Citation Map**, **Open in
      Reference List** and **Open in Reference Map**, then the unread group,
      the check/refresh and monitoring group, and **Open Citation
      Tracker** last. Either Map entry opens the Center on that
      graph view for a valid DOI without enrolling the item in monitoring;
      missing/invalid DOI disables both with an explanation. Repeated
      invocation reuses the paper's window, and an entry for the other
      direction switches its view in place. Verify network failure feedback
      and that changing/deleting the source during resolution cannot open a
      stale target. The collection menu offers no Map entry.
- [ ] Open Zotero Craft from the global entry. Monitored papers with available
      OpenAlex coverage appear. A current exact cache avoids network requests;
      without it, use the metadata-restoration checks below. Opening alone
      never starts citation discovery.
- [ ] Invoke the global entry again. The same window is focused instead of a
      second window being created.
- [ ] Use **Refresh Citations for This Paper** on a monitored paper.
      The last active Tracker window selects and refreshes that paper, opening
      a window if needed. **Open in Citation List** opens available saved
      results without refreshing, and a read-only list for an unchecked paper.
- [ ] Use **Check Citations for This Paper** on an unmonitored DOI item with
      available coverage. The same window checks the focused paper without
      adding it to monitoring.
- [ ] Trigger new citations from a background check while another application
      has focus. The hosted progress notification reports counts without
      activating Zotero or opening Citations Center. A right click only closes it.
      A click opens its first paper on its unread citations, in front of the other
      application, and does not mark anything read. The paper context menu
      still opens unread results. No-change checks remain silent.
- [ ] Minimize the center, invoke another entry point, and confirm it restores
      and focuses. Close it from the native title bar and confirm the next open
      creates a clean window.
- [ ] With two Tracker windows open, activate each in turn and open a paper
      from Zotero's context menu. Only the last active window changes paper.
- [ ] In either window, Check All checks every monitored paper whichever
      filter is shown.
- [ ] With a new window, then with **All** and **Unread** selected in turn, open a paper from each Zotero menu view and
      the button. A monitored paper with unread citations selects **Unread**, one without selects **All**.
      Keep the result filter. An unread entry for a monitored paper selects both unread filters. Opening without a paper keeps
      the chosen part and starts a new window on All. Delay the counts and see All, then the part once
      the counts arrive. A choice or another opening during the wait takes precedence.
      After an update from 0.24.0 nothing of the former list Recent is left: no button, no
      settings; the papers you monitor and their marks are as before.
- [ ] Stop monitoring a paper with unread citations before clicking its notification.
      Repeat with View n Unread Citations. Neither part is pressed, the list holds
      only the title and Unmonitored, and the read-only results include read citations.
- [ ] In a list of more than 50 papers press All from that state and reopen
      the unmonitored paper before rendering finishes. No rows remain.
- [ ] Filter and scroll in one window, then switch to another and back.
      Each window keeps its own filter and reading position until closed.
- [ ] In either window type, ordinary sidebar clicks switch the current detail
      without opening/activating another window and retain All/Unread. Mark the
      selected paper's last unread citation read, then click a remaining unread
      paper: the current window stays in Unread and shows the clicked paper.
- [ ] Right-click a sidebar paper and choose **Open in New Window**. A separate
      window opens even when that paper already has a window; it inherits the
      sidebar filter. The source selection remains unchanged. Check English and
      Chinese labels and the existing Show in Library/Collection commands.
- [ ] After navigating to another paper, invoke the original Zotero entry
      again. The active window selects the requested paper and updates its title.

## Sidebar, unread state, and native Zotero surfaces

- [ ] In every window the toolbar leads the right pane: List | Map, Citations |
      References | Both, the filters, Paper Info and the read button. The head of the list holds **All**, **Unread** and
      **Check All** in every view, the Maps included. With room for one line both are
      48 high, with one rule below them.
- [ ] Both is greyed over a list and says Map only; every other choice of the switches leads to
      its view with the filters of that view, and a filter chosen before is still chosen.
- [ ] Make the window narrower step by step, in English and Chinese and with larger type: groups of the
      toolbar go on to the next line whole, the actions stay at the end, nothing is cut, and the window
      scrolls sideways only below 480px of content with the list at its floor.
- [ ] **Paper Info** says of a monitored paper, one that is not monitored, one without a DOI
      and a work in no library what there is, without empty lines, and the same in every view. After a change of the DOI it
      has no page, figures or dates of the earlier work until the next lookup. Open it with the
      mouse and with Enter; close it by Escape, a second press, a click outside, Tab and by
      choosing another paper: the focus is where you expect it. In a Map it and the card of a
      node never stand together.
- [ ] In full view of the Map the title of the star stands at the left of the controls, whole under the pointer.
- [ ] **Open in Citation List** and **Open in Reference List** open the
      one Zotero Craft on the named view. With several
      papers selected the four entries that open a paper are disabled and say Select one paper;
      the commands for monitoring still take all of them. The view
      is global (selecting another paper keeps it); the Filter
      and Refresh follow the view (All
      Citations / Unread Citations / In Library / Not in Library against All
      References / In Library / Not in Library / Unresolved; Refresh
      Citations / Refresh References, Continue, Read Again), and
      a Map view shows the menu of its shown works, Year, Level
      and Refresh Map. A remote work opened from a card and an
      unmonitored paper have no row. With a part chosen the footer names them with Unmonitored. They open a read-only Citation
      List: the read-only status sits in the
      footer, no Unread choice, nothing recorded.
- [ ] Open an unmonitored paper from Zotero. Only the title and Unmonitored stand at the head of the list.
      Listen for one announcement. Neither part looks pressed and both counts stay. Press either part:
      its rows return and the footer names the same paper. From the empty list, start monitoring it or
      open a monitored result and check that the part follows the paper. An unmonitored result replaces the title.
- [ ] Sidebar titles wrap to at most two lines; long library paths ellipsize.
      Switching Unread → All with a paper of the list selected scrolls
      its row to the top of the list without reordering (scrolling up shows
      the newer papers). Under Unread a selected paper without unread citations has no row: the
      footer names it with Not among the unread until All is chosen or another paper is
      opened. The right pane keeps the paper all the while. The last row can be scrolled out
      from under the footer; Check All can cover it while it runs. Neither moves the list when it comes or goes,
      also at its very end.
- [ ] Change the DOI of an open monitored paper: its row goes, All and Unread count
      their rows, the footer says that the DOI changed, and the right pane says what to do.
- [ ] The heads of both panes end on one line; the
      toolbar, the results and any footer row share the right pane's left
      edge. The results of the Citation List and the Reference List are built alike: title with
      the count at its end, authors on a line, date · venue on the next, then DOI: and the DOI,
      or the OpenAlex ID for an untitled work without a DOI. Omit empty lines. In a narrow window
      each line wraps independently above the states and actions. The places and each action stand
      below each other in all rows, in both languages.
- [ ] A citing-work card with a DOI shows its normalized DOI after date and venue.
      Prefer the primary OpenAlex venue; if only a best open-access source is
      present, label it as Source. Do not invent a journal when neither source
      is present. Check the same metadata after refresh and paper switching.
- [ ] Right-click an unfiled sidebar paper: **Show in Library** selects it in
      the library root and brings Zotero to the foreground. For a filed paper,
      the flat native menu lists every direct collection path, including an
      explicitly assigned ancestor and descendant, and every path selects the
      requested collection before bringing Zotero forward.
- [ ] A paper with unread citations has their number in green at the end of its first line and
      a bold title, in full also with three digits or more; the others have neither. Marking citations
      read changes the number in place and the Unread view; a screen reader hears the
      number once. Under Unread, marking the selected paper's last
      unread citation read keeps its row in place (reading as read) and the
      count of the part drops; clicking another paper or Unread again releases
      the row. On choosing the next paper, that row becomes selected before
      the read row closes from its bottom edge upward over 300 ms. Try a
      read row in the middle: rows above stay still while rows below rise
      with the shrinking wrapper, with no text rescaling, early fade or scroll
      jump. Trigger a sidebar rerender meanwhile and confirm the wrapper
      remains in place until it is closed.
      Reduced motion skips this. In the right pane the marked card stays under Unread
      Citations, says Read in gray and has Mark as Unread until the
      filter is chosen again. Clicking it restores the cleared alert, count,
      sidebar emphasis and Map mark; a previously read relationship stays read.
- [ ] Mark one citation as read, then as unread, then four different ones in
      quick succession, also while a synchronization runs. Only the clicked
      cards, the counts and the paper's row change: nothing moves, no other
      button turns gray, no card disappears, and "Updating…" does not flash at
      the top left. After the last one the counts are right.
- [ ] Monitored citing works always say their read state, with a dot: green Unread
      before marking, gray Read after marking, green again after reversal.
      Mark as Read and Mark as Unread are as quiet as the other buttons of the row. A read-only citing list
      has no fabricated read state. The library/collection path of a work in any library
      is blue; Not in Library is gray.
- [ ] Every monitored paper shows its My Library/group-library and collection
      location without changing Zotero item metadata, tags, or collection names.
- [ ] The Citation Status column, item context menu, Citations Center sidebar,
      and the icons of the collection tree agree after the same state change.
- [ ] Status presentation uses a green bell with a number for
      unread, a gray outline bell for current, two blue turning arrows while checking, a gray bell with a z
      before the first check, a hover-only sign for unavailable coverage, and an orange circle with an exclamation
      only after an actual failed request. Verify selected-row
      contrast in both themes and at every listed display scale.
- [ ] Patent, missing DOI, invalid DOI, and OpenAlex DOI-miss tooltips explain
      their distinct causes. Patent/missing/invalid states offer no meaningless
      retry; an OpenAlex DOI miss allows explicit retry. A valid dissertation
      or Chinese-journal DOI is attempted normally rather than excluded by type
      or language.
- [ ] Global Monitoring/Unread navigation, paper-specific entry paths, and Check All
      omit unavailable papers without a focused-paper exception.
- [ ] In Library, Not in Library, and any available Zotero location begin at one line in all rows, each with its dot. A long
      location wraps for itself without moving the
      actions, including after an import updates the row in place.
- [ ] A citing work with one destination opens its library root or collection
      directly through **Show in Library** or **Show in Collection**. Multiple
      collection destinations use **Show in Collections…**; mixed library-root
      and collection destinations use **Show in Locations…**. Duplicate DOI
      items at the same destination are selected together.
- [ ] Repeat the location actions while Zotero shows a PDF reader tab and while
      its main window is minimized. The library tab, destination, item
      selection, and foreground window are all correct without a delayed second
      focus or a duplicate Citations Center window.
- [ ] An OpenAlex DOI miss exposes **Recheck Citation Availability**. It performs
      only the identity lookup and keeps Zotero in front. A confirmed miss stays
      outside Citations Center; a transport/API error becomes a failed attempt.
- [ ] When availability succeeds, the native prompt uses **Check Now** and **Not
      Now**. Not Now records supported coverage without fetching citations;
      Check Now opens or focuses Citations Center and runs the selected-paper
      refresh.
- [ ] A monitored collection and those below it have a folder with a blue eye while nothing is new;
      unread citations give them and their valid ancestors a green bell, a failed check an orange
      exclamation mark, and a running one two blue turning arrows. Disabling the plugin, also during a
      check, brings Zotero's icons back at once.
- [ ] Context-menu actions for unread citations open the selected paper in the
      center; Official Page and OpenAlex open only validated public URLs.

## Selected-paper refresh

- [ ] **Refresh Citations** refreshes only the selected paper and leaves the
      current cards visible while its bottom progress footer is active.
- [ ] Selecting a paper whose saved details must be loaded shows the same
      bottom footer (indeterminate, then paging counts) with the paper's title
      in the pane body; Cancel there aborts the load and the footer hides.
- [ ] Paging progress updates without moving the result toolbar or sidebar.
- [ ] Cancel stops the request, hides the footer, and preserves the last valid
      detail/cache/state.
- [ ] Success updates the header timestamps, filters, unread actions, sidebar
      read-state emphasis, Citation Status column, context menu, and the icons of the collection tree.
- [ ] Authentication, rate-limit, offline, malformed-response, and server
      failures remain inside the detail pane with an actionable retry message.
- [ ] Switching papers in either window type during load cancels or ignores
      stale results. A previous paper's result must not replace the new selection.
      Its old writable cards must also disappear before the new detail finishes
      loading, so the sidebar selection cannot label another paper's actions.
- [ ] Queue an Unread/refresh entry request during a slow load, then select
      another paper or change the sidebar filter. The queued request must not
      undo the later navigation. Repeating the entry afterward must still work.
- [ ] Save All in paper A, navigate to B, then invoke A's Unread entry. A's
      left list and right-hand results both use Unread rather than their saved
      filters. Open View n Unread Citations from Zotero into a fresh paper window
      and repeat with that window already open.
- [ ] Refresh A, navigate to B and refresh B before A settles. A's late progress
      and cleanup must not overwrite or hide B's progress. Close a refreshing
      window while another is open: late callbacks must not touch the closed
      view or clear the other window's progress.

## Refresh all

- [ ] **Check All** processes monitored papers with available coverage sequentially;
      selected-paper refresh is disabled while the batch is active.
- [ ] The compact progress overlay remains anchored at the sidebar bottom and
      does not take space from or shift the paper list.
- [ ] Cancel stops future papers, retains already committed successes, and
      restores both refresh controls.
- [ ] Completion updates the affected sidebar papers and native indicators, but
      does not reorder sidebar rows: All and Unread list newest
      publication first, undated papers last, whatever was checked or read.
- [ ] A stopped/unavailable target is skipped safely and cannot prevent later
      monitored papers from being checked.

## Cached and synchronized detail restoration

- [ ] Opening a paper with a current exact cache performs no network request.
- [ ] When the store has the citation list without a current cache, only metadata for
      the exact recorded OpenAlex work IDs is restored; baseline, unread set,
      totals, and last-checked time remain unchanged.
- [ ] Cancellation or restoration failure leaves the store untouched and
      exposes retry without silently starting a full citation discovery check.
- [ ] Pull a change from the linked account while the center is open. The affected paper
      refreshes without closing the window or repainting unrelated rows.
- [ ] Synchronize an unavailable coverage assessment to a second device and
      confirm its item row, context menu, and open Citations Center update after
      apply. Then correct the DOI on one device and confirm the old assessment
      is ignored until a new DOI-bound result converges.

## Titles

- [ ] A paper whose Zotero title contains `<sub>` or `<sup>` shows real
      subscripts and superscripts in the sidebar, Paper Info, the
      results of both lists and the Map's node card, with
      no tags printed as text. Its hover tooltip and the Map's hover text
      show the words without the tags.
- [ ] A citation or reference you hold shows your own copy's title, the
      same one the sidebar shows for it, rather than OpenAlex's flattened
      text. A work you do not hold still shows OpenAlex's.

## Result filters and import feedback

- [ ] Result filters show All Citations, Unread Citations, In Library and
      Not in Library, with no No DOI chip; the dropdown looks pressed
      whenever a choice other than All is active, in every view. Unread
      Citations includes newly discovered and previously unread
      works. In Library includes both target and other libraries; a work
      without a usable DOI appears under All, without a DOI line. Do not
      expect a text-search field.
- [ ] Use more than 50 results. Additional batches load on request; changing a
      filter resets its visible batch without changing citation/read state.
- [ ] In a disposable test library, import a DOI-backed work. The initiating
      button shows Adding, then Finding PDF only when a direct candidate is
      attempted, then navigation. Completion opens no result notification or
      accumulated outcome panel and leaves Citations Center in front.
- [ ] Cancel destination selection: the button becomes usable again and no
      import occurs. With a locked target library, only collection selection
      can change. Closing the originating window cancels its open chooser.
- [ ] Repeat an import for the same DOI and destination while it is running.
      It joins the operation rather than creating a duplicate. An existing
      target-library item offers navigation rather than another import action.
- [ ] Exercise missing/failed PDF retrieval and collection-filing failure.
      Imported metadata remains. A filing error appears inside the originating
      window with a dismiss control and no filing-retry action; no separate
      error window takes focus. Do not require a fixed error string.

## Layout, accessibility, and themes

- [ ] The list, its head and its footer have an inset of 12px and the right pane one of 16px; a scrollbar moves no
      column. Changing list/Map views keeps the insets;
      fullscreen shows the graph alone. The rows of the list reach its edges with a rule below each,
      the selected one tinted over its whole width. Results are rows with a rule below each, too. Long sidebar titles expose the full plain title on hover;
      assistive labels contain no title markup and retain unread information.
      In both themes selection fill, hover and keyboard
      focus remain visible without native button gradients covering them.

- [ ] Citation Status shows a bell on one line with the title, and `1`, `8`, `10`, `88`, `99`, and `99+`
      raised beside it in the list's font. Check that the bells stand in one column with the other signs, no
      wrapping, and that nothing is cut in a narrow column at enlarged text sizes;
      other state icons scale with the row font.
- [ ] Verify checking-only clockwise rotation, stopping after completion and row
      reuse, and static checking under reduced motion. Compare the artwork at
      Windows 100/125/150/200% scale and enlarged text; inspect macOS Retina and
      external displays when available. Record optical weight, clipping and
      multi-row animation smoothness; synthetic geometry is not desktop acceptance.
- [ ] Status icons remain readable on selected rows and in system high-contrast
      mode; unavailable icons still appear only on hover. Long collection names
      leave room for the tree reminder, whose hover text explains its state.

- [ ] Add to Library opens an owned native destination dialog. Its Library and
      Collection menus work by mouse and keyboard. Switching libraries resets
      the collection to Library Root and
      rebuilds its choices; nested collections remain hierarchical and the
      selected full path appears below the selector. Select root, parent and
      leaf targets, including same-named collections under different parents. Repeat with
      an empty library, a locked destination library, and multiple editable libraries.
- [ ] Cancel, Escape, and the title-bar close cancel the destination choice.
      Repeated clicks do not open duplicate choosers. Invalid or deleted
      destinations show an error without importing or closing the chooser.
- [ ] Check the destination dialog in both languages and themes at the listed
      scaling factors, including long collection paths and plugin shutdown.
- [ ] Use **New Collection…** to create a parent, then a child. The official
      dialog opens from the chooser with the correct library/parent; each result
      becomes selected without importing until Add is confirmed. Main-window
      selection stays unchanged. Canceling import keeps the created collections.
- [ ] New Collection sits at the left of the bottom row, with Cancel then Add
      on the right. Library,
      Collection and the current destination path share a left edge, including
      long wrapping paths and a resized dialog.
- [ ] With long first-level and nested menus, confirm neither covers the taskbar
      and the last entry is reachable. Repeat near screen edges, after moving
      the dialog between screens, and with different display scaling/taskbar
      positions. Native menu flipping and scrolling must remain usable.
- [ ] Cancel the child or fail a creation: retain the previous destination;
      retry a failure with the entered draft. While the child/save is active,
      duplicate New/Add actions and library changes do nothing. Other center
      windows remain independent. Close the owner during the child and during
      save; no subsequent import or closed-window UI update may occur.
- [ ] Rename/move the target and reopen the root menu: preserve its ID and show
      its current path. Delete it or remove write permission: require correction.
      Simulate refresh failure after creation: preserve the new collection,
      reopen the menu to recover and verify no duplicate creation.
- [ ] Test missing hierarchical-helper capability with the flat fallback and
      unavailable creation feedback. Check Escape/Enter/arrow navigation in both
      the chooser and official child; child acceptance must not accept Add.
- [ ] Verify actual menu placement and scrolling on Linux/macOS desktops.
      Their CI constraint checks validate the supplied work area, not visible
      native widget bounds; the automated real-screen geometry test runs on Windows.
- [ ] In New Collection, use keyboard selection of a parent with children, then
      a nested parent, leaf and library root; confirm creation at the displayed
      location. Repeat with a mouse-selected parent followed by keyboard input.
      Cancel after changing location: no collection is created and the outer
      destination stays unchanged. Creation still requires a separate Add.
- [ ] Use keyboard navigation in the closed Collection selector to choose a
      parent with children, then Add: the filed target must match both the label
      and full path. Repeat after reopening the menu and with nested/leaf choices;
      a descendant command must not select its ancestor. Native save failures
      must show their actual error message, not an unrelated invalid-target error.

- [ ] Dragging the divider respects the right pane's 480px minimum and the list's
      320px. Where the head has too little room, with long counts or larger type, Check All
      shows its sign alone, with name and tooltip; where that has no room either it stands on a
      second line. Nothing is cut. Press within either edge of the divider: starting
      the drag must not jump. Keyboard arrows work in both directions,
      Home goes to 320px, End to the right limit, and double-click restores the actual pane width to
      the adaptive default with the header visible, including in Map. A narrow
      saved split survives header/count updates, view changes,
      resizing and reopening.
- [ ] Drag to the left edge and beyond: the list stops at 320px and never folds. Only one divider
      line is visible; hovering or dragging highlights it without another sidebar-edge highlight
      or width animation. Move away after release: the line returns to thin grey even if the
      divider retains focus. Tab focus remains visible with a separate outline. Escape
      during a drag restores the width before it.
- [ ] Interrupt a divider drag by leaving the app or switching fullscreen;
      releasing the mouse must stop resizing and restore text selection.
      Subsequent hovering must not move the divider; a new drag must work.
      Cancellation must not save its unfinished width.
- [ ] The overview's divider ratio survives reopening, shrinking and growing.
      Temporary clamping preserves the preferred ratio; double-click restores
      the default. Existing pixel widths migrate without a jump. New paper
      windows use the overview's layout defaults; changing their layouts does
      not overwrite the overview's saved ratio or geometry.
- [ ] The right pane retains its 480px minimum and the list its 320px. Manual width changes do
      not fit the header again. The adaptive default fits All, Unread and Check All with its
      word even when their combined width exceeds 320px. The
      window itself has no minimum: dragged narrower than the layout's current
      minimum, horizontal scrolling reaches the full layout. Buttons and menus of the
      toolbar keep whole one-line labels and go on to the next line; the toolbar never
      widens the view under it. Where its actions leave the place of a result less than a third
      of the row, they go below it.
- [ ] Windows snap layouts (half and quarter screen) tile every Center
      window; none refuses the snap size. The Center scrolls sideways below
      its current layout minimum, and a Map view's canvas and floating node card shrink
      with the pane.
- [ ] In a Map view the left pane is the same paper list as in the List
      views; the right pane is the graph alone, from the toolbar to
      the pane's edges without a frame, and nothing scrolls. The wheel zooms anywhere in
      the frame, and nothing is drawn over the graph but the corner
      controls — no key, no summary line.
- [ ] Clicking a node selects it and colours what it cites orange and
      what cites it blue, with no card and no dimming over the graph.
- [ ] On an unchanged graph, repeated selections, popup open/close and node
      drags keep the existing SVG nodes/edges and keyboard focus. Expansion,
      refresh, filter, library and unread/monitoring changes still update
      geometry, membership and marks; switching away and back redraws any
      suspended graph. Review responsiveness while a background check runs;
      check-status alone must not rebuild the sidebar or disturb its focus.
- [ ] Switching papers or refreshing unchanged data keeps unchanged sidebar
      rows, rendered titles and citation cards in place. Updated title, location, monitoring and unread data appear,
      and reused click/context-menu actions use current paper data. Keyboard
      focus and the citation reading anchor remain usable after updates.
- [ ] Right-clicking a node opens its card over the dimmed graph: title,
      authors, date · venue, DOI, the four figures (Cited by, Cites in Map,
      Cited in Map, Published), the badges and the actions. No native
      context menu appears. Focus a node with Tab and press the
      context-menu key: the same card opens. Star
      makes it the centre. Close it with ✕, with Escape and by
      clicking outside it; each time the node stays selected and its orange
      and blue colouring stays on the graph, and the outside click selects
      nothing else. Right-clicking the same node reopens the card; clicking
      the empty canvas clears the selection. Tab reaches the card's
      controls after it opens, and closing it returns the focus to the node.
- [ ] Focus each Map card action, including the buttons of Position and the
      Continue of Reading, then update the same node: focus follows the corresponding
      enabled action. Removed/disabled actions fall back to the card; container,
      outside and background-window focus are not stolen.
- [ ] Pan and zoom a Map, hide it, resize another view and return; repeat with
      the other direction or paper. Centre and scale remain stable. Zero-size
      and repeated same-size notifications cannot alter zoom; fullscreen and
      explicit Fit still behave correctly.
- [ ] An interrupted read of the star or of another source is named in the
      pane's footer, also while its work is not drawn, and the toolbar has one amber Continue for all of them
      with Refresh Map beside it; in full view Continue stands in the footer. The card of the work has a
      Continue for its own. The list of references has the same form. What had been read when it stopped is in sight.
- [ ] Moving the divider or resizing the window widens the
      frame without moving the graph; the target fits and
      centres the whole graph, the arrows outward show the pane alone in the window, the
      arrows inward or Escape restore the
      layout (Escape closes an open node card first).
- [ ] A pane footer that appears (a progress row, a status, a notice)
      overlays the bottom of its pane and never shrinks the content above
      it; it leaves when empty. In light and dark themes its frosted
      ground blurs what is below, which never shines through sharp, while text/buttons remain sharp.
      Check scrolling and animated Maps with a visible footer for smoothness.
      Unsupported engines or reduced transparency retain an opaque backdrop.
      At the end of a list of results the last row stands clear of a read that runs, and of a condition with an error below it;
      in a Map the legend stands above it, and Pause, a message or the end of a read moves neither the legend nor the works.
- [ ] Open the card of a work over a dense part of a large Map, in the light and the dark theme: the Map below is blurred, also where its
      light moves, and every word is easy to read. The same for Paper Info and the controls over the Map. No ring
      stands around the card; opened with the keys, the ring is on its first button. With Transparency effects off in Windows all
      of them are opaque.
- [ ] The card of a work in none of your libraries has **Add to Library** first; after adding, it shows its place. The
      legend names Unread and In Library only while the Map has such a work, and the colour bar has a number near its middle.
- [ ] In the combined Map the two captions stand at one height below the controls: at the least
      width, with enlarged type and in full view. The years are legible where lines cross them,
      and the captions and the legend where works lie below them.
- [ ] With the keys, press Pause, Cancel, Continue, Retry and ✕ in each footer, and Refresh: the
      ring is always on a control or a work of the same pane, and Enter goes on from there. While
      you work in another part of the window, or in another program, the end of a read moves nothing.
- [ ] Except in **Clusters**, the graph opens as year rings: the paper at the centre, one dashed
      ring per publication year with its label at the top (nearest year
      innermost, Undated outermost), its direct references or citing works
      at their dates' angles within the year where there is room (a lone
      work of July sits at the bottom) and evenly from the top clockwise
      otherwise; Expand on a base node puts the
      branch on its own year's ring as a wedge around that node, drawn
      lighter; dragging a node slides it along its year ring and it stays
      where it was left through Refresh Map and a filter change; dragging
      the centre paper pans the graph, and clicking it still selects it.
- [ ] One menu after View says which works a Map shows: **All Citations**
      (**All References**, **All Works**), **Unread Citations** (not in the Reference Map), **In
      Library**, **Not in Library**, and no buttons beside it. Every entry has its
      number, which follows Level and Year and not the choice; a work without a
      DOI counts under All only. At a window 1,300px wide no control of the row is cut
      off.
- [ ] Choose **In Library** on a Map with some works in your library: only the
      paper and those works stay, each in its place. Zoom, go to All and back:
      each keeps its view, and Fit View under In Library fits the shown works.
      The choice holds for all Maps and in a new window. **Unread Citations** and
      **Not in Library** have the view of All, last for that Map only, and a new
      window shows the last of All and In Library again.
- [ ] A saved work of Level 2 without a line under In Library names in its card the
      works it was reached through. Select a work that is not saved, choose In
      Library and open its card: it says that the work is not in your library, and
      **Show in Map** goes to All. For a saved work that only Year hides it stays
      in In Library.
- [ ] Under **In Library** change an item with a DOI: the shown works stay
      during the check of the library, and a work saved meanwhile appears when
      it ends. Open a window in this scope right after the start of Zotero:
      until the first check ends only the paper is shown and the footer counts
      the works not checked yet. In a Map with works of which none is saved the
      footer says that none was found; for a paper without works it says
      nothing.
- [ ] The layout menu stands first in the corner of every Map, before **Lines**,
      in fullscreen too, and shows the present layout with its symbol; both
      symbols can be read in the light and the dark theme, in the menu and in the
      corner. **Clusters** leaves the rings and their years out and puts works that
      cite each other together; **Orbits** brings the rings back with every work in
      its place. Selection, the shown works, Year and Level stay, the menu keeps the
      keyboard focus, and the choice holds for all Maps and in a new window.
- [ ] In **Clusters** the groups can be told apart at the opening view
      (with 200 works some bodies overlap there; zooming in parts them). Drag a
      work anywhere, switch to Orbits and back, change the shown works, Year and Level, and use Refresh Map: it stays
      where it was left and no other work moves. Zoom in each arrangement and
      scope: each keeps its view. Close the window and open the same Map again: the
      works stand as at the first opening, without the drag.
- [ ] Open a paper that was not read before in **Clusters**: the works may move until its first read ends and never under your
      hand during a drag; a work you dragged stays where you left it. When the
      read ends the whole graph is fitted to the frame, but not if you panned or
      zoomed before. Raising
      Level afterwards adds works and moves none.
- [ ] **Lines** stands after the layout in the corner of every Map, in
      fullscreen too, and in no list. Its menu has the groups Motion, Style and
      Color; Dynamic, Comet, Aurora is the first choice. It stays open after a
      choice and closes by Escape, a click outside or its button. Light Point and Comet
      in either colour send light along the lines from the cited work to the work
      that cites it, behind the bodies, and the lines carry no arrowheads. The tooltip of
      **Lines** states that direction; no sentence stands in the Map.
      Static disables Light Point and Comet and has Arrows; back to Dynamic, the style
      and the colour are those from before. Every choice holds for all Maps and in
      a new window.
- [ ] **Years** stands after **Lines** in the corner of every Map, in fullscreen too, and
      looks like it. **Hide** takes away the years on the rings alone, at once; the rings, the works and
      the view do not move. A change of star, Level, Year, layout or Map and a new window
      follow the choice without a year flashing up. In **Clusters** the menu is greyed and its
      tooltip says that only Orbits has years; back in Orbits the choice is the one from before.
- [ ] With **Static** the arrowheads take the colour, Aurora or Ice, and can be read
      in the light and the dark theme. The lines keep their grey, and a selected
      work's arrows their orange and blue.
- [ ] Select a work: light runs on its own lines only, orange towards it and
      blue away from it; clear the selection and all lines take turns again.
      Drag a node, pan and zoom: no light stands beside its line. Leave the
      window and return: the light rested meanwhile and goes on from there.
      With the system's reduced motion or a high-contrast theme the Map shows
      arrows, the tooltip of **Lines** says why, and light returns when the
      setting is cleared.
- [ ] With **Lines** on **Static**, the arrows on the core paper's own edges
      in a Citation Map leave it and point outward at the works that cite
      it; in a Reference Map they point inward at the core paper from the
      works it cites. An edge between two works that are not the core paper
      points at whichever of them does the citing, the later one.
- [ ] With **Static**, every arrowhead stops just outside the work it points
      at, with the same gap and the same head size on a four-node graph and
      on a fifty-node one, and after zooming right in and right out. No arrow
      floats in open space and no line runs backwards.
- [ ] Edges bow gently and by more on a long edge than a short one. Find
      a node whose ring neighbour sits between it and the core paper: its
      edge to the core does not run through that neighbour, and the
      neighbour's own edge stays separate from it.
- [ ] Every node is a sphere on a canvas following the Zotero theme,
      including automatic and manual light/dark settings. A heavily cited work is both a larger body and
      a hotter one, running dark through red to bright yellow, and the
      colour bar in the frame's bottom-left shows that scale with Cited
      by, 0 and this graph's own highest count. A work whose count is not
      known is a grey body. Open a second paper whose citations are far
      more or far less cited: the bar's top number follows it, and the
      spread of colour is readable in both. Narrowing the filter does not
      move the top.
- [ ] A paper not in your library has no atmosphere; a copy you hold has a
      faint one; one you monitor has a bright one. No node carries a
      centre dot, an outer halo or a star.
- [ ] A new, unread citation of a monitored paper has a narrow amber/gold
      glow close around it. Body and glow breathe visibly, each such work in
      its own time, while the body keeps its colour. If you also hold the
      work, its atmosphere is a separate band clear outside the glow. Turn on
      the system's reduced-motion setting: the breath stops and the glow
      stays. Mark such a citation read from the Citation List and return to
      the Map: the glow is gone. The motion cutoff counts the whole-scope
      unread set, even if filters hide most of its nodes.
- [ ] The star sits at the centre of the year rings with a four-tick reticle; a planet
      has two ticks, left and right, at its own place. No number stands beside them.
      The cool-coloured crisp ticks remain readable outside the outermost glow through
      selection, light/dark themes and zoom. The ticks gently expand and fade
      without a doubled blurred stroke; reduced motion stops it and forced
      colours show a static system-colour reticle. The unread gold glow
      remains a separate cue. Select an unrelated node: the ticks of the star stay
      above overlapping spheres and relationship lines. Drag a planet and confirm its
      ticks follow it.
- [ ] Year labels use readable theme text and a canvas-coloured outline.
      They remain behind bodies at the original ring positions; overlap
      cannot be corrected by moving labels over nodes during theme changes.
- [ ] The least cited works are a visible magenta, not a near-black that
      merges with the sky, and the colour bar's own left end is visible
      too.
- [ ] Clicking a node dims what it does not touch and lights its edges
      orange and blue; no other node's own body changes, and the selected
      body takes a theme-readable contour above sphere shading. Nodes carry no labels and keep their
      size on screen while zooming.

## Shared-work item isolation

- [ ] Under Unread Citations, mark the selected paper's last citation read.
      Both its card and selected sidebar row stay, with unread state cleared and
      counts updated. Rebuild the detail by changing the paper's title; the card
      still stays. Navigate to another paper: the read row leaves Unread, and
      revisiting the first paper does not restore the retained card.
- [ ] Restore an unread ID with no corresponding cached work metadata. Its
      placeholder names the OpenAlex ID and offers OpenAlex and Mark as Read;
      the right unread count agrees with the stored alerts. Mark it read, then
      reverse it on the retained card, and finally mark it read again and
      navigate away; no ghost unread row remains. A complete successful refresh
      that omits an old unread ID removes its alert but preserves seen history;
      partial/failed reads and cache restoration must not clear it.

Use an existing disposable fixture with two distinct Zotero items referring to
the same OpenAlex work. Keep their unread sets different and give them equal
cache timestamps to expose accidental seed-only matching. The menu
Open of a citation has Official Page and OpenAlex; in References it has four more entries.

- [ ] Open each item and confirm details, cache contents and check histories
      belong to that item. Mark a citing work shared with another monitored
      item as read: its existing alerts clear in both windows, while unrelated
      unread works remain. The action explains its scope on hover or through
      its accessible name, without a count; after reading it changes to Mark
      as Unread on the retained card.
- [ ] Check a third monitored item after that action; if it first discovers the
      same citing work now, the new relationship alerts. Confirm another Zotero
      copy of the same monitored work follows the shared read action without
      merging its baseline or cache.
- [ ] After the first item marks that citing work read, discover it for a
      different item. A retained/stale action from the first item does nothing;
      the new alert remains until acted on from that still-unread item.
- [ ] During a delayed check, mark an existing citation read; the eventual result
      preserves that change. Switch items or close the window before another
      delayed result returns; old callbacks cannot replace the new selection.
- [ ] Use isolated fault injection for cache-write or UI-refresh failure after
      a successful state commit. Reopening uses committed read state, does not
      replay the read command and does not present an incomplete refresh as ready.
- [ ] Record response time while marking read, closing the center, switching
      modes and refreshing a large fixture. Do not infer a network-speed promise
      or a passed responsiveness check from a state-only test.

These are carried-forward acceptance cases, not new passed results. The [store protocol](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#sync-protocol) describes how records are shared.

## What only the daily use shows

Points that tests cannot show. They are no item of the plan: the user reports what disturbs them in daily use, and it is
corrected then (the user, 2027-01-02). They accepted for now the moving light in the Maps with its comet as the default,
Clusters, and the surfaces on Mica (2027-01-02). Open since 0.20.1 and the work after it; the pictures of the Map were accepted on 2026-12-26.

- the native dropdowns for View, Filter, Year and Level: the user's look at all four, a
  screen reader, choosing the same entry again by keyboard, and fast switching while a
  read is delayed ([audit](NATIVE_UI_REUSE_AUDIT.md));
- the status symbols and their size
  ([plan](../plans/STATUS_SYMBOL_DESIGN_PLAN.md)); the present size is a starting
  point, not a proven best;
- text size and scaling
  ([checklist](#native-typography-and-scaling)),
  and the status marks and collection icons in forced colours and in each combination of
  scaling and theme (same checklist; untested, not defects);
- the thin scrollbars in Zotero's colours; the inset of the selected row in the left
  list; the balance of the arrows and the camera symbol in the corner of the Map;
- the light and the dark theme for the shared buttons, their focus and their hover;
- the merged window and the Map in it: drag, zoom, Fit View, growing the graph, the
  card of a work, the region's size on a real graph;
- the [Map theme](../plans/MAP_THEME_PLAN.md) and the
  [Map checklist](CITATION_MAP_TEST_CHECKLIST.md): sparse and dense Maps
  at Level 2 and 3, crossing lines of a selected work, core marks, pause, continue,
  refresh and kept views;
- the fold of a read paper in the left Unread list, reversing read and unread on a
  card, and View New Citations in a fresh and in a reused window;
- the divider (shrinking, reset, keyboard, an interrupted drag), folding and reopening,
  maximize and restore, the Map in fullscreen, native menus, focus, large trees of
  import destinations, several monitors
  ([checklist](#layout-accessibility-and-themes),
  [outstanding scenarios](#outstanding-desktop-scenarios));
- switching the plugin off while it still starts, as Zotero itself schedules it: only an
  isolated test of the hooks covers it;
- recovery of the automatic check after a restart, offline, after a rate limit and after
  a corrected key (README, Known limitations).

**Measurements that are missing:** cold and warm opening, scrolling and changing papers,
and a long run of change notices, on a large library that may be thrown away. They come
before any redesign for speed. That the user found it smoother is an impression, not a
measurement. Painting, memory and long use of dense Maps are not measured either: the
drawing budgets, motion limits and data limits are safeguards, not proven capacity.
Completeness and scale of the Map are claimed only after the coverage of the source, the
shared request budget, cancelling and the drawing have been checked.

To see a local update of the same version, restart Zotero completely first.

## Outstanding desktop scenarios

- [ ] Change a selected local paper's DOI with either Map direction open:
      the graph switches to the changed identity, and the other direction no
      longer holds the old graph. An equivalent normalized DOI keeps the read;
      removing the DOI clears the graph. Refresh must never reread the old DOI.
- [ ] While a Map read is loading, switch to a list, another paper or the
      opposite Map direction, then return: the interrupted read resumes from
      retained progress. Repeat the switch; already paused, failed or
      budget-limited reads must still wait for Continue.
- [ ] Pause a loading Map base and an expansion using the footer. Accepted
      nodes and metadata remain; switching away/back must not restart an explicit
      pause. Continue resumes the corresponding operation. A retained old pause
      action cannot stop a new paper or a hidden/disposed pane.
- [ ] Hold a References metadata reply, leave for Citations and both Map
      directions, then return: the reply cannot hydrate the paused list and
      Continue resumes accepted membership. Confirmed imports still finish.
- [ ] Reset References while a read and a render are pending, leaving the
      window's selected key unchanged: content, toolbar and loaded key stay
      empty after late callbacks. Explicit reopening reuses accepted data;
      Continue resumes the unresolved remainder without restarting on open.
- [ ] Retain sidebar new-window, direct-library and collection-location menu
      entries: commands work while active, but do nothing after host closure
      or owner disposal, even when their native DOM nodes remain reachable.
- [ ] Dispose a MapPane in a live document, then invoke a queued resize
      callback: its observer is disconnected, local Escape handler removed and
      no geometry is read. Repeated disposal does nothing, including after a
      session or renderer release failure.
- [ ] Dispose a Map owner in a live document while fullscreen restoration or
      one session release throws: other sessions and renderers still release,
      the Escape listener is removed and repeated disposal does nothing.
- [ ] Retain pane buttons/popup callbacks, dispose their Map/References owner
      while its document stays open, then invoke them: no navigation, index
      refresh or toolbar update occurs. References content and footer are hidden.
- [ ] An empty Unread list, large counts and longer localized labels
      fit their header at default opening/reset; a saved narrow manual split
      remains narrow.

- [ ] Open the center from a non-primary monitor and record actual placement,
      size and clipping. Initial sizing uses the Zotero main window's screen;
      do not assume source-window placement has been validated.
- [ ] In a large collection tree, verify scrolling and keyboard selection in
      the native destination dialog. Separately check the bounded location menu
      for an item with many actual locations; never substitute that menu for
      the full import destination chooser.

## Recording

For each failed item, record exact steps, expected/actual behavior, screenshots,
Zotero error-log excerpts with credentials removed, and whether reopening Zotero
changes the result. Record passed, failed, skipped and not-run scenarios
separately, with environment and build. This document defines checks, not a
record of their completion. Windows UI acceptance requires the applicable
non-sync checks; account and two-device scenarios remain optional and do
not gate release. Repeat platform checks on macOS when hardware is available
before claiming macOS validation. Release procedure is in
[RELEASE_CHECKLIST.md](../RELEASE_CHECKLIST.md).

## Multi-hop Map acceptance

See [Citation Map acceptance checklist](CITATION_MAP_TEST_CHECKLIST.md#multi-hop-map-acceptance).

## Map theme trial acceptance

See [Citation Map acceptance checklist](CITATION_MAP_TEST_CHECKLIST.md#map-theme-trial-acceptance).
