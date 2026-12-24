# Citations & References Center merge plan

> **Record, not instruction.** This plan was carried out in full on
> 2026-09-23 (stages 1–5 and the closing review; validation is in
> [the changelog](../../CHANGELOG.md#unreleased)). For current behaviour read
> [the product design](../design/CITATION_CENTER_DESIGN.md#citation-tracker).
> The open questions below were resolved as proposed: one history for every
> window, and no Opened chip.

On 2026-09-23 the user decided to merge Citations Center and References
Center into one window, **Citations & References Center**, the way the two
Map windows became one Citations & References Map: one left paper list, one
right pane whose view switches between citations and references, one set of
footers for every transient message. Maintaining two windows with the same
cards, badges, dividers, collapse toggles and progress footers had become the
cost the user wanted to stop paying. This plan owns the decided design, the
stage order and the completion criteria. Engineering status belongs in
[the handoff](../../CODEX_HANDOFF.md); implemented behaviour, once a stage
lands, belongs in [the product design](../design/PRODUCT_BEHAVIOR_DESIGN.md).

## What the two windows really differ in

- **Left list source.** Citations Center lists monitored papers with unread
  counts and a batch Refresh All; References Center lists any paper viewed
  there, including remote works with an OpenAlex identity and no local item.
- **Right-pane data.** The citing list is monitoring state: a refresh writes
  baselines and unread records. The reference list is read-only exploration
  through the relationship service cache and never enrols anything.
- Everything else already overlaps: cards, badges, location menus, the import
  workflow, the shared stylesheet, the divider and remembered ratio, the
  collapse toggle, progress footers and the three-window navigation row.

## Decided design

### Window

One window titled **Citations & References Center** (fixed localized title,
matching the Map). The overview window and independent paper windows keep
their distinction; the sidebar exists in both; Open in New Window stays on
the left list's context menu. No window minimum size; the host scrolls
sideways below the layout minimum, as today.

### Left pane

- Header row, fixed at the top, same height as the right pane's button row:
  **Recent**, **Monitored**, **Unread**, **Refresh All**, then the collapse
  toggle at the right end. Chips show counts.
- Recent is the one persisted viewing history (the two existing histories are
  merged at first run), ordered by last viewed, regardless of whether the
  paper is monitored or which view was open. Monitored and Unread keep the
  present unread-first, last-checked ordering. Remote works appear only under
  Recent.
- The list scrolls below the header; the left footer sits at the pane bottom.
- The divider, default width formula and remembered ratio are the ones both
  Centers share today.

### Right pane

The button row is fixed at the top, same height and style as the left header,
with dropdowns drawn like the Map's (choice on the left, chevron at the
button's right edge):

1. **View**: Citations View / References View.
2. **Filter**, whose choices follow the view: Citations View offers All
   Citations, Unread, In Library, Not in Library; References View offers All
   References, In Library, Not in Library. The button shows the current choice
   with its count.
3. **Map**: Open in Citations Map or Open in References Map, following the
   view.
4. **Refresh**: Refresh Citations or Refresh References, following the view.
   While a read runs the button is disabled; the control that stops the read
   lives in the footer (below). After a paused References read the button
   reads Continue / Retry; after an identity change, Reload Source.

Mark All as Read is removed, with no batch replacement; unread clears per card
as today. Below the button row everything scrolls as one surface:

- the selected paper's information block first, highlighted with the same
  Highlight treatment as the selected left row: title, DOI, monitoring since
  and last checked for a monitored paper, retrieval time in References View,
  and the paper's **Show in Collection / Library** location button (moved
  here from the old header row because it belongs to the paper, not to a
  view);
- then the card list for the current view.

Each paper remembers its view, filter and reading position for the window
session; an entry that names a direction overrides the remembered view.

### Citations View for an unmonitored paper

A paper opened from References Center entry points, or a remote work, is
often not monitored. Its Citations View is a **read-only list** of citing
works read through the relationship service exactly as the Map's Citations
mode reads them: no baseline write, no unread state, the Unread filter choice
hidden, the information block saying the paper is not monitored, and Refresh
Citations re-reading through the same read-only path. Enrolling in monitoring
stays where it is today (the item context menu and monitoring settings);
this window never enrols.

### Footers: the one place for transient information

Each pane ends in one fixed footer with the same anatomy, hidden entirely
when empty:

1. **Progress row** — bar, text and the control that stops the run: Cancel
   for a citation check or a Refresh All batch (discarding the run), Pause
   for a reference read (keeping accepted facts). Only while a run is active.
2. **Status rows** — conditions that persist, shown without a dismiss control
   while they hold: reading paused with n unresolved, partial metadata, not
   monitored (read-only), source unavailable, DOI changed, library index
   scanning.
3. **Message rows** — one-off results and failures with a × dismiss and an
   optional action; at most three are kept (the oldest drops) and the footer
   has a maximum height with inner scrolling, so it can never grow into the
   pane.

The left footer carries list-level matters only: Refresh All progress and
failure counts, the library index scan, the "current paper is hidden by the
Unread filter" notice with its Show All action, and failures of actions
started from the left list's context menu. The right footer carries the
selected paper's and the current view's matters: the read's progress, read
failures, paused/partial/read-only status, import outcomes and failures, and
card-action failures. Every message names its subject (the paper title, the
work title, or the batch counts), so position and wording together say where
it came from. A card-action message offers a **Show** action that scrolls
that card into view. Cards themselves carry no inline messages.

This footer contract supersedes the 2026-09-23 in-place feedback placement
(card and pane slots) once the stage that implements it lands; until then the
current placement stands. The Map adopts the same footer for its notices and
action errors in the same stage so all three windows agree; its More
Information panel stays, being on-demand detail rather than a notice.

### Entry points keep their meaning

The item context menu keeps both **Open in Citations Center** and **Open in
References Center**; both open the one window, on the named view. Map's
return buttons, the card More menu's View This Work's References / Citations
entries, the new-citations notification (Citations View with the Unread
filter) and cross-window reveal requests all carry the view as a parameter.

## Boundaries for every stage

- Monitoring data, canonical sync state, result caches and baselines are
  untouched; read-only paths never write them.
- Element IDs and `data-*` hooks of the Citations Center detail stay stable
  wherever the merged window renders the same thing, so the existing native
  fixtures keep applying; a stage's notes must list every fixture it changes
  and why.
- Each stage lands separately with the full isolated suite, the native
  relationship suite and a production build.
- No new remembered preference beyond the merged history and the existing
  shared split ratio.

## Hosting decision

Decided while starting stage 1 (2026-09-23): the merged window is hosted by
the existing Citations Center controller (`resultsDialog.ts` with its chrome
host, sidebar, divider, collapse, registry and reveal machinery), into which
the References pane is embedded as a component. Rewriting the 2600-line
closure controller into a class would be the largest and riskiest step of
the merge while adding nothing the user sees; its selection, refresh,
reveal and queued-intent behaviour is what the native fixtures validate.
Stage 3 therefore restructures the Citations detail inside that controller
rather than extracting it into a separate component, and stage 4 retires the
References Center window class in favour of routing into the merged window.

## Stages

1. **Unified left-list model.** One entry type — a local item or a remote
   work, with optional monitoring status — replaces the Citations Center
   sidebar candidates and the References Center navigator entries. The
   Recent / Monitored / Unread chips, counts and ordering are defined on it;
   the two history preferences merge into one. Complete when the model's unit
   tests cover ordering, chip counts, remote entries and the merge.
2. **References View as a component.** The References Center right-pane
   rendering (read session, filters, cards, status) becomes a component that
   takes a container and an entry, unchanged in behaviour. Complete when the
   References Center window renders through it and its fixtures pass.
3. **Citations View extracted.** The citing list, its filters, the paper
   information block and the refresh/restore/reveal state machine move out of
   the closure controller in `resultsDialog.ts` into a component with the
   same DOM hooks; the read-only unmonitored path is added here. This is the
   main effort and the main regression risk; it may land as several commits
   behind an unchanged window while fixtures are re-pointed.
4. **The merged window and routing.** The new window hosts the left model and
   both view components with the decided button rows and footers; the two
   window registries become one; every entry point takes a view parameter;
   the Map's footer joins. Complete when both old windows' fixtures, adapted
   to the new hooks, pass against the merged window.
5. **Retirement and records.** Delete `referenceCenter.xhtml` and the old
   controller, the old Citations Center host and stylesheet duplicates, the
   in-place feedback slots and the two-history preferences; update the
   product design, README, checklists, the Map plans' handoff contract and
   this plan's index entry (frozen once complete).

## Acceptance

- Desktop review of both entry points landing on the right view, view
  switching with per-paper memory, the dynamic Map and Refresh buttons, the
  filter choices per view, the highlighted paper block scrolling with the
  list, and both footers' three row kinds including the three-message cap.
- A monitored paper's citation check still writes baselines and unread
  state; an unmonitored paper's Citations View writes nothing (assert through
  the local-state fixtures).
- Windows snap tiling, the divider, the collapse toggles and the shared
  ratio behave as they do today.

## Open questions

- Whether the Recent history should also record a paper viewed only in an
  independent paper window (proposed: yes, one history for every window).
- Whether the left list needs the References Center's "Opened" chip once a
  session's papers are simply the newest Recent entries (proposed: no).
