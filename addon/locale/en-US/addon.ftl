action-cancel = Cancel
map-mode-expired = A Map you left was closed to free memory. It is read again when you open it, without its planets.
map-expand-references = Expand References
map-expand-citing = Expand Citing Works
map-collapse = Collapse
map-active-expansion = around “{ $source }”
map-read-source = Looking up the paper…
map-read-works = { $direction }: { $loaded } of { $total } read
map-read-works-unknown = { $direction }: { $loaded } read, total unknown
map-read-metadata = Details of { $loaded } of { $total } works read
map-references = References
map-citing = Citations
map-filter-all-works = All Works
map-filter-loaded-works = Loaded Works
map-filter-loaded-citations = Loaded Citations
map-filter-loaded-references = Loaded References
map-side-references = References { $count }
map-side-references-note = Works this paper cites
map-side-citing = Cited by { $count }
map-side-citing-note = Works that cite this paper
map-side-loaded = { $count } of { $total }
map-side-loaded-unknown = { $count } loaded, total unknown
map-side-loading = loading
map-side-paused = paused
map-side-failed = read failed
map-side-unavailable = unavailable
map-side-incomplete = details incomplete
map-side-previous-loading = updating
map-side-previous-paused = update paused
map-side-previous-failed = update failed
map-side-state = { $side }: { $state }
map-side-state-count = { $side }: { $state }, { $count }
map-sides-complete = References and citations are complete.
map-relation-references = Cited by the star
map-relation-citing = Cites the star
map-relation-both = In both lists
map-graph = Map
map-fit = Fit View
map-fullscreen = Expand Map
map-exit-fullscreen = Restore Layout
map-ring-undated = Undated
map-cited-by = Cited by { $count }
map-year-label = Publication year
map-year-all = All Years
map-year-recent = Recent { $count } Years
map-level-label = Exploration level
map-level-value = Level { $count }
map-level-progress = Level { $target }: read completely through level { $complete }; { $pending } works still to read, { $failed } could not be read.
map-one-level = This Map reads one level.
map-layout-label = Layout
map-layout-rings = Orbits
map-layout-rings-note = Works circle the star on rings by publication year.
map-layout-free = Clusters
map-layout-free-note = Works that cite each other stand together.
map-lines-label = Lines
map-lines-motion = Motion
map-lines-dynamic = Dynamic
map-lines-static = Static
map-lines-style = Style
map-lines-point = Light Point
map-lines-comet = Comet
map-lines-arrows = Arrows
map-lines-color = Color
map-lines-aurora = Aurora
map-lines-ice = Ice
map-lines-entry = { $heading }: { $entry }
map-lines-state = Lines: { $motion }, { $style }, { $color }
map-lines-note = Light travels from the cited work to the work that cites it.
map-lines-still-reduced = Arrows are shown because the system asks for reduced motion.
map-lines-still-forced = Arrows are shown because a contrast theme is on.
map-lines-still-canvas = Arrows are shown because light cannot be drawn here.
map-years-label = Years
map-years-heading = Years on the rings
map-years-show = Show
map-years-hide = Hide
map-years-state = Years: { $state }
map-years-rings-only = Only Orbits has years.
map-scope-pending = Only works found in your library so far are shown; { $count } are not checked yet.
map-scope-none = None of these works was found in your library.
map-overview-limit = Overview: { $shown } of { $total } works, those with the most links, and { $edges } of { $totalEdges } lines. Select a work to prioritize its neighbors.
map-overview-limit-both = Overview: { $shown } of { $total } works. References { $references } of { $allReferences }, cited by { $citing } of { $allCiting }.
map-overview-limit-lines = Overview: { $edges } of { $totalEdges } lines. Select a work to prioritize its lines.
map-level-state = Level { $target }: read completely through level { $complete }; { $pending } works still to read, { $failed } could not be read.
map-year-summary = { $loaded } works loaded; { $visible } visible; { $hidden } hidden by year.
map-edge-disputed = Sources disagree on this citation
map-node-monitored = Monitored
map-scale-cited-by = Cited by
map-scale-none = 0
map-scale-max = { $count }
map-figure-unknown = —
map-figure-cited-by = Cited by
map-figure-cites-in-map = Cites in Map
map-figure-cited-in-map = Cited in Map
map-figure-published = Published
map-refresh = Refresh Map
map-close-detail = Close Details
map-card-library = Library
map-card-open = Open
map-card-monitoring = Monitoring
map-card-position = Position
map-card-reading = Reading
map-card-more-locations = and { $count } more
map-position-main = Star
map-position-sub = Planet
map-position-none = Moon
map-position-is-main = This work is the star of the Map.
map-position-is-sub = This work is a planet.
map-position-is-none = This work is a moon.
map-position-take-main = Draw the Map around this work.
map-position-take-sub-references = Also show the works it cites.
map-position-take-sub-citing = Also show the works that cite it.
map-position-take-none = Show it without its own surroundings.
map-position-needs-main = The Map needs its star. Make another work the star first.
map-position-lost =
    { $count ->
        [one] { $count } planet no longer found
       *[other] { $count } planets no longer found
    }
