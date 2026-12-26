# Citations Center Zotero 10 test checklist

Use this checklist for the unified Citations Center, native unread indicators,
and background notifications. Automated tests protect state/model rules and
the declarative DOM contract; the visual, native-menu, window-lifecycle, and
real OpenAlex paths below still require a Zotero 10 desktop run.

Do not use a production Zotero profile for destructive import checks. Record
the Zotero version, Citation Tracker build, operating system, display scaling,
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
      hidden Maps, fullscreen, collapsed sidebar, narrow window and user split.
      Preserve reading anchor, selection, focus, camera and explicit read state.
      Toolbar clipping remains intentional; look for vertical glyph clipping,
      badge/footer collisions or inaccessible actions rather than forcing wrap.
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

Keep Zotero's selection background and the direct-monitoring outer ring. Green
currently signals unread citations, not monitoring alone. Both unread and current use the same solid 6px inner mark;
the separated outer ring continues to mean direct collection monitoring.
The user explicitly accepts identical unread/current dots when selected or in
forced colors. Do not restore hollow centers to distinguish those states.

Selected item glyphs inherit the actual native row foreground at full
opacity instead of mixing green into it. Numbers, checkmarks, failure and checking
shapes already distinguish states. Selected collection marks use the same
foreground rule with uniform solid centers. Normal unread remains green;
no ordinary light-theme contrast measurement is claimed. Inactive
selection must follow its own native text/background rather than forcing white.
Forced colors use system foregrounds and retain the direct-monitoring outer ring.

The review covers all related surfaces but does not prescribe one hex value for
every role. Citation cards use dark green `#287e4f` fills and white text for Unread
and Mark as Read; shared membership badges and Map state badges carry other
meanings. Map node unread glows use their own theme-aware materials. Retain
these meanings; do not globally replace green or recolor graph bodies. Group
future tokens by semantic role and surface (bare glyph, badge fill, selected
foreground), reusing the existing shared presentation/CSS rather than adding a
new theme framework. Shared badge arithmetic tests do not cover native tree
markers or composed parent opacity.

- [x] User confirms the current display, including ordinary unselected green,
      is acceptable; retain the palette without further changes.
- [ ] For additional environments, review solid centers with and without the direct
      outer ring; preserve reminder meaning, position and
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
- [ ] Compare citation/reference cards, selected Center sidebar/paper block,
      read-state dimming, Mark as Read/Unread buttons and Map node-card badges;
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

- [ ] In a single regular item's Citation Tracker submenu, confirm the peer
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
- [ ] Open Zotero Citation Tracker from the global entry. Monitored papers with available
      OpenAlex coverage appear. A current exact cache avoids network requests;
      without it, use the metadata-restoration checks below. Opening alone
      never starts citation discovery.
- [ ] Invoke the global entry again. The same window is focused instead of a
      second window being created.
- [ ] Use **Refresh Citations for This Paper** on a monitored paper. Its own
      window opens or activates and refreshes that paper; the overview is not
      retargeted. **Open in Citation List** opens available saved
      results without refreshing, and a read-only list for an unchecked paper.
- [ ] Use **Check Citations for This Paper** on an unmonitored DOI item with
      available coverage. Its paper window checks the focused paper without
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
- [ ] Open a paper's own window from the Zotero paper context menu while the
      overview is open. Both stay open: windows are keyed as `overview` and
      `paper:<library>:<itemKey>`, so they are peers rather than replacements.
- [ ] Confirm a paper window offers Check All like the overview (2026-09-23)
      and that it checks every monitored paper whichever filter is shown.
- [ ] **Recent** lists viewed papers newest first, an ordinary window opens on Recent
      when the history has entries and on All when it is empty, a paper viewed
      this session joins Recent without reordering the rest, and the
      `recentPapersLimit` / `recentPapersDays` preferences bound the list.
- [ ] Filter and scroll in a paper window, switch away, and invoke its entry
      again while it remains open. Its filter and reading position remain
      independent of the overview. Closing it ends that reading session;
      do not require closed-window reading-state persistence.
- [ ] In either window type, ordinary sidebar clicks switch the current detail
      without opening/activating another window and retain Monitored/Unread. Mark the
      selected paper's last unread citation read, then click a remaining unread
      paper: the current window stays in Unread and shows the clicked paper.
- [ ] Right-click a sidebar paper and choose **Open in New Window**. A separate
      window opens even when that paper already has a window; it inherits the
      sidebar filter. The source selection remains unchanged. Check English and
      Chinese labels and the existing Show in Library/Collection commands.
