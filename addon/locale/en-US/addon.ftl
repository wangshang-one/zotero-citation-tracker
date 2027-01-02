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
reference-center-capacity = Reading paused because too much is loaded. Close Zotero Craft windows that you do not need, then try again.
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
citation-status-former = Once in library, but deleted later
citation-status-former-title = Once in library, but deleted later. You saved this work or another version of it in your library and deleted it since, so there is no reminder.
result-old-work = Published { $published }, first found { $found }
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
notification-new-citations-title = Newly Found Citing Works
notification-new-citations-summary =
    { $citations ->
        [one] { $citations } newly found citing work
       *[other] { $citations } newly found citing works
    } for { $papers ->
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
result-untitled-work = Untitled work
result-views = Open in
result-unread = { $count } unread
center-rail-label = Main navigation
center-rail-citations = Papers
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
action-failed = Zotero Craft could not complete this action. Check Zotero's error log and try again.
citation-feedback-dismiss = Dismiss message
center-message-show = Show
citation-window-waiting-check = Waiting for the citation check to start…
citation-center-open-not-monitored = Unmonitored
citation-center-open-not-unread = Not among the unread
citation-center-open-doi-changed = DOI changed: citations not confirmed
citation-center-open-not-confirmed = Citations not confirmed
citation-center-no-identity = Citations cannot be read for this work: it has neither a DOI nor an OpenAlex ID.
citation-center-read-only = This paper is not monitored. Its citations are read on demand; nothing is recorded and no unread state is kept.
citation-center-read-only-partial = { $loaded } of { $total } citations were read; Refresh Citations reads the same first pages again.
citation-center-reading-citations = Reading citations… { $loaded } of { $total }
citation-center-remote-paper = OpenAlex work · not in your library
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
menu-open-center = Open Zotero Craft
menu-view-new-citations =
    { $count ->
        [one] View { $count } Unread Citation
       *[other] View { $count } Unread Citations
    }
menu-most-recent-unread-citation = Most Recent Unread Citation
menu-open-in-openalex = Open in OpenAlex
monitor-citation-details-unavailable = Citation details are not available on this device. To get them, check this paper from Zotero’s menu.

citation-center-title = Zotero Craft
citation-center-window-minimize = Minimize
citation-center-window-maximize = Maximize
citation-center-window-restore = Restore Down
citation-center-window-close = Close
citation-center-empty = No papers are currently monitored.
citation-center-refresh-all = Check All
citation-center-checking = Checking
citation-center-checking-cancel = Checking. Click to cancel.
projection-refresh-failed = This view could not be updated. Your saved data is unchanged.
projection-retry = Try Again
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

tracking-column-label = Monitor
tracking-status-checking = Checking…
tracking-status-failed-action = Citation check did not finish. Right-click this paper to retry.
tracking-status-failed-authentication = Citation checking requires attention. Review the OpenAlex API key in Zotero Craft settings.
tracking-status-failed-rate-limit = OpenAlex temporarily limited requests. The next check tries again, or right-click this paper to check it now.
tracking-status-failed-network = Citation checking could not reach OpenAlex. The next check tries again, or right-click this paper to check it now.
tracking-status-not-checked-action = Citations have not been checked yet. Right-click this paper to check now.
tracking-tooltip-unread =
    { $unread ->
        [one] { $unread } unread citation
       *[other] { $unread } unread citations
    }
tracking-tooltip-current = Citation check is up to date. Last checked: { $time }
citation-coverage-missing-doi = Citation monitoring is unavailable. This item has no DOI. Add a DOI to resume automatic checks.
citation-coverage-invalid-doi = Citation monitoring is unavailable. The DOI is invalid or incomplete. Correct the DOI to resume automatic checks.
citation-coverage-openalex-not-found = Citation monitoring is temporarily unavailable. OpenAlex cannot reliably match this DOI. Later checks look it up again, or right-click this paper to check it now.
citation-coverage-source-excludes-type = Citation monitoring is unavailable for this item. OpenAlex does not currently index patents.
citation-coverage-doi-changed = The DOI of this paper has changed, so its citations are not confirmed. The next check looks up the new DOI, or check this paper from Zotero’s menu now.
    .other-work = The DOI of this paper now belongs to another work than its citation list. The list is kept and comes back with the earlier DOI. For a list of the new work, choose Duplicate Item in Zotero and monitor the copy.
    .other-work-short = This DOI names a different work from the saved citation list.
citation-coverage-not-confirmed = The citations of this paper are not confirmed. The next check looks up its DOI, or check this paper from Zotero’s menu now.
citation-availability-found = OpenAlex now recognizes this paper using DOI: { $doi }
citation-availability-check-question = Would you like to check its citations now?
citation-availability-not-found = OpenAlex could not find a work matching this DOI: { $doi }
citation-availability-not-found-next = Later checks look it up again. You can also recheck it yourself at any time.
citation-availability-unavailable = Citation monitoring remains unavailable for this paper.
citation-availability-check-failed = Availability could not be checked.

openalex-error-authentication = OpenAlex authentication failed. Add or update your API key in Zotero Settings → Zotero Craft.
openalex-error-rate-limit = OpenAlex rate limit reached. Please wait and try again.
openalex-error-not-found = OpenAlex could not find this work. Check its DOI and try again.
openalex-error-network = Could not connect to OpenAlex. Check your internet connection and try again.
openalex-error-server = OpenAlex is temporarily unavailable. Please try again later.
openalex-error-response = OpenAlex returned data in an unexpected format. The service may have changed; please update Zotero Craft or report the problem.
    .work-record-changed = OpenAlex now gives this DOI a different record. The citation list is kept as it is.
openalex-error-http = OpenAlex rejected the request (HTTP { $status }). Verify the DOI and API key, then try again.
openalex-error-unexpected = Zotero Craft encountered an unexpected error while retrieving OpenAlex data. Check Zotero’s error log and report the problem if it continues.
openalex-health-authentication = OpenAlex monitoring is paused because the API key was rejected. Update it in Zotero Settings → Zotero Craft.
openalex-health-rate-limit = OpenAlex monitoring is paused until the request allowance resets. Zotero Craft will resume automatically.
openalex-health-unavailable = OpenAlex has remained unavailable across several attempts. Zotero Craft will keep retrying in the background.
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
collection-tree-covered-unread =
    Monitored with a collection above it · { $papers ->
        [one] { $papers } paper
       *[other] { $papers } papers
    } · { $unread ->
        [one] { $unread } unread citation
       *[other] { $unread } unread citations
    }
collection-tree-covered-current =
    Monitored with a collection above it · { $papers ->
        [one] { $papers } paper
       *[other] { $papers } papers
    } · no unread citations
collection-tree-monitored-unavailable = This collection is monitored · its citations cannot be read at the moment
collection-tree-covered-unavailable = Monitored with a collection above it · its citations cannot be read at the moment
collection-tree-checking =
    { $papers ->
        [one] { $papers } paper is being checked
       *[other] { $papers } papers are being checked
    }
collection-tree-unavailable = Monitoring status unavailable
collection-tree-checks-failed =
    { $failed ->
        [one] the last check of { $failed } paper failed
       *[other] the last check of { $failed } papers failed
    }, new citations may be missing

map-requires-doi = A valid DOI is required to open this paper in Citation Map.
menu-select-one-paper = Select one paper

tracker-store-unavailable = The paper data is not open, so nothing was changed.
unread-state-unavailable = Unavailable
unread-state-updating = Updating…
tracker-store-choice-problem = The paper data needs a decision before it can open ({ $problem }). Nothing was changed yet.
tracker-store-choice-restorable = It can be restored to { $date }: { $papers } papers, { $changes } logged changes, account { $account }.
tracker-store-choice-incomplete = Something that was already acknowledged may be missing from the restored state.
tracker-store-choice-empty-warning = Starting empty sets every existing file aside and begins with no monitored papers and no reminders.
tracker-store-choice-restore = Restore
tracker-store-choice-empty = Start empty
tracker-store-stopped-newer = Install the newest version of Zotero Craft: the data on this computer was written by a newer version than this one. Until then the plugin stays off. Your data was not changed.
tracker-store-stopped-in-use = Close every other Zotero on this computer, then restart this one: another program is using the data of Zotero Craft. Until then the plugin stays off. Your data was not changed.
tracker-store-stopped-no-access = Allow Zotero to read and change the files in { $folder }, then restart Zotero: it has no access to the data of Zotero Craft there. Until then the plugin stays off. Your data was not changed.
tracker-store-stopped-disk-full = Free some space on the disk, then restart Zotero: the disk is full, so Zotero Craft could not open its data. Until then the plugin stays off. Your data was not changed.
tracker-store-stopped-unreadable = Restart Zotero: the data of Zotero Craft could not be read. If this happens again, check the disk that holds { $folder } for errors. Until then the plugin stays off. Your data was not changed.
tracker-store-stopped-failed = Restart Zotero: Zotero Craft could not open its data and stays off until then. If this happens again, check that the disk is not full, or report it with the details from Zotero’s error log.
tracker-store-recovered = Zotero Craft rebuilt its store from the last copy and the change log.
tracker-store-writes-stopped = Zotero Craft stopped saving changes because its store failed. Restart Zotero; reminders stay readable.
tracker-store-refresh-failed = Zotero Craft could not read its store again after a change ({ $reason }). Reminders and their actions are paused. Restart Zotero to resume them.
tracker-store-detail-paused = Reminders are paused because the paper data could not be read again. Restart Zotero to show them.
map-unread-pending = { $label } (reading…)
map-unread-unavailable = { $label } (unavailable)
tracker-store-unresolved-targets =
    { $count ->
        [one] { $count } selected target has no library path, so nothing was changed.
       *[other] { $count } selected targets have no library path, so nothing was changed.
    }
result-version-label = Another version: { $work }

# Papers with two lists after a sign-in to Zotero, told once. The count comes as text.
tracker-store-two-lists-rest = Zotero is now signed in to your account. For { $papers } of your papers there were two citation lists, of different works at OpenAlex: one of this computer and one of your account. Zotero Craft now uses that of your account.
tracker-store-two-lists-kept = The list that was stored on this computer before Zotero was signed in, with its reminders, is kept in the plugin's data but not shown.
tracker-store-two-lists-titles = These are: { $titles }

tracker-sync-notice = Open the settings and start synchronization there: this computer is not synchronized. After the update to the new way of storing the data this has to be done once. Choose Later to be asked again at the next start.
tracker-sync-notice-settings = Open Settings
tracker-sync-notice-later = Later
tracker-sync-notice-never = Not on This Computer

zoterocraft-data-view-datasets = Datasets
zoterocraft-data-view-dataset-counts =
    { $papers ->
        [one] { $papers } paper
       *[other] { $papers } papers
    } · { $results ->
        [one] { $results } result
       *[other] { $results } results
    }
zoterocraft-data-view-dataset-name = Dataset name
zoterocraft-data-view-point-name = Result name
zoterocraft-data-view-new-dataset = New dataset…
zoterocraft-data-view-choose-dataset = Choose a dataset to see its papers and results.
zoterocraft-data-view-view-table = Table
zoterocraft-data-view-view-chart = Chart
zoterocraft-data-view-chart-y = Y
zoterocraft-data-view-chart-unit = Unit
zoterocraft-data-view-chart-scale = Scale
zoterocraft-data-view-chart-x = X
zoterocraft-data-view-chart-group = Group
zoterocraft-data-view-chart-year = Year
zoterocraft-data-view-chart-linear = Linear
zoterocraft-data-view-chart-log = Logarithmic
zoterocraft-data-view-chart-no-group = None
zoterocraft-data-view-chart-other = Other
zoterocraft-data-view-chart-unspecified = Unspecified
zoterocraft-data-view-chart-no-field = This dataset has no number column.
zoterocraft-data-view-chart-empty = No results can be plotted with these axes.
zoterocraft-data-view-chart-choice = Choose a result
zoterocraft-data-view-chart-changed = This result has changed since the chart was drawn.
zoterocraft-data-view-chart-gone = This result is no longer in the open dataset.
zoterocraft-data-view-chart-result-count =
    { $count ->
        [one] { $count } result
       *[other] { $count } results
    }
zoterocraft-data-view-not-shown =
    { $count ->
        [one] { $count } result not shown
       *[other] { $count } results not shown
    }
zoterocraft-data-view-about-points = About the points
zoterocraft-data-view-chart-no-x = No X value ({ $count })
zoterocraft-data-view-chart-no-y = No Y value ({ $count })
zoterocraft-data-view-chart-no-year = No year ({ $count })
zoterocraft-data-view-chart-not-on-log = Zero or negative on the logarithmic axis ({ $count })
zoterocraft-data-view-chart-no-number = Number could not be converted ({ $count })
zoterocraft-data-view-chart-conflicts = Contradictions ({ $count })
zoterocraft-data-view-chart-about-count = { $name } · Approximate values drawn as points ({ $count })
zoterocraft-data-view-chart-computed-count = { $name } · Computed values ({ $count })
zoterocraft-data-view-export = Export…
zoterocraft-data-view-export-svg = SVG
zoterocraft-data-view-export-png = PNG
zoterocraft-data-view-export-copy = Copy as picture
zoterocraft-data-view-figure-saved = Figure saved.
zoterocraft-data-view-figure-saved-as = Figure saved as “{ $file }”.
zoterocraft-data-view-figure-not-saved = Could not save the figure.
zoterocraft-data-view-figure-unfinished = Could not save the figure. “{ $file }” may be an unfinished file.
zoterocraft-data-view-figure-copied = Figure copied.
zoterocraft-data-view-figure-not-copied = Could not copy the figure.
zoterocraft-data-view-computed = computed
zoterocraft-data-view-computed-differs = differs from the reported value
zoterocraft-data-view-computed-saved = from saved values
zoterocraft-data-view-show-all = All
zoterocraft-data-view-show-all-count = All { $count }
zoterocraft-data-view-show-look = To look at
zoterocraft-data-view-show-look-count = To look at { $count }
zoterocraft-data-view-columns = Columns…
zoterocraft-data-view-empty-column = No values yet
zoterocraft-data-view-drafts = Drafts
zoterocraft-data-view-no-drafts = There are no unsaved edits.
zoterocraft-data-view-add-papers = Add papers…
zoterocraft-data-view-allowed = What the AI may read
zoterocraft-data-view-allowed-empty = This dataset has no papers.
zoterocraft-data-view-choose-papers = Choose papers…
zoterocraft-data-view-choose-title = Choose papers · add to “{ $name }”
zoterocraft-data-view-search = Search this collection
zoterocraft-data-view-show-ticked = Ticked
zoterocraft-data-view-rule = AI reads: { $kinds }
zoterocraft-data-view-data = { $count } of { $total } data types: { $names }
zoterocraft-data-view-row-status = Status
zoterocraft-data-view-data-type = Data Type
zoterocraft-data-view-other-kinds = Others
zoterocraft-data-view-required = Always required
zoterocraft-data-view-group-material = Material
zoterocraft-data-view-group-output = Output
zoterocraft-data-view-group-pulses = Pulses
zoterocraft-data-view-group-efficiency = Pump and efficiency
zoterocraft-data-view-group-other = Other data
zoterocraft-data-view-title = Title
zoterocraft-data-view-year = Year
zoterocraft-data-view-kind = Item Type
zoterocraft-data-view-unfiled = Unfiled Items
zoterocraft-data-view-libraries = Libraries and collections
zoterocraft-data-view-tick-shown = Tick all / none
zoterocraft-data-view-read = Read
zoterocraft-data-view-left-out = Not read
zoterocraft-data-view-doi-short = Same DOI
zoterocraft-data-view-in-dataset = In the dataset
zoterocraft-data-view-read-anyway = Read anyway
zoterocraft-data-view-use-rule = Use rule
zoterocraft-data-view-linked = Linked collection
zoterocraft-data-view-through = Linked through “{ $name }”
zoterocraft-data-view-link-note = New papers in ticked collections come in by themselves.
zoterocraft-data-view-rule-note = The AI can read a paper once it fits the rule.
zoterocraft-data-view-grant = Adding a paper lets the AI read the text of all its PDFs, including those added later.
zoterocraft-data-view-choose-empty = No papers here
zoterocraft-data-view-no-chosen-type = No papers of the chosen item types here
zoterocraft-data-view-no-match = Nothing found in this collection
zoterocraft-data-view-whole = Search the whole library
zoterocraft-data-view-choose-loading = Loading…
zoterocraft-data-view-choose-unavailable = Could not list papers. Try again.
zoterocraft-data-view-choose-changed = Papers, links or settings changed. Review and press Add again.
zoterocraft-data-view-row-changed = Changed
zoterocraft-data-view-more-data =
    { $more ->
        [one] 1 more field
       *[other] { $more } more fields
    } · { $toRead ->
        [one] 1 paper will be read again
       *[other] { $toRead } papers will be read again
    } · { $covered } already covered
zoterocraft-data-view-ticked = { $n } ticked
zoterocraft-data-view-known = { $n } already in the dataset
zoterocraft-data-view-doi-known = Same DOI as a paper with data: not read
zoterocraft-data-view-opened = now also { $n } that were in the dataset already
zoterocraft-data-view-add = Add { $count } papers
zoterocraft-data-view-add-one = Add 1 paper
zoterocraft-data-view-apply = Apply changes
zoterocraft-data-view-no-pdf = No PDF
zoterocraft-data-view-version-preprint = Preprint
zoterocraft-data-view-version-published = Published
zoterocraft-data-view-version-accepted = Accepted
zoterocraft-data-view-version-supplement = Supplement
zoterocraft-data-view-proposal-out = Previously taken out
zoterocraft-data-view-accept = Accept
zoterocraft-data-view-cancel = Cancel
zoterocraft-data-view-state = State
zoterocraft-data-view-paper = Paper
zoterocraft-data-view-unknown-paper = Paper details unavailable
zoterocraft-data-view-unknown-field = Unknown field
zoterocraft-data-view-unread-value = Not looked for yet
zoterocraft-data-view-unreported-value = The paper does not report it
zoterocraft-data-view-open-value = To be verified: { $answers }
zoterocraft-data-view-open = To be verified
zoterocraft-data-view-state-checked = Checked
zoterocraft-data-view-state-checked-added =
    { $count ->
        [one] Checked, { $count } new value
       *[other] Checked, { $count } new values
    }
zoterocraft-data-view-state-not-checked = Not checked
zoterocraft-data-view-state-doubtful = In doubt
zoterocraft-data-view-state-to-read = Waiting to be read
zoterocraft-data-view-state-nothing = No laser result
zoterocraft-data-view-state-none-left = No results in this dataset
zoterocraft-data-view-state-results = Has results
zoterocraft-data-view-state-gone = No longer in Zotero
zoterocraft-data-view-state-result-removed = This result was removed.
zoterocraft-data-view-state-result-unavailable = This result is unavailable.
zoterocraft-data-view-answer-for-result = { $subject }: { $text }
zoterocraft-data-view-state-duplicate = Duplicate paper
zoterocraft-data-view-state-locked = Locked by data this version cannot read
zoterocraft-data-view-state-waiting = New reading to review
zoterocraft-data-view-state-conflict = Conflicting results
zoterocraft-data-view-same-doi = These items have the same DOI. Merge them in Zotero, do not delete any. The items listed below hold data.
zoterocraft-data-view-merged = This paper was merged in Zotero. Two results may describe the same experiment.
zoterocraft-data-view-other-outside = The other copy is outside this dataset.
zoterocraft-data-view-other-paper = Show the other copy
zoterocraft-data-view-unsaved = Unsaved edits
zoterocraft-data-view-by-hand = Enter a result by hand
zoterocraft-data-view-previous = Previous result
zoterocraft-data-view-next = Next result
zoterocraft-data-view-close = Close
zoterocraft-data-view-renew = Show the present state
zoterocraft-data-view-stale = This paper has changed since you opened this result.
zoterocraft-data-view-reading-gone = The new reading used in this draft is no longer available. Use “Undo this edit” on each value taken from it before saving.
zoterocraft-data-view-check = Mark row as checked
zoterocraft-data-view-review-row = Check…
zoterocraft-data-view-correct = Correct…
zoterocraft-data-view-save = Save
zoterocraft-data-view-give-up = Discard edits
zoterocraft-data-view-take-out = Take out of this dataset
zoterocraft-data-view-remove = Remove result
zoterocraft-data-view-ask-remove = Remove this result from every dataset? The AI cannot add this same result again.
zoterocraft-data-view-yes = Yes
zoterocraft-data-view-no = No
zoterocraft-data-view-page = Page { $page }
zoterocraft-data-view-not-reported = Not reported
zoterocraft-data-view-take-back = Undo this edit
zoterocraft-data-view-undo-place = Undo source change
zoterocraft-data-view-current-value = Now: { $value }
zoterocraft-data-view-current-value-empty = No value is saved for this field.
zoterocraft-data-view-draft-blocks-remove = Save or discard your edits before removing this result.
zoterocraft-data-view-earlier-place = Source of the earlier value
zoterocraft-data-view-confirm-place = Confirm this source
zoterocraft-data-view-remove-place = Remove this source
zoterocraft-data-view-place-confirmed = Source confirmed
zoterocraft-data-view-place-removed = Source removed from draft
zoterocraft-data-view-take-fields = Use ticked fields
zoterocraft-data-view-take-answer = Use this answer
zoterocraft-data-view-conflicting-evidence = Conflicting evidence
zoterocraft-data-view-doubt-not-on-page = The value could not be found on the cited page.
zoterocraft-data-view-doubt-other-quantity = The value appears beside a different quantity on the cited page.
zoterocraft-data-view-doubt-from-figure = The value was read from a figure and needs checking.
zoterocraft-data-view-doubt-page-without-text = The cited page has no readable text to check.
zoterocraft-data-view-doubt-outside-limits = The value is outside the expected range for this quantity.
zoterocraft-data-view-doubt-contradiction = This value and another value in the result cannot both be right.
zoterocraft-data-view-doubt-to-verify = The paper contradicts itself here. Choose an answer, or enter a value.
zoterocraft-data-view-doubt-unread-pages = Some pages could not be read, so there may still be a laser result.
zoterocraft-data-view-fault-bad-number = Enter a number or a range from low to high.
zoterocraft-data-view-fault-comma = Use a decimal point instead of a comma.
zoterocraft-data-view-fault-no-unit = Add the unit shown in the paper.
zoterocraft-data-view-fault-other-unit = Use a unit for this quantity and the same unit at both ends of a range.
zoterocraft-data-view-fault-unknown-choice = Enter one of the choices for this field.
zoterocraft-data-view-fault-too-long = Shorten this entry before saving.
zoterocraft-data-view-fault-unknown-field = This field is no longer available.
zoterocraft-data-view-nothing-to-look = There are no papers to look at.
zoterocraft-data-view-take = Add as a separate result
zoterocraft-data-view-dismiss = Dismiss
zoterocraft-data-view-dismiss-run-by = Dismiss readings from { $client } · { $run }…
zoterocraft-data-view-ask-run =
    { $count ->
        [one] Dismiss the { $count } reading shown for this run?
       *[other] Dismiss the { $count } readings shown for this run?
    }
zoterocraft-data-view-keep = Keep this result
zoterocraft-data-view-keep-removed = Keep the result removed
zoterocraft-data-view-taken-out = Taken out of this dataset
zoterocraft-data-view-put-back = Put back
zoterocraft-data-view-answer-saved = Saved.
zoterocraft-data-view-answer-changed = The data changed. Review the current data before trying again.
zoterocraft-data-view-answer-open = A value is still to be verified. Choose an answer or enter a value, then check the result.
zoterocraft-data-view-answer-not-ready = A new result needs a name, at least one value, and a paper title from Zotero. If you are editing a result, check the values and any new readings you used.
zoterocraft-data-view-answer-draft = This result has a draft. Save or discard the edits first.
zoterocraft-data-view-answer-refused = The data could not accept this change.
zoterocraft-data-view-answer-not-now = The data are temporarily unavailable. Try again when they are open.
zoterocraft-data-view-answer-failed = Saving was interrupted.
zoterocraft-data-view-place-opened = The PDF opened at this page.
zoterocraft-data-view-place-other-file = The PDF has changed. Check the source in the current file.
zoterocraft-data-view-place-missing = The PDF is missing or no longer belongs to this paper.
zoterocraft-data-view-place-unknown = Zotero could not confirm that the PDF opened.
zoterocraft-data-view-loading = Opening the data…
zoterocraft-data-view-result-counts =
    { $total ->
        [one] { $total } result
       *[other] { $total } results
    } · { $checked } checked · { $not-checked } not checked · { $doubtful } in doubt
zoterocraft-data-view-service-running = AI service on · Port { $port }
zoterocraft-data-view-service-off = AI service off
zoterocraft-data-view-service-port-in-use = The AI service stopped because its port is in use.
zoterocraft-data-view-service-failed = The AI service could not start.
zoterocraft-data-view-written-again =
    { $count ->
        [one] Restored { $count } missing change to the history.
       *[other] Restored { $count } missing changes to the history.
    } No action is needed.
zoterocraft-data-view-database-recovered = The data were restored from the history.
zoterocraft-data-view-unfinished = An unfinished change was found when opening the data.
zoterocraft-data-view-may-be-lost = The last change may be missing.
zoterocraft-data-view-unrecognized-entries =
    { $count ->
        [one] This version could not read { $count } record.
       *[other] This version could not read { $count } records.
    }
zoterocraft-data-view-stop-locked = The data are already open elsewhere.
zoterocraft-data-view-stop-damaged = The data could not be recovered from their files.
zoterocraft-data-view-stop-newer = These data need a newer version of Zotero Craft.
zoterocraft-data-view-stop-no-access = Zotero Craft could not read or write the data files.
zoterocraft-data-view-stop-disk-full = The disk is full.
zoterocraft-data-view-may-have-saved = The last change may already be there after opening again. Review the data before repeating it.
zoterocraft-data-view-open-again = Open again
zoterocraft-data-view-drawing-failed = The Data view could not be displayed.
zoterocraft-data-view-action-unavailable = The Data view could not complete this action.
zoterocraft-data-view-name-required = Enter a name for the dataset.
zoterocraft-data-view-take-fields-unavailable = Choose fields from one waiting reading. Undo any fields taken from a different reading first.
zoterocraft-data-view-field-operation-mode = Operation mode
zoterocraft-data-view-field-geometry = Geometry
zoterocraft-data-view-field-gain-medium = Gain medium
zoterocraft-data-view-field-architecture = Architecture
zoterocraft-data-view-field-wavelength = Laser wavelength
zoterocraft-data-view-field-output-power = Average output power
zoterocraft-data-view-field-incident-pump-power = Incident pump power
zoterocraft-data-view-field-launched-pump-power = Launched pump power
zoterocraft-data-view-field-absorbed-pump-power = Absorbed pump power
zoterocraft-data-view-field-pump-power = Pump power, basis not stated
zoterocraft-data-view-field-threshold-power-incident = Threshold, incident pump power
zoterocraft-data-view-field-threshold-power-launched = Threshold, launched pump power
zoterocraft-data-view-field-threshold-power-absorbed = Threshold, absorbed pump power
zoterocraft-data-view-field-threshold-power = Threshold, basis not stated
zoterocraft-data-view-field-slope-efficiency-incident = Slope efficiency, incident pump power
zoterocraft-data-view-field-slope-efficiency-launched = Slope efficiency, launched pump power
zoterocraft-data-view-field-slope-efficiency-absorbed = Slope efficiency, absorbed pump power
zoterocraft-data-view-field-slope-efficiency = Slope efficiency, basis not stated
zoterocraft-data-view-field-optical-efficiency-incident = Optical efficiency, incident pump power
zoterocraft-data-view-field-optical-efficiency-launched = Optical efficiency, launched pump power
zoterocraft-data-view-field-optical-efficiency-absorbed = Optical efficiency, absorbed pump power
zoterocraft-data-view-field-optical-efficiency = Optical efficiency, basis not stated
zoterocraft-data-view-field-pulse-duration = Pulse duration
zoterocraft-data-view-field-repetition-rate = Repetition rate
zoterocraft-data-view-field-pulse-energy = Pulse energy
zoterocraft-data-view-field-peak-power = Peak power
zoterocraft-data-view-field-pulse-shape = Pulse shape
zoterocraft-data-view-field-beam-quality = Beam quality M²
zoterocraft-data-view-position = { $position } of { $total }

zoterocraft-data-view-dataset-review-count = { $count } to look at
zoterocraft-data-view-dataset-nothing-to-look = Nothing to look at
zoterocraft-data-view-empty-choice = Not filled in
zoterocraft-data-view-open-page = Open page { $page }
zoterocraft-data-view-pdf-number = PDF { $number }
zoterocraft-data-view-figure = Figure { $number }
zoterocraft-data-view-table-part = Table { $number }
zoterocraft-data-view-other-values = Other values in this row: { $values }
zoterocraft-data-view-read-again-by = { $client } read this paper again.
zoterocraft-data-view-reading-runs = Reading runs
zoterocraft-data-view-review-remove = Remove…
zoterocraft-data-view-choice-cw = CW
zoterocraft-data-view-choice-q-switched = Q-switched
zoterocraft-data-view-choice-mode-locked = Mode-locked
zoterocraft-data-view-choice-gain-switched = Gain-switched
zoterocraft-data-view-choice-other = Other
zoterocraft-data-view-choice-waveguide = Waveguide
zoterocraft-data-view-choice-bulk = Bulk
zoterocraft-data-view-choice-thin-disk = Thin disk
zoterocraft-data-view-choice-slab = Slab
zoterocraft-data-view-choice-single-crystal-fibre = Single-crystal fibre
zoterocraft-data-view-choice-fibre = Fibre
zoterocraft-data-view-choice-oscillator = Oscillator
zoterocraft-data-view-choice-amplifier = Amplifier
zoterocraft-data-view-choice-gaussian = Gaussian
zoterocraft-data-view-choice-sech2 = Sech²