map-hidden = This paper is hidden by the current filters.
map-hidden-level = This paper is outside the current Level. Increase Level to show it.
map-reached-through = Reached through: { $works }
map-reached-directly = Reached directly from the star
map-hidden-scope = Not among the works found in your library; shown under { $choice }
map-show-hidden = Show in Map
map-context-root = The star is always shown, also when the filter leaves it out.
map-disputed = Sources disagree
map-render-limit = This Map is too large to draw. Show fewer works with the filters, then choose Draw Again.
map-render-error = The Map could not be drawn. Choose Draw Again to try once more.
map-retry-render = Draw Again
map-reveal-pending = The work you opened is not among those read for this Map so far.
map-state-loading = Reading the Map…
map-state-unavailable = OpenAlex did not provide a reference list for this paper. This does not mean it has no references.
map-refreshing = Updating the Map… The previous version stays visible until it is done.
reference-center-filter-all-references = All References
reference-center-filter-local = In Library
reference-center-filter-absent = Not in Library
reference-center-filter-unknown = Unresolved
reference-center-results = Direct references
reference-center-refresh = Refresh References
reference-center-reload = Read Again
reference-center-pause = Pause
reference-center-continue = Continue
reference-center-source-removed = This paper is no longer available in Zotero. Its references can no longer be read.
reference-center-stale = The DOI of this paper was edited after these references were read. Read Again reads those of the present DOI.
reference-center-stale-unread = The DOI of this paper was edited. Read Again reads the references of the present DOI.
reference-center-no-doi = This paper has no valid DOI, so its references cannot be read.
reference-center-capacity = Reading paused because too much is loaded. Close Zotero Citation Tracker windows that you do not need, then try again.
reference-center-state-unavailable = OpenAlex did not provide a reference list for this paper. This does not mean it has no references.
reference-center-progress-list = Reading the reference list from OpenAlex…
reference-center-progress-refresh = Updating the reference list… The previous one stays visible until it is done.
reference-center-progress-metadata = Details of { $resolved } of { $total } references read
reference-center-state-paused = Reading paused. The details of { $pending } references are still to read.
reference-center-state-interrupted = The update stopped before the new list arrived. The previous one is shown.
reference-center-state-stopped = Reading stopped before the reference list arrived.
reference-center-state-partial = OpenAlex gave no details for { $missing } references.
reference-center-checking-library = Checking library status…
reference-center-counts = Showing { $shown } of { $matching } · details of { $resolved } of { $total } read
reference-center-no-matches = No references match the current filters.
reference-center-show-more = Show More
reference-center-metadata-pending = Only the OpenAlex ID of this work is known so far.
reference-center-location-unavailable = This local location is no longer available. Reopen its location menu after the library updates.
reference-center-action-error = The action could not be completed. Check Zotero’s error log and try again.
reference-center-retry-local = Check Library Again
reference-center-index-failed = Library status could not be checked.
reference-center-already-local = “{ $title }” is already in the library you chose. Nothing was added.
reference-center-no-import-doi = Only a work with a DOI can be added.
action-refresh-citations = Refresh Citations

local-state-startup-failed = Zotero Citation Tracker could not open its local state safely, so monitoring and synchronization were not started. Your existing files were preserved.

    Details: { $reason }

    Fix the storage problem, then choose Retry. Choose Cancel to keep Zotero Citation Tracker stopped for this Zotero session.
