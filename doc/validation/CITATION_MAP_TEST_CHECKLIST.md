# Citation Map acceptance checklist

Extracted from [CITATION_CENTER_TEST_CHECKLIST.md](CITATION_CENTER_TEST_CHECKLIST.md) on 2026-11-10.
This document owns the following current behavior or acceptance sections;
extraction changes no implementation or recorded validation outcome.

## Multi-hop Map acceptance

- [ ] Open both Map directions on sparse and dense roots. Year All and Level 1
      are the defaults at the first visit of a star. Recent 3/5/10 hides ordinary old and undated works,
      retains out-of-range planets as muted context, and does not send requests.
      Leave a recent-year Map open across local New Year: the display and
      year-hidden count update without a manual refresh; Year All stays stable.
      Switching to a List cancels the Map's calendar wake-up; returning to the
      recent-year Map schedules it again.
- [ ] Raise Level to 2 and 3: every eligible frontier source reads only the
      current direction once, including shared works; the footer distinguishes
      requested, fully read, pending and unresolved levels. Lower then raise
      Level and verify accepted facts are reused without false completion.
- [ ] Make works of layer 1, 2 and 3 planets, and one found through a planet. Their
      neighbourhoods stay visible at Level 1, with the works that lead to them, without
      moving the star or creating extra year rings. Making one a moon again hides only
      what it alone showed; the other planets stay and no read starts.
- [ ] On a planet of the Citations Map with more than one OpenAlex page, verify
      the footer advances its read/total count, then switches to a separate
      metadata count if needed. Pause must respond during a live read; after
      completion the progress bar and Pause disappear. The Level 1 summary
      counts an unfinished planet instead of claiming zero pending.
- [ ] On a dense paper raise Level to 3: the run stops after 200 requests without an
      error, the footer counts the pending sources and offers Continue, and Continue
      goes on at the same place. Leaving the Map and returning does not go on by itself.
- [ ] Go offline and open a paper that was not read before: the footer counts one unresolved
      source with one Continue, and Refresh Map can be pressed. Online again, either of them
      brings the Map. Do the same with a Refresh that fails: the Map from before stays
      meanwhile. With Year hiding a planet whose read failed, the footer still has Continue.
- [ ] Refresh a Map whose planet is no longer found: it loses its position and
      the footer says how many did. A refresh that fails keeps it.
- [ ] Right-click a work and make it the star: the Map is drawn around it, and
      at its first visit Year is All and Level 1. The former star's Map keeps its
      planets, Year and Level for when it is the star again.
      Switching Map direction uses its own read and no mixed-direction action.
- [ ] Pause during the read of the star and of a planet; verify late replies do not land,
      manual Continue resumes from accepted progress, and navigation pauses
      and restores an automatic frontier without restarting completed sources.
      After a manual Pause, Refresh starts a new root and surviving-branch read;
      Pause during that refresh must still stop it. Switching away before the
      refresh settles must not restart the hidden Map; returning may resume it.
- [ ] Hide a selected work with Year or the graph Filter. Its card explains
      why it is hidden, and Show in Map explicitly restores both filters to
      All without losing selection. A work outside Level names Level instead.
- [ ] Add a new year during expansion and drag a retained node. The node stays
      on its publication-year ring, its chosen angle and camera remain stable,
      and shared descendants still appear only once near a supported parent.
      Lower and raise Level and change overview selection after dragging; the
      hidden node keeps its chosen angle and the loaded-year rings do not jump.
- [ ] Exceed the provisional drawing limit with real data. The labelled
      overview retains the star, the selected work, the planets and their neighbours before
      unrelated works, while reporting shown and all work and line counts; the graph
      remains responsive and the underlying source facts stay available.
      Its node-card "in Map" figures agree with the drawn incident lines.
      Works that many of the drawn ones share are there, and the same graph gives the same
      overview whatever the order of the answers.
      Record paint latency, memory, focus/keyboard and light/dark readability
      before adjusting capacity thresholds.

## Citation & Reference Map acceptance

- [ ] Choose **Citation & Reference Map** in View: the references stand on the left and the
      citing works on the right, in **Orbits** and in **Clusters**, each under its heading with
      its number. The list on the left is the same as in the other views. The two other Maps are as before.
- [ ] The first works of both sides appear before either list is complete. Pause, go to
      another view and return, then Continue: both lists go on where they stopped.