- [ ] After navigating a paper entry's window to another paper, invoke the
      original Zotero entry again: its window selects the requested paper and
      updates its title without creating another standard-entry window.

## Sidebar, unread state, and native Zotero surfaces

- [ ] In every window the **View** dropdown leads the right pane's button
      row, before Filter; the left pane's header row holds **Recent**,
      **Monitoring**, **Unread** and **Check All** under the Citations
      views and **Recent** alone under the References views; both rows stay one line
      and clip at their end when resized, and View stays usable while the
      left pane is collapsed.
- [ ] **Open in Citation List** and **Open in Reference List** open the
      one Citation Tracker on the named view; with several
      papers selected they all join Recent and the first opens. The View
      dropdown switches the right pane for the selected paper and the view
      is global (selecting another paper keeps it); the Filter, Show in
      Collection / Library and Refresh buttons follow the view (All
      Citations / Unread Citations / In Library / Not in Library against All
      References / In Library / Not in Library / Unresolved; Refresh
      Citations / Refresh References, Continue / Retry, Reload Source), and
      a Map view shows the menu of its shown works, Year, Level,
      Show in Collection / Library and Refresh Map. The paper block below the row shows the same title,
      date · venue line, DOI and (for a monitored paper) monitoring dates in
      both views, so a view
      switch does not redraw it. A remote work opened from a card and an
      unmonitored paper appear under Recent and open a read-only Citation
      List: the block keeps to title and DOI, the read-only status sits in the
      footer, no Unread choice, nothing recorded.
- [ ] Sidebar titles wrap to at most two lines; long library paths ellipsize.
      Switching Recent → Monitoring with a monitored paper selected scrolls
      its row to the top of the list without reordering (scrolling up shows
      the newer papers); with an unmonitored or remote paper selected the
      full list shows, the left footer briefly says the paper is not
      monitored, and the right pane keeps it.
- [ ] The first sidebar row and the paper block start on one line; the
      button row, the cards and any footer row share the right pane's left
      edge; the block shows title, date · venue, DOI, then Monitoring since
      and Last checked on separate lines; the block-to-card and card-to-card
      spacing and the lines inside a card look the same in the Citation
      List and the Reference List.
- [ ] A citing-work card with a DOI shows its normalized DOI beneath the date.
      Prefer the primary OpenAlex venue; if only a best open-access source is
      present, label it as Source. Do not invent a journal when neither source
      is present. Check the same metadata after refresh and paper switching.
- [ ] Right-click an unfiled sidebar paper: **Show in Library** selects it in
      the library root and brings Zotero to the foreground. For a filed paper,
      the flat native menu lists every direct collection path, including an
      explicitly assigned ancestor and descendant, and every path selects the
      requested collection before bringing Zotero forward.
- [ ] Sidebar papers never show numeric unread badges. Unread papers retain
      normal emphasis; read, unselected papers are subdued. Marking citations
      read updates this emphasis and the Unread view; accessible labels retain
      the unread count. Under Unread, marking the selected paper's last
      unread citation read keeps its row in place (reading as read) and the
      chip count drops; clicking another paper or the Unread chip releases
      the row. On choosing the next paper, that row becomes selected before
      the read row closes from its bottom edge upward over 300 ms. Try a
      read row in the middle: rows above stay still while rows below rise
      with the shrinking wrapper, with no text rescaling, early fade or scroll
      jump. Trigger a sidebar rerender during the fold and confirm the wrapper
      remains in place until the fold ends.
      Reduced motion skips the fold. In the right pane the marked card stays under Unread
      Citations with a gray Read badge and Mark as Unread available until the
      filter is chosen again. Clicking it restores the cleared alert, count,
      sidebar emphasis and Map mark; a previously read relationship stays read.
- [ ] Mark one citation as read, then as unread, then four different ones in
      quick succession, also while a synchronization runs. Only the clicked
      cards, the counts and the paper's row change: nothing moves, no other
      button turns gray, no card disappears, and "Updating…" does not flash at
      the top left. After the last one the counts are right.
- [ ] Monitored citing cards always have one read-state badge: green Unread
      before marking, gray Read after marking, green again after reversal.
      Mark as Read and Mark as Unread are as quiet as OpenAlex. A read-only citing list
      has no fabricated read state. In Library and In Another Library badges
      are blue with a visible library/collection path; Not in Library is gray.
- [ ] Every monitored paper shows its My Library/group-library and collection
      location without changing Zotero item metadata, tags, or collection names.
- [ ] The Citation Status column, item context menu, Citations Center sidebar,
      and native collection-tree dots agree after the same state change.