local-state-startup-retry = Retry
local-state-startup-unknown-error = Unknown local storage error
local-state-startup-previous-recovery = Zotero Citation Tracker could not verify the current local state.

    Details: { $reason }

    Verified previous revision { $revision }, committed at { $committedAt }, is available.

    Restoring it may discard local changes made after that revision. Monitoring and synchronization remain stopped until you explicitly choose Restore Previous.
local-state-startup-restore-previous = Restore Previous

add-to-zotero-adding = Adding…
add-to-zotero-finding-pdf = Finding PDF…
add-to-zotero-added-with-pdf = Added · PDF attached
add-to-zotero-added-no-pdf = Added · No PDF found
add-to-zotero-added-pdf-failed = Added · PDF search failed
add-to-zotero-existing = Already in Zotero
add-to-zotero-existing-with-pdf = Already in Zotero · PDF attached
add-to-zotero-no-doi = This citing work does not have a DOI.
add-to-zotero-library-unavailable = The target Zotero library is unavailable.
add-to-zotero-library-read-only = The target Zotero library is not editable.
add-to-zotero-no-metadata = Zotero could not find metadata for this DOI.
add-to-zotero-failed = Zotero could not add this citing work.
add-to-zotero-collection-failed = Metadata was added, but the item could not be filed in the selected collection.
citation-status-in-library = In Library
citation-status-in-other-library = In Another Library
citation-status-not-in-library = Not in Library
citation-status-no-doi = No DOI
citation-destination-title = Add Citing Work
citation-destination-library = Library
citation-destination-collection = Collection
citation-destination-library-root = Library Root
citation-destination-confirm = Add
citation-destination-new = New Collection…
citation-destination-create-unavailable = This Zotero version could not open the new-collection dialog. You can still choose an existing collection.
citation-destination-created-refresh-failed = The collection was created, but its menu could not refresh. Reopen the collection menu to retry; no additional collection will be created.
citation-destination-invalid = The selected destination is no longer valid. Please select an available library and collection.
citation-destination-no-editable-library = No editable Zotero library is available.
citation-action-add-to-library = Add to Library…
citation-action-add-to-this-library = Add to This Library…
citation-action-show-in-library = Show in Library
citation-action-show-in-collection = Show in Collection
citation-action-show-in-collections = Show in Collections…
citation-action-show-in-collections-heading = Show in Collections:
citation-action-show-in-locations = Show in Locations…
citation-action-show-in-locations-heading = Show in Locations:
citation-center-location-displayed = Displayed location: { $path }
citation-center-location-other = Other location: { $path }

auto-check-checked = { $count } checked
auto-check-new-count =
    { $count ->
        [one] { $count } new citation
       *[other] { $count } new citations
    }
auto-check-failed = { $count } failed
auto-check-without-doi = { $count } without DOI
auto-check-unavailable = { $count } currently unavailable from OpenAlex
auto-check-complete = Automatic check complete
notification-new-citations-title = New Citations
notification-new-citations-summary =
    { $citations ->
        [one] { $citations } new citation
       *[other] { $citations } new citations
    } in { $papers ->
        [one] { $papers } paper
       *[other] { $papers } papers
    }. Click to view.

item-check-no-doi = The item does not have a DOI.
item-check-progress = Loaded { $loaded } of { $total } citations · Page { $page }

action-mark-read = Mark as Read
action-mark-read-scope = Marks this citing work as read for every paper it cites. When synchronization runs, your other computers get the mark too.
action-mark-unread = Mark as Unread
action-mark-unread-scope = Brings back the unread alerts of this citing work for every paper it cites. When synchronization runs, your other computers get the mark too.
citation-center-unavailable-unread-work = Citation details unavailable ({ $id })
citation-center-alternate-source = Source: { $source }
action-official-page = Official Page

result-new-citation-label = Unread Citation
result-unread-label = Unread
result-read-label = Read
result-baseline-label = Baseline
result-untitled-work = Untitled work
result-unknown-date = Unknown date
result-unread = { $count } unread
center-rail-label = Main navigation
center-rail-citations = Citations
center-rail-data = Data
center-rail-data-later = Data comes in a later version.
center-rail-settings = Settings
center-rail-sync-label = Synchronization: { $state }
center-rail-sync-synced = Synced
    .title = This computer is synchronized. Opens the synchronization settings.
