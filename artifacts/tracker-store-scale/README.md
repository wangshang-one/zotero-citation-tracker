# Tracker Store runtime scale probe

S-7 and Z-13 measure the elapsed time and longest main-thread interval between
4 ms timer callbacks in a disposable Zotero 10.0.11 profile. Each step runs
three times on the selected scale. The output file records each sample and the
maximum across trials. Intervals above 50 ms include the active phase and name
the synchronous call when a timed call accounts for the gap. A phase alone
identifies what was in flight when the gap ended. Intervals of at least 100 ms
are flagged, with a separate 1 s flag for the library move. Timing flags do
not fail the test.

## Run in a disposable checkout

1. Copy `runtimeScale.test.ts` into `test/trackerStore/` in the disposable
   checkout. Set `RELATIONSHIPS` to `23_000`, `640_000` or `1_500_000`.
   Set `OUTPUT_FILE` to a writable absolute path outside the temporary store.
   The default writes to the disposable Zotero profile. Each invocation
   replaces the file, so use a separate filename for each size and group.
2. Select `GROUP = "views"` or `GROUP = "move"`. In the disposable checkout,
   configure the tracker-store test entry directory to contain only this
   test as a runnable entry. Keep its imported fixtures and the Zotero
   10.0.11 test binary and use a fresh, signed-out test profile. Run
   `npm run test:tracker-store -- --exit-on-finish`.
3. Keep both output files per size. The 640,000-relationship groups have a
   14-minute test budget each. Package 1 timings suggest roughly 3–7 minutes
   for views and 9–12 minutes for moves on the same computer, including
   setup. The native views and repeat moves still need a rehearsal to
   establish those runtimes.

## Coverage

- **Views** seeds the store in 5,000-row batches, then times plugin startup
  through native item-list and badge readiness and the first Center list,
  a due pass through a
  4,900-work `recordCheck`, opening the Center, selecting and sorting the
  large paper, switching papers, Load More, filtering, marking one card,
  opening the Map, queued writes and their rereads with the list and Map
  open, bulk-mark publication, library index rebuild, collection badges,
  the Citation Status column and the Center sidebar. Center sorts by date
  as part of list creation. The candidate has no Mark All command. The
  bulk-mark sample submits a batch through the runtime gateway and waits
  for the real views to repaint. The column probe refreshes the native
  tree, enables and sorts the column through the native tree, and checks
  both a painted cell and the registered provider's value for the large
  paper.
- **Move** saves one closed synthetic baseline, then measures three
  local-to-user moves through the runtime gateway using file copies of
  that baseline. File copying, baseline opening and post-move checks
  are outside the timer. No Zotero items are needed for this group.

Both groups use 5,000 stored paper paths, shared works and version pairs.
The views group creates 3,000 real Zotero items in one collection. The
remaining paths exercise store scale and have no Zotero rows. The tests
cannot establish the cost of a 5,000-item rendering workload, larger or
deeply nested Zotero libraries, or offscreen cells in the virtualized
tree. The OpenAlex responses are synthetic and local. The probe does not
measure network behavior, compositor or GPU latency, full legacy migration
or recovery, or performance on another machine. Startup trials run in one
Zotero process with normal cache warming. The resident-memory high-water
mark is Zotero process-wide and cumulative from process start.