- [ ] Status presentation uses green native text for
      unread, neutral check for current, blue rotating open arrow while checking, dash
      before the first check, hover-only rising circle slash for unavailable coverage, and orange exclamation
      only after an actual failed request. Verify selected-row
      contrast in both themes and at every listed display scale.
- [ ] Patent, missing DOI, invalid DOI, and OpenAlex DOI-miss tooltips explain
      their distinct causes. Patent/missing/invalid states offer no meaningless
      retry; an OpenAlex DOI miss allows explicit retry. A valid dissertation
      or Chinese-journal DOI is attempted normally rather than excluded by type
      or language.
- [ ] Global Monitoring/Unread navigation, paper-specific entry paths, and Check All
      omit unavailable papers without a focused-paper exception.
- [ ] In Library, Not in Library, and any available Zotero location use the same
      single status row and vertical alignment. The badge never shrinks; a long
      location ellipsizes in the remaining width without wrapping or moving the
      card actions, including after an import updates the card in place.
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
- [ ] A monitored collection path with no unread citations has the quiet dot;
      unread citations switch it and its valid ancestors to the active color.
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
      read-state emphasis, Citation Status column, context menu, and collection-tree dots.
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
      does not reorder sidebar rows: Monitoring and Unread list newest
      publication first, undated papers last, whatever was checked or read.
- [ ] A stopped/unavailable target is skipped safely and cannot prevent later
      monitored papers from being checked.

## Cached and synchronized detail restoration

- [ ] Opening a paper with a current exact cache performs no network request.
- [ ] When canonical v2 state exists without a current cache, only metadata for
      the exact recorded OpenAlex work IDs is restored; baseline, unread set,
      totals, and last-checked time remain unchanged.
- [ ] Cancellation or restoration failure leaves canonical state untouched and
      exposes retry without silently starting a full citation discovery check.
- [ ] Apply a hosted-state update while the center is open. The affected paper
      refreshes without closing the window or repainting unrelated rows.
- [ ] Synchronize an unavailable coverage assessment to a second device and
      confirm its item row, context menu, and open Citations Center update after
      apply. Then correct the DOI on one device and confirm the old assessment
      is ignored until a new DOI-bound result converges.

## Titles

- [ ] A paper whose Zotero title contains `<sub>` or `<sup>` shows real
      subscripts and superscripts in the sidebar, the paper block, the
      Citations cards, the References cards and the Map's node card, with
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
      without a usable DOI appears under All with its No DOI badge. Do not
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

- [ ] Both panes use the same 14px horizontal base inset and symmetric native
      scrollbar reservation. The collapse toggle aligns with paper cards
      before and after list overflow. Changing list/Map views keeps the inset;
      folding still produces the 36px strip and fullscreen the graph alone.
      Sidebar and result cards use the same 8px spacing between cards.
      At the end of each list the last card has no extra margin, leaving 14px
      bottom padding. Long sidebar titles expose the full plain title on hover;
      assistive labels contain no title markup and retain unread information.
      In both themes, idle sidebar cards have transparent fill and the same
      subtle outline/corners as results; selection fill, hover and keyboard
      focus remain visible without native button gradients covering them.

- [ ] Citation Status unread counts `1`, `8`, `10`, `88`, `99`, and `99+` keep
      inherited list typography with weight 600 and no surrounding ring. Check
      centering, no wrapping and narrow-column clearance at enlarged text sizes;
      other state icons scale with the row font, with a circle only for unavailable.
- [ ] Verify checking-only clockwise rotation, stopping after completion and row
      reuse, and static checking under reduced motion. Compare 1em artwork at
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

- [ ] Dragging the divider respects the right pane's 620px minimum without
      imposing a fixed expanded minimum on the sidebar. Widen then drag below
      320px and the header's width: filters clip and the chosen narrow width
      stays after release. Press within either edge of the divider: starting
      the drag must not jump. Keyboard arrows work in both directions,
      Home folds, End expands, and double-click restores the actual pane width to
      the adaptive default with the header visible, including in Map. A narrow
      saved split survives header/count updates, collapse/restore, view changes,
      resizing and reopening.
- [ ] Drag to 60px or less: a 36px strip with its expand toggle previews folding,
      with the divider retained. Only one divider line is visible, including
      during preview and after release; hovering or dragging highlights that
      same line without another sidebar-edge highlight or width animation.
      Move away after release: the line returns to thin grey even if the
      divider retains focus. Tab focus remains visible with a separate outline.
      Drag back to 84px or more to cancel the preview;
      movement between thresholds must not flicker. Release to commit folding;
      use the retained divider to drag right and expand. Folding keeps the
      earlier expanded ratio, and Escape during either direction restores the
      pre-drag layout. Double-click while folded expands to the default.