center-rail-sync-syncing = Syncing
    .title = This computer is synchronizing. Opens the synchronization settings.
center-rail-sync-attention = Attention
    .title = Something in the synchronization needs you. Opens the settings, which name it.
center-rail-sync-unsynced = Waiting
    .title = Waiting for the next synchronization. Something that needs you would show as “Attention”. Opens the settings, which say why.
center-rail-sync-manual = Manual
    .title = This computer synchronizes only when you ask it to. Opens the synchronization settings.
center-rail-sync-off = Off
    .title = This computer does not synchronize. Opens the synchronization settings.
center-list-parts = Papers
center-filter-all = All
result-filter-all-citations = All Citations
center-toolbar-label = Toolbar
center-toolbar-label-paper = Toolbar, open work: { $title }
center-display-label = Display
center-display-list = List
center-display-map = Map
center-relation-label = Relation
center-relation-citations = Citations
center-relation-references = References
center-relation-both = Both
center-relation-map-only = Map only
center-paper-info = Paper Info
center-filter-label = Filter
result-filter-new = Unread
result-filter-new-citations = Unread Citations
result-filter-count = { $label } ({ $count })
result-filter-in-library = In Library
result-filter-not-in-library = Not in Library
result-showing-count = Showing { $visible } of { $filtered } matching results · { $total } total
result-load-more = Load More
result-none = No citations found so far.
result-no-matches = No citation results match the current filter.
result-baseline-established-at = Monitoring since: { $time }
result-last-successful-check-at = Last checked: { $time }
action-check-now = Check Now
action-not-now = Not Now
action-failed = Zotero Citation Tracker could not complete this action. Check Zotero's error log and try again.
citation-feedback-dismiss = Dismiss message
center-message-show = Show
citation-window-waiting-check = Waiting for the citation check to start…
citation-center-open-not-monitored = Not monitored
citation-center-open-not-unread = Not among the unread
citation-center-open-doi-changed = DOI changed: citations not confirmed
citation-center-open-not-confirmed = Citations not confirmed
citation-center-no-identity = Citations cannot be read for this work: it has neither a DOI nor an OpenAlex ID.
citation-center-read-only = This paper is not monitored. Its citations are read on demand; nothing is recorded and no unread state is kept.
citation-center-read-only-partial = { $loaded } of { $total } citations were read; Refresh Citations reads the same first pages again.
citation-center-reading-citations = Reading citations… { $loaded } of { $total }
citation-center-remote-paper = OpenAlex work · not in your library
citation-center-results-changed = The citation results changed while loading. Refresh to load the current results.
citation-navigation-unavailable = This item or collection is no longer available. Refresh the list and choose a current location.


menu-check-paper = Check Citations for This Paper
menu-refresh-paper = Refresh Citations for This Paper
menu-retry-paper = Recheck Citations for This Paper
menu-recheck-availability = Recheck Citation Availability
menu-citation-requires-doi = Citation Monitoring Requires a Valid DOI
menu-citation-unavailable-patent = Citation Monitoring Is Unavailable for Patents
menu-open-citations-view = Open in Citation List
menu-open-references-view = Open in Reference List
menu-open-citations-map = Open in Citation Map
menu-open-references-map = Open in Reference Map
menu-open-center = Open Zotero Citation Tracker
menu-view-new-citations =
    { $count ->
        [one] View { $count } Unread Citation
       *[other] View { $count } Unread Citations
    }
menu-most-recent-unread-citation = Most Recent Unread Citation
menu-open-in-openalex = Open in OpenAlex
monitor-citation-details-unavailable = Citation details are not available on this device. To get them, open Zotero Settings → Zotero Citation Tracker and click Check Now.

citation-center-title = Zotero Citation Tracker
citation-center-empty = No papers are currently monitored.
citation-center-refresh-all = Check All
citation-center-checking = Checking
citation-center-checking-cancel = Checking. Click to cancel.
projection-refresh-failed = This view could not be updated. Your saved data is unchanged.
projection-retry = Try Again
citation-history-recovery-required = Citation history was upgraded. Run Sync Now to restore all item histories before citation checks and read actions resume.
citation-center-refreshing-paper = Refreshing citations for { $title }
citation-center-refresh-all-progress = Checking { $current }/{ $total }
citation-center-refresh-all-failed = { $failed } of { $total } papers could not be checked.
citation-center-refresh-all-ended =
    { $count ->
        [one] Check All ended: which papers are monitored is not known at the moment. { $count } paper was not checked.
       *[other] Check All ended: which papers are monitored is not known at the moment. { $count } papers were not checked.
    }