- [ ] Go offline while one list is read: its heading and the footer name the side that failed, the works of
      both sides stay, and one Continue finishes what is left. A paper without a reference list at
      OpenAlex says **unavailable** on the left, one with an empty list has 0.
- [ ] Refresh Map keeps the works of each side until its new list is complete; the numbers
      are called previously loaded meanwhile.
- [ ] The star's lines are orange to the left and blue to the right, with **Static** and with
      **Dynamic**, in both themes, also while another work is selected; without a selection the other lines are neutral.
- [ ] A work in both lists stands on the left with both lines, and its tooltip and card say
      so. A reference newer than the star stays on the left, a citing work older than it on the right.
- [ ] Drag a work across the middle and past the top and the bottom of its half: it stays on its
      side and clear of the year labels. **Years** set to Hide moves no work.
- [ ] Level and Planet are greyed with a tooltip that says why; the planets and the Level of the
      other Maps are still there. **Star** on a card draws this Map around that work.
- [ ] With 40 references and several thousand citing works all references are drawn and
      the footer gives the numbers of both sides.
- [ ] In a narrow window, in fullscreen and with a larger text size of Zotero the headings touch
      neither each other nor the menus in the corner. After Fit View no work covers a year label when
      the graph's area is at least about 520px wide and high, also with the larger text.
- [ ] Tab goes from the star to the references, the shared works and then the works that only cite. When a
      citing work with the focus becomes shared after Refresh Map, it keeps the focus.
- [ ] A screen reader hears when a side fails, and once when both are complete; then the footer shows
      nothing, and the focus stays.
- [ ] In every Map press **Pause** in the footer with the keyboard while it reads: the focus is on
      **Continue**, and Enter there goes on.
- [ ] In every Map go offline, press **Continue** in the footer with the keyboard and let it fail again: the focus
      is still on it. Online again, press it once more: when all is read the focus is on the star,
      or where you went meanwhile.

## Map theme trial acceptance

- [ ] Compare the same sparse/dense graph in both directions and both themes,
      including pale/dark/unknown bodies, small combined-state nodes, selected
      deep nodes, unrelated unread alerts and keyboard focus. Ordinary labels
      and shared badge text should meet the 4.5:1 target in their intended
      active presentation; inspect composed opacity and both animation extremes.
- [ ] Change Zotero manual themes and the physical OS theme in automatic mode,
      with an active pan/drag, multiple windows, hidden-view return and fullscreen.
      Camera, selection/filter, pointer capture and animation phase stay intact.
      No graph/data refresh, popup rebuild or notification occurs for a theme.
- [ ] Switch themes with a long popup card scrolled and an action focused;
      verify scroll position and the actual focused element stay unchanged.
      Check popup scrim/dismissal, native controls and footers separately.
- [ ] Check known-zero/all-unknown graphs, hidden retained selection, context
      roots and filtered few-alert graphs above the scope motion cutoff.
      Count mapping and colour-bar visibility are unchanged; endpoint clearance
      remains screen-sized and follows the current two-ended trimming rule.
- [ ] Check reduced motion and actual system forced colours. State outlines
      remain recognizable; shading/motion and the overridden colour key disappear.
      Verify localized accessible state names and disputed-edge tooltip wording.
- [ ] Check shared local/unread/neutral badge fills across result and popup
      callers without changing read-state opacity or state meanings. Record
      native visual/screen-reader/other-platform observations only when run.
- [ ] Select a non-root node whose incident edge crosses unrelated spheres.
      Its direct citing/referenced neighbours are clear and in front, and all
      incident edges remain above bodies. Unrelated roots/deep nodes and edges
      stay behind with light blur. Switch selected nodes, clear selection and
      return from a filtered/hidden view; order and clarity reconcile correctly.
- [ ] Check short edges between unequal-size bodies, reciprocal edges, zoom
      and node dragging. Both ends clear their own body; arrows retain direction
      and screen size, with no reversed short segment. Crossing strokes cannot
      intercept node click/right-click/drag; evidence hover remains available.
- [ ] Tab/Shift-Tab through nodes and out of the graph after selection changes.
      Focus stays visible and graph traversal remains stable. Compare unread
      breathing before/after selection; no restart flash. Review dense-case
      blur responsiveness on the desktop rather than inferring FPS from tests.