- [ ] Interrupt a divider drag by leaving the app or switching fullscreen;
      releasing the mouse must stop resizing and restore text selection.
      Subsequent hovering must not move the divider; a new drag must work.
      Cancellation must not save its unfinished width or folding state.
- [ ] The overview's divider ratio survives reopening, shrinking and growing.
      Temporary clamping preserves the preferred ratio; double-click restores
      the default. Existing pixel widths migrate without a jump. New paper
      windows use the overview's layout defaults; changing their layouts does
      not overwrite the overview's saved ratio or geometry.
- [ ] The right pane retains its 620px minimum; the sidebar has no fixed
      expanded minimum. Manual width changes do not fit the header again.
      The adaptive default fits Recent, Monitoring, Unread, Check All and the
      toggle even when their combined width exceeds 320px. At the default width the row is
      complete and the toggle visible. The
      window itself has no minimum: dragged narrower than the layout's current
      minimum, horizontal scrolling reaches the full layout. Toolbar rows never
      wrap: buttons keep one-line labels, in the right pane the menus shorten
      first, and a row that still does not fit is clipped at its end; it never
      widens the view under it. List rows and card actions still wrap.
- [ ] Windows snap layouts (half and quarter screen) tile every Center
      window; none refuses the snap size. The Center scrolls sideways below
      its current layout minimum, and a Map view's canvas and floating node card shrink
      with the pane.
- [ ] The left pane collapses to its toggle strip and expands again (divider
      still draggable, expanded split ratio kept). The state is not remembered across windows
      or restarts.
- [ ] In a Map view the left pane is the same paper list as in the List
      views; the right pane is the graph alone, from the button row to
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
      rows, rendered titles and citation cards in place. Recent still reorders
      correctly; updated title, location, monitoring and unread data appear,
      and reused click/context-menu actions use current paper data. Keyboard
      focus and the citation reading anchor remain usable after updates.
- [ ] Right-clicking a node opens its card over the dimmed graph: title,
      authors, date · venue, DOI, the four figures (Cited By, Cites in Map,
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
- [ ] An interrupted read of the star or of another source is counted in the
      pane's footer with one Continue for all of them, also while its work is not
      drawn; the card of the work has a Continue for its own.
- [ ] Collapsing the left pane or resizing the window widens the
      frame without moving the graph; the ring-with-a-dot button fits and
      centres the whole graph, the single square (the window's maximize
      glyph) shows the pane alone in the window, the
      two overlapping squares (the restore glyph) or Escape restore the
      layout (Escape closes an open node card first).
- [ ] A pane footer that appears (a progress row, a status, a notice)
      overlays the bottom of its pane and never shrinks the content above
      it; it leaves when empty. In light and dark themes its nearly
      opaque ground hides what is below while text/buttons remain sharp.
      Check scrolling and animated Maps with a visible footer for smoothness.
      Unsupported engines or reduced transparency retain an opaque backdrop.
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
      that cites it, behind the bodies, and the lines carry no arrowheads. While at
      least one line is drawn, a sentence above the colour bar states that
      direction; it is absent in an empty or loading Map and with **Static**.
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
      counts updated. Rebuild the detail by updating the paper's header; the card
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
cache timestamps to expose accidental seed-only matching. Citing-work
cards have no More… menu; References cards retain their own menu.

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

These are carried-forward acceptance cases, not new passed results. Real-device
mapping/recovery is covered by
[the cross-device checklist](CROSS_DEVICE_SYNC_TEST_CHECKLIST.md#shared-work-item-isolation).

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
- [ ] Empty Recent/Unread lists with large counts or longer localized labels
      fit their header at default opening/reset; a saved narrow manual split
      remains narrow and a folded strip stays folded.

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
non-sync checks; hosted-state and two-device scenarios remain optional and do
not gate release. Repeat platform checks on macOS when hardware is available
before claiming macOS validation. Release procedure is in
[RELEASE_CHECKLIST.md](../RELEASE_CHECKLIST.md).

## Multi-hop Map acceptance

See [Citation Map acceptance checklist](CITATION_MAP_TEST_CHECKLIST.md#multi-hop-map-acceptance).

## Map theme trial acceptance

See [Citation Map acceptance checklist](CITATION_MAP_TEST_CHECKLIST.md#map-theme-trial-acceptance).