citation-center-empty-detail = Monitor a paper to view it here.
citation-center-resize-sidebar = Resize the list of papers
citation-center-no-unread-papers = No monitored paper has unread citations.
citation-action-open-new-window = Open in New Window
citation-center-select-paper = Select a paper to view its citation details.
citation-center-restoring-details = Loading saved citation details…
citation-center-load-cancelled = Citation detail loading was cancelled.
citation-center-load-failed = Citation details could not be loaded. { $reason }
citation-center-retry = Retry
menu-monitor-paper = Monitor Citations for This Paper
menu-monitor-paper-independently = Monitor This Paper Independently
menu-monitor-papers = Monitor Citations for { $count } Selected Papers
menu-stop-monitor-paper = Stop Monitoring This Paper
menu-stop-monitor-paper-independently = Stop Monitoring This Paper Independently
menu-stop-monitor-papers = Stop Monitoring Citations for { $count } Selected Papers
menu-monitor-collection = Monitor This Collection
menu-monitor-collections = Monitor { $count } Selected Collections
menu-stop-monitor-collection = Stop Monitoring This Collection
menu-stop-monitor-collections = Stop Monitoring { $count } Selected Collections
monitor-status-paper-started = Monitoring “{ $title }”.
monitor-status-paper-independent-started = Monitoring “{ $title }” independently. Collection monitoring still applies.
monitor-status-paper-stopped = Stopped monitoring “{ $title }”.
monitor-status-paper-independent-stopped = Stopped monitoring “{ $title }” independently. Collection monitoring still applies.
monitor-status-papers-started = Monitoring { $count } selected papers.
monitor-status-papers-stopped =
    { $covered ->
        [0] Stopped monitoring { $count } selected papers.
        [one] Stopped monitoring { $count } selected papers independently. { $covered } stays monitored through a collection.
       *[other] Stopped monitoring { $count } selected papers independently. { $covered } stay monitored through a collection.
    }
monitor-status-collection-started = Monitoring “{ $name }” and its subcollections.
monitor-status-collection-stopped = Stopped monitoring “{ $name }”.
monitor-status-collections-started = Monitoring { $count } selected collections and their subcollections.
monitor-status-collections-stopped = Stopped monitoring { $count } selected collections.

tracking-column-label = Citation Status
tracking-status-checking = Checking…
tracking-status-failed-action = Citation check did not finish. Right-click this paper to retry.
tracking-status-failed-authentication = Citation checking requires attention. Review the OpenAlex API key in Zotero Citation Tracker settings.
tracking-status-failed-rate-limit = OpenAlex temporarily limited requests. Zotero Citation Tracker will retry automatically.
tracking-status-failed-network = Citation checking could not reach OpenAlex. Zotero Citation Tracker will retry automatically.
tracking-status-not-checked-action = Citations have not been checked yet. Right-click this paper to check now.
tracking-tooltip-unread =
    { $unread ->
        [one] { $unread } unread citation
       *[other] { $unread } unread citations
    }
tracking-tooltip-current = Citation check is up to date. Last checked: { $time }
citation-coverage-missing-doi = Citation monitoring is unavailable. This item has no DOI. Add a DOI to resume automatic checks.
citation-coverage-invalid-doi = Citation monitoring is unavailable. The DOI is invalid or incomplete. Correct the DOI to resume automatic checks.
citation-coverage-openalex-not-found = Citation monitoring is temporarily unavailable. OpenAlex cannot reliably match this DOI. Zotero Citation Tracker will retry later, or you can retry now.
citation-coverage-source-excludes-type = Citation monitoring is unavailable for this item. OpenAlex does not currently index patents.
citation-coverage-doi-changed = The DOI of this paper has changed, so its citations are not confirmed. The next automatic check looks up the new DOI, or check this paper from Zotero’s menu now.
citation-coverage-not-confirmed = The citations of this paper are not confirmed. The next automatic check looks up its DOI, or check this paper from Zotero’s menu now.
citation-availability-found = OpenAlex now recognizes this paper using DOI: { $doi }
citation-availability-check-question = Would you like to check its citations now?
citation-availability-not-found = OpenAlex could not find a work matching this DOI: { $doi }
citation-availability-not-found-next = This paper remains excluded from automatic citation checks. You can recheck its availability later.
citation-availability-unavailable = Citation monitoring remains unavailable for this paper.
citation-availability-check-failed = Availability could not be checked.
sync-export-picker-title = Export Zotero Citation Tracker Snapshot
sync-export-file-filter = JSON files
sync-export-working = Exporting sync data…
sync-export-success = Sync data exported. Converted { $papers } papers, { $collections } collections, and { $citations } citation records.
sync-export-success-skipped =
    { $count ->
        [one] Sync data exported with 1 record skipped. The skipped record is listed below.
       *[other] Sync data exported with { $count } records skipped. The skipped records are listed below.
    }
