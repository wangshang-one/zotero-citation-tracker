# Citation Map acceptance checklist

Extracted from [CITATION_CENTER_TEST_CHECKLIST.md](CITATION_CENTER_TEST_CHECKLIST.md) on 2026-11-10.
This document owns the following current behavior or acceptance sections;
extraction changes no implementation or recorded validation outcome.

## Multi-hop Map acceptance

- [ ] Open both Map directions on sparse and dense roots. Year All and Level 1
      are the defaults. Recent 3/5/10 hides ordinary old and undated works,
      retains out-of-range cores as muted context, and does not send requests.
      Leave a recent-year Map open across local New Year: the display and
      year-hidden count update without a manual refresh; Year All stays stable.
      Switching to a List cancels the Map's calendar wake-up; returning to the
      recent-year Map schedules it again.
- [ ] Raise Level to 2 and 3: every eligible frontier source reads only the
      current direction once, including shared works; the footer distinguishes
      requested, fully read, pending and unresolved levels. Lower then raise
      Level and verify accepted facts are reused without false completion.
- [ ] Promote a direct B to Second Core and a work admitted through B to
      Third Core. Their branches remain visible at Level 1 without moving the
      First Core or creating extra year rings. Removing Third then Second Core
      hides only their exceptions, retaining facts still required by Level.
- [ ] On a promoted Citations branch with more than one OpenAlex page, verify
      the footer advances its read/total count, then switches to a separate
      metadata count if needed. Pause must respond during a live read; after
      completion the progress bar and Pause disappear. The Level 1 summary
      counts an unfinished promoted source instead of claiming zero pending.
- [ ] Right-click a work and set it as First Core: the old root loses its
      centre, the ring layout recentres on the new root, and Year/Level reset.
      Switching Map direction uses its own read and no mixed-direction action.
- [ ] Pause mid-base and mid-promoted branch; verify late replies do not land,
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
      overview retains the root, cores, selected neighborhood and its incident
      lines before unrelated lines, while reporting omitted work/edge counts; the graph
      remains responsive and the underlying source facts stay available.
      Its node-card "in Map" figures agree with the drawn incident lines.
      With several years and same-year expansion parents, the remaining 200
      slots represent multiple years and branches regardless of source order.
      Every shown second-hop work retains its visible first-hop parent and
      connecting line. A selected hub with more than 200 neighbors represents
      multiple years and keeps the same sample when edge order reverses.
      Record paint latency, memory, focus/keyboard and light/dark readability
      before adjusting capacity thresholds.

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