sync-export-failed = Zotero Citation Tracker could not export sync data. No Zotero item data was changed.
sync-export-diagnostic-paper = Paper
sync-export-diagnostic-collection = Collection
sync-export-diagnostic-citation = Citation record
sync-export-reason-missing-object = The corresponding Zotero object was not found on this device.
sync-export-reason-non-portable-path = The object does not have a portable Zotero sync path.
sync-export-reason-invalid-record = The local citation record contains invalid data.
sync-export-reason-duplicate-citation = Multiple local citation records refer to the same Zotero paper.
sync-export-diagnostic-entry = { $source } { $reference }: { $reason }
sync-import-working = Validating and merging sync data in memory…
sync-import-picker-title = Preview Zotero Citation Tracker Snapshot Import
sync-import-success = Preview only—nothing was imported. The in-memory merge contains { $monitoredPapers } monitored papers, { $monitoredCollections } monitored collections, { $citationRecords } citation records, { $knownWorks } known citing works, { $unreadWorks } unread works, and { $tombstones } stop-monitoring records.
sync-import-invalid = Import preview stopped because the selected file is not valid Zotero Citation Tracker sync JSON. Local state was not changed.
sync-import-clock-warning = Import preview stopped because the selected file contains a timestamp more than 24 hours in the future. Check the clocks on both devices. Local state was not changed.
sync-import-conflict-document = Import preview stopped because this file belongs to a different Zotero Citation Tracker sync set. Local state was not changed.
sync-import-conflict-seed = Import preview found conflicting OpenAlex seed IDs for the same Zotero paper. Local state was not changed.
sync-import-conflict-mutation = Import preview found contradictory values with the same mutation stamp. Local state was not changed.
sync-import-failed = Zotero Citation Tracker could not preview this sync import. Local state and Zotero item data were not changed.
sync-import-apply-confirm = Apply this validated merge to local Zotero Citation Tracker state? Original Zotero items and collections will not be changed.
sync-import-applying = Saving the validated merge to local Zotero Citation Tracker state…
sync-import-apply-success = Import applied safely.
sync-import-result-paper-targets = Updated paper targets
sync-import-result-collection-targets = Updated collection targets
sync-import-result-citations = Updated citation records
sync-import-result-missing-targets = Retained unavailable targets
sync-import-result-missing-citations = Retained unavailable citation records in portable state
sync-now-working = Reading, merging, and verifying the shared sync document…
sync-now-success = Sync completed safely in { $attempts } attempt(s). Local changes — papers: { $papersAdded } added, { $papersRemoved } removed, { $papersUnchanged } unchanged; collections: { $collectionsAdded } added, { $collectionsRemoved } removed, { $collectionsUnchanged } unchanged; citation records: { $citationsUpdated } updated, { $citationsUnchanged } unchanged. Read { $snapshots } hosted device snapshot(s). Retained { $missingTargets } unavailable target(s) and { $missingCitations } unavailable citation record(s).
    { $written ->
        [yes] Uploaded the merged state for this device.
       *[no] No upload was needed because this device snapshot was already current.
    }
sync-now-failed-with-reason = Zotero Citation Tracker could not complete manual sync: { $reason }. Local citation checking remains available; original Zotero item data was not changed.
sync-last-never = Never
sync-recovery-syncing = Automatic sync is running…
sync-recovery-retry = Automatic sync is waiting to retry after attempt { $attempts }. Next retry: { $time }
sync-recovery-action-required = Automatic sync needs attention: { $reason }
sync-import-apply-failed = Zotero Citation Tracker could not apply this import. Previous local plugin state was restored; Zotero item data was not changed.
sync-import-apply-unavailable = Preview succeeded, but this result cannot be applied safely to the current local state. Nothing was changed.
sync-import-apply-plan-failed = Preview succeeded, but Zotero Citation Tracker could not prepare the local application plan. Nothing was changed.

openalex-error-authentication = OpenAlex authentication failed. Add or update your API key in Zotero Settings → Zotero Citation Tracker.
openalex-error-rate-limit = OpenAlex rate limit reached. Please wait and try again.
openalex-error-not-found = OpenAlex could not find this work. Check its DOI and try again.
openalex-error-network = Could not connect to OpenAlex. Check your internet connection and try again.
openalex-error-server = OpenAlex is temporarily unavailable. Please try again later.
openalex-error-response = OpenAlex returned data in an unexpected format. The service may have changed; please update Zotero Citation Tracker or report the problem.
openalex-error-http = OpenAlex rejected the request (HTTP { $status }). Verify the DOI and API key, then try again.
openalex-error-unexpected = Zotero Citation Tracker encountered an unexpected error while retrieving OpenAlex data. Check Zotero’s error log and report the problem if it continues.
openalex-health-authentication = OpenAlex monitoring is paused because the API key was rejected. Update it in Zotero Settings → Zotero Citation Tracker.
openalex-health-rate-limit = OpenAlex monitoring is paused until the request allowance resets. Zotero Citation Tracker will resume automatically.
openalex-health-unavailable = OpenAlex has remained unavailable across several attempts. Zotero Citation Tracker will keep retrying in the background.
collection-tree-citation-badge =
    { $unread ->
        [one] { $unread } unread citation
       *[other] { $unread } unread citations
    } across { $papers ->
        [one] { $papers } monitored paper
       *[other] { $papers } monitored papers
    }
collection-tree-citation-current =
    { $papers ->
        [one] { $papers } monitored paper
       *[other] { $papers } monitored papers
    }, no unread citations
collection-tree-monitored-unread =
    This collection is monitored recursively · { $papers ->
        [one] { $papers } paper
       *[other] { $papers } papers
    } · { $unread ->
        [one] { $unread } unread citation
       *[other] { $unread } unread citations
    }
collection-tree-monitored-current =
    This collection is monitored recursively · { $papers ->
        [one] { $papers } paper
       *[other] { $papers } papers
    } · no unread citations

map-requires-doi = A valid DOI is required to open this paper in Citation Map.
menu-select-one-paper = Select one paper

tracker-store-unavailable = The citation tracker store is not open, so nothing was changed.
unread-state-unavailable = Unavailable
unread-state-updating = Updating…
tracker-store-choice-problem = The citation tracker store needs a decision before it can open ({ $problem }). Nothing was changed yet.
tracker-store-choice-restorable = It can be restored to { $date }: { $papers } papers, { $changes } logged changes, account { $account }.
tracker-store-choice-incomplete = Something that was already acknowledged may be missing from the restored state.
tracker-store-choice-empty-warning = Starting empty sets every existing file aside and begins with no monitored papers and no reminders.
tracker-store-choice-restore = Restore
tracker-store-choice-empty = Start empty
tracker-store-import-failed = Zotero Citation Tracker could not import its earlier state ({ $reason }). No store was opened and the earlier files were not changed.
tracker-store-stopped-newer = Install the newest version of Zotero Citation Tracker: the data on this computer was written by a newer version than this one. Until then the plugin stays off. Your data was not changed.
tracker-store-stopped-in-use = Close every other Zotero on this computer, then restart this one: another program is using the data of Zotero Citation Tracker. Until then the plugin stays off. Your data was not changed.
tracker-store-stopped-no-access = Allow Zotero to read and change the files in { $folder }, then restart Zotero: it has no access to the data of Zotero Citation Tracker there. Until then the plugin stays off. Your data was not changed.
tracker-store-stopped-disk-full = Free some space on the disk, then restart Zotero: the disk is full, so Zotero Citation Tracker could not open its data. Until then the plugin stays off. Your data was not changed.
tracker-store-stopped-unreadable = Restart Zotero: the data of Zotero Citation Tracker could not be read. If this happens again, check the disk that holds { $folder } for errors. Until then the plugin stays off. Your data was not changed.
tracker-store-stopped-failed = Restart Zotero: Zotero Citation Tracker could not open its data and stays off until then. If this happens again, check that the disk is not full, or report it with the details from Zotero’s error log.
tracker-store-recovered = Zotero Citation Tracker rebuilt its store from the last copy and the change log.
tracker-store-writes-stopped = Zotero Citation Tracker stopped saving changes because its store failed. Restart Zotero; reminders stay readable.
tracker-store-refresh-failed = Zotero Citation Tracker could not read its store again after a change ({ $reason }). Reminders and their actions are paused. Restart Zotero to resume them.
tracker-store-detail-paused = Reminders are paused because the citation tracker store could not be read again. Restart Zotero to show them.
map-unread-pending = { $label } (reading…)
map-unread-unavailable = { $label } (unavailable)
tracker-store-unresolved-targets =
    { $count ->
        [one] { $count } selected target has no library path, so nothing was changed.
       *[other] { $count } selected targets have no library path, so nothing was changed.
    }
result-version-label = Another version: { $work }

# The question about an import that cannot be made, and the notice after a start.
tracker-store-import-question = Choose Try Again, or Cancel if you are not sure: your data from before the update could not be taken over.
tracker-store-import-question-no-retry = Choose Cancel if you are not sure: your data from before the update could not be taken over, because the earlier version left a recovery unfinished and this version cannot finish it.
tracker-store-import-after-cancel = After Cancel nothing is changed. Zotero Citation Tracker stays off and asks again at the next start, and a later version may be able to take the data over.
tracker-store-import-after-without = After Start Without, monitored papers, lists and reminders that only this computer has no longer appear, also with a later version. What your other computers have synchronized comes back when you link this computer in the settings. The old files stay in { $folder }.
tracker-store-import-confirm = Start without your earlier data for good? Choose Cancel to keep the chance that a later version takes it over. It is not offered again after this.
tracker-store-import-retry = Try Again
tracker-store-import-without = Start Without

# What an import could not take over, told once. The counts come as text.
tracker-store-left-out-rest = Zotero Citation Tracker has taken over the current data of its earlier version, except for records that it could not assign with certainty.
tracker-store-left-out-not-found = Left out because Zotero does not have them under the old number of their group: records of this computer on papers { $papers }, on collections { $collections }. Synchronized data does not count here. If you left the group and joined it again, look at what is monitored there.
tracker-store-left-out-not-confirmed = Left out because the data taken over does not confirm them: decisions that a backup from an even older version has on papers { $papers }, on collections { $collections }. Look at what is monitored there.
tracker-store-left-out-no-item = Left out because they name no Zotero item: citation histories { $papers }.
tracker-store-left-out-other-work = Left out because they belong to different works at OpenAlex: the citation histories of papers { $papers }. Whether these papers are monitored was taken over.
tracker-store-left-out-new-beginning = The lists of these papers begin anew at the first check that succeeds. Their old reminders are gone from the plugin, what that check finds counts as known and does not remind you, and earlier citations that it does not find are only in the old files.
tracker-store-left-out-titles = Among them: { $titles }
tracker-store-left-out-kept = The old files are unchanged and keep these records. Each of them is listed in { $path }
tracker-store-left-out-unknown = Zotero Citation Tracker cannot read its record of what it took over from its earlier version. Some records may have been left out then. The old files are unchanged and keep them: { $path }

# Papers with two lists after a sign-in to Zotero, told once. The count comes as text.
tracker-store-two-lists-rest = Zotero is now signed in to your account. For { $papers } of your papers there were two citation lists, of different works at OpenAlex: one of this computer and one of your account. Zotero Citation Tracker now uses that of your account.
tracker-store-two-lists-kept = The list that was stored on this computer before Zotero was signed in, with its reminders, is kept in the plugin's data but not shown.
tracker-store-two-lists-titles = These are: { $titles }

tracker-sync-notice = Open the settings and start synchronization there: this computer is not synchronized. After the update to the new way of storing the data this has to be done once. Choose Later to be asked again at the next start.
tracker-sync-notice-settings = Open Settings
tracker-sync-notice-later = Later
tracker-sync-notice-never = Not on This Computer
