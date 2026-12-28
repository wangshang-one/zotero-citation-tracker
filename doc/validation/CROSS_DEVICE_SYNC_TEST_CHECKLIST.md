# Cross-device synchronization test checklist

> Historical record of synchronization through 0.21.0. The snapshot client has been removed. See the [store protocol](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#sync-protocol) and the [setup guide](../guides/SUPABASE_SYNC_SETUP.md).

The per-device snapshots named here are the synchronization of versions up to 0.21.0. Every
build now has [the synchronization of the tracker store](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#sync-protocol);
which scenarios carry over is part of `storage-sync` in
[the roadmap](../../ROADMAP.md#storage-sync).

What a validation of authenticated Supabase per-device snapshot
synchronization would have to cover, if one is ever run. It is not a release
gate and never blocked a version: the feature is opt-in, ships unconfigured,
and cannot start unless a user supplies their own Supabase project. Until this
matrix is recorded, the feature is simply described as untested.

Older automated and platform results are isolated in
[Historical observations](#historical-observations), not mixed into current checks. Record new results in the commit
message and, for a release, in its CHANGELOG validation, linking detailed evidence where needed; do not maintain a
second current result ledger here.

## Safety boundary

- Use a dedicated Supabase test project or test account. Do not alter production
  rows to simulate failures.
- Install the same candidate XPI on both devices and use Zotero libraries that
  are already synchronized normally, so matching item and collection keys exist
  on both devices.
- Never edit Zotero metadata, tags, notes, collection names, attachments, or
  `zotero.sqlite` to prepare a test.
- Never record the Supabase publishable key, password, access token, or refresh
  token in this document, screenshots, logs, or issues.
- Developer Tools snapshots are diagnostic files, not the hosted transport.
- The obsolete `citation-tracker.sync.json` and folder-based v2 device layout
  are not supported runtime inputs and must not be created by the plugin.
- Record every unexpected result before retrying.

## Test record

Copy these fields into the run evidence with the actual candidate and devices;
do not fill this maintained checklist as a second results ledger.

| Field                       | Device A | Device B |
| --------------------------- | -------- | -------- |
| Operating system            |          |          |
| Zotero version              |          |          |
| Citation Tracker version    |          |          |
| Device ID shown in settings |          |          |
| Zotero library used         |          |          |
| Supabase project reference  |          |          |
| Hosted test account         |          |          |
| Time zone / clock verified  |          |          |

Before starting, confirm that both settings panes show **Hosted account:
Signed in** and that the device IDs are different.

### Historical v2 snapshot normalization

1. Upgrade every active installation to the same candidate before resuming
   synchronization; do not keep an older client writing concurrently.
2. Retain the existing hosted rows and run **Sync Now** on Device A.
3. Confirm Device A accepts an older v2 row that lacks only
   `coverageRecords`, preserves its synchronized state, and rewrites only its
   own row in current canonical form.
4. Run **Sync Now** on Device B and confirm it performs the same one-time
   normalization for its own row.
5. Run a second no-change pass on both devices and confirm revisions and
   generations no longer advance.
6. Confirm a deliberately damaged test row (bad hash or any other missing
   field) is rejected rather than normalized.

Expected: no hosted row is deleted, no other device's row is rewritten, and
the one historical encoding exception does not admit malformed snapshots.

## 1. First-device bootstrap

1. Sign in on Device A with the dedicated hosted test account.
2. Run **Sync Now** once.
3. Confirm that the local Citation Tracker state remains intact.
4. In the Supabase dashboard, confirm that the account has one device and one
   snapshot row for Device A.
5. Confirm that no shared synchronization JSON file is created locally.

Expected: one valid Device A snapshot, a successful status, and no changes to
original Zotero data.

## 2. Second-device join

1. Sign in to the same hosted account on Device B.
2. Run **Sync Now** on Device B, then once on Device A.
3. Confirm that the hosted account has two different device rows and two
   snapshots using the same document lineage.
4. Confirm that both devices converge on paper targets, collection targets, and
   citation records.

Expected: each installation writes only its own snapshot row; neither device
rewrites or deletes the other device's row.

## 3. Alternating manual edits while both Zotero processes remain open

Set both devices to manual sync mode. Perform one change at a time: run
**Sync Now** on the device where the change was made and wait for success,
then run **Sync Now** on the receiving device and inspect the result before
continuing. A receiving-device sync cannot fetch a change that the sending
device has not uploaded.

1. Monitor a paper on Device A; verify it appears on Device B.
2. Monitor a different paper on Device B; verify it appears on Device A.
3. Stop monitoring one target on Device A; verify Device B does not resurrect
   it.
4. Mark a citing work read on Device B; verify the read state survives the next
   Device A sync.
5. In the disposable library, move or add a monitored paper to a collection.
   Let normal Zotero synchronization propagate that membership first, then
   complete the sending/receiving passes above and confirm the collection-tree
   reminder on both devices. Citation Tracker does not synchronize Zotero
   collection membership.
6. Stop monitoring that paper and confirm the reminder disappears on both
   devices when the collection contains no other monitored papers.

Expected: deterministic convergence with no lost targets, resurrected
tombstones, or stale unread state.

### Local edits while synchronization is in flight

Use a test-only network throttle or breakpoint so the hosted read remains in
progress. Do not alter hosted rows manually.

1. Start **Sync Now** on Device A, change a paper's monitoring state before the
   hosted read completes, then release the request.
2. Repeat while selecting **Mark as Read** for an unread citing work in Citations
   Center. The UI does not provide a mark-as-unread action.
3. Repeat while a citation check discovers a work absent from an established
   baseline and adds it as unread; an initial baseline check is not this case.
4. Repeat while **Recheck Citation Availability** changes the paper's coverage
   result.
5. After every case, confirm the stale attempt is not applied, the guarded
   transaction restarts from the new local state, and Devices A and B converge.
6. Keep producing a local change during three consecutive attempts and confirm
   that synchronization stops with a retry-pending conflict instead of looping
   or applying an older state.

Expected: no local monitoring, read, citation, or coverage change is rolled
back by a sync that started earlier; retries are bounded and use the unchanged
canonical-v2 schema.

### Preexisting local coverage initialization

1. On Device A, use a profile whose local coverage state already records a
   DOI as absent from OpenAlex while its canonical v2 document lacks that paper
   path under `coverageRecords`.
2. Run hosted synchronization on Device A and then Device B.
3. Confirm Device B enters the unavailable state directly: the status cell is
   empty by default and reveals the OpenAlex mark with a question mark and the explanation on hover. It must not
   show the unverified ellipsis or require another OpenAlex request.
4. Repeat with a newer coverage conclusion already present in any hosted
   snapshot and confirm the local initialization candidate does not replace it.
5. Repeat after changing the Zotero item's DOI and confirm the stale local
   conclusion is not initialized.
6. Interrupt the hosted write, confirm the completion marker is not advanced,
   then retry and confirm initialization completes exactly once.

Expected: this is a one-time canonical-v2 initialization, not a permanent
second source of truth. Missing valid records converge without overwriting
hosted state or generating redundant OpenAlex requests.

## 4. Both devices in automatic mode

1. Select **Automatic sync** and the 1-minute interval on both devices.
2. Keep both Zotero processes open.
3. Monitor a new paper on Device A without pressing **Sync Now**.
4. Wait for Device A to upload and Device B to complete its next interval; note
   both displayed success times and confirm the target appears on Device B.
5. Stop monitoring that paper on Device B, again without pressing **Sync Now**.
6. Wait for Device A to receive the removal and confirm it is not resurrected.
7. Make independent changes on both devices between intervals and leave both
   installations running for at least three intervals.
8. Confirm in Supabase that idle passes do not continuously advance revisions
   or generations when durable state has not changed.

Expected: changes converge after the sending device's upload and the receiving
device's subsequent read, each installation writes only its own row, and no
no-op write loop occurs. Fixed intervals run after the preceding pass finishes;
delivery can include two polling waits plus transaction time. They are not a
one-interval end-to-end deadline. Before the run, choose an observation window
covering both passes and the test workload. Record local-edit, upload and
receive times. If it expires, capture scheduler/recovery state and classify
the result as a timing failure or incomplete observation with the reason;
do not silently extend the window or infer data loss from elapsed time alone.

### Realtime-triggered catch-up

1. Install the same candidate XPI on both devices, confirm the settings show
   different device IDs, and choose **Automatic
   sync** with **Real-time** selected as the sync frequency.
2. Wait for both devices to show **Real-time connection: Connected** and a
   successful baseline sync.
3. Monitor a paper on Device A and record the exact local action time.
4. Confirm that Device A uploads promptly and Device B receives the green
   indicator well before the 15-minute fallback interval, without clicking or
   monitoring another item on Device B.
5. Stop monitoring the paper on Device B and confirm that Device A receives the
   removal promptly in the reverse direction.
6. Briefly disconnect Device B, change a target on Device A, reconnect B, and
   confirm that Realtime reconnection or the fixed 15-minute internal fallback
   converges safely.
7. Confirm that self-generated snapshot events do not cause a continuous
   revision/generation write loop.

Expected: local changes request an immediate guarded upload, authenticated
events from another device request an immediate guarded catch-up, own-device
events are ignored, and interval polling still recovers missed events.

## 5. Offline and restart recovery

1. Put Device A offline and make a local Citation Tracker change.
2. While A remains offline, make a different change on Device B and allow B to
   synchronize.
3. Confirm that Device A shows a pending retry rather than reporting success.
4. Restart Zotero on Device A while that retry is pending and confirm the
   recovery status persists.
5. Reconnect A and wait for its scheduled retry, then allow B another pass.
6. Confirm that both offline and online edits survive and both devices converge.
7. After each restart, confirm that the Citation Status column, the signs
   on the icons of the collections, item and
   collection context menus, and Citations Center are available without opening
   Settings first.
8. Open and close a second Zotero main window where supported; confirm each
   window receives and removes its own styles and collection-row decoration,
   while the process-wide custom column and background services remain single.
9. Start a session restoration and immediately disable/reload the plugin in a
   disposable profile; confirm the late completion does not restart Realtime
   or reopen Citations Center after shutdown.

Expected: retryable failures use bounded persistent recovery; a restart does
not lose the pending retry; successful recovery clears the warning.

## 6. Authentication, authorization, and account isolation

Use only the dedicated test project/account:

1. Expire an access token while its refresh credential remains valid. Confirm
   the transaction can recover through its single forced-refresh path without
   an unbounded authentication loop. Separately revoke the session or reject
   the refreshed credential and confirm an actionable authentication failure.
2. Sign in again after the actionable failure and confirm synchronization
   resumes safely without discarding local state.
3. Sign in with a second Supabase user and verify that RLS prevents either user
   from reading, updating, or deleting the other user's devices and snapshots.
4. Rotate the test publishable key or temporarily use an invalid credential and
   confirm that the settings message distinguishes sign-in/configuration action
   from a retryable network outage.

Expected: account isolation holds and rejected requests do not bypass
authorization. A rejected attempt cannot apply downloaded state before it has
passed authentication and input validation. If upload still fails after the
permitted refresh/retry, preserve any earlier verified local commit and do not
report synchronization success. Reauthentication restores service through the
same guarded transaction.

## 7. Service, conflict, and integrity failures

Use safe test-only controls or automated fixtures; do not corrupt production
rows:

- temporary network or Supabase outage;
- stale same-device revision during a guarded RPC write;
- repeated revision conflict beyond the bounded retry limit;
- malformed snapshot envelope or unsupported schema;
- payload hash mismatch;
- multiple hosted document lineages;
- implausibly future-dated snapshot;
- more hosted device snapshots than the supported safety limit;
- write response whose returned hash does not match the submitted payload.

Expected outcomes depend on the phase being exercised:

- Invalid incoming snapshots, lineage or chunks block local application and
  outgoing snapshot/chunk writes for that attempt. Device registration may have
  occurred earlier; rejection does not imply zero hosted requests.
- Retryable network/service failures and conflicts use the implemented bounded
  immediate retries or scheduled recovery. Every retry revalidates its context;
  it must not force a stale overwrite. Sustained failures remain visible.
- If upload fails after local application, keep the verified local commit.
  A lost response does not prove the server rejected the write; the next attempt
  reads current hosted state before deciding what remains to be sent.
- For an unverifiable snapshot-write response, reread the authoritative own row.
  An exact match to the attempted payload, hash, revision and write metadata can
  confirm success. A missing or mismatched row must show an unverified-write
  failure, not success. Do not generalize this confirmation path to failed chunk
  verification or explicit server rejection.

Nonretryable failures show action required. Never silently repair, delete or
overwrite unsafe hosted rows, discard a valid local commit merely because a
later request failed, or repeatedly relax validation to make a retry succeed.
See [the transaction design](../design/CROSS_DEVICE_SYNC_DESIGN.md#one-transaction-for-every-mode)
and [response-confirmation fixtures](../../test/supabaseSyncTransactionV2.test.ts).

## 8. Interface and platform review

Keep Citations Center open on the receiving device during at least one target,
read-state, citation-result, and coverage synchronization. Confirm its sidebar,
Unread count/filter, paper opacity, selected-paper detail, and eligibility all
update without closing or reopening the center. Internal-only canonical,
lineage, or logical-clock updates must not cause a visible refresh.

| Platform scenario                               | Observation needed                                                               |
| ----------------------------------------------- | -------------------------------------------------------------------------------- |
| Windows to Windows, manual and automatic        | Both directions converge and no-op passes remain idle.                           |
| Offline, reconnection and restart               | State and recovery survive each distinct interruption case.                      |
| English and Simplified Chinese settings         | Labels, errors and controls remain usable at narrow widths.                      |
| macOS to/from Windows, user and group libraries | Validate platform behavior when hardware is available; otherwise record not run. |

macOS validation has not been performed here because hardware is unavailable.
These scenarios support platform and synchronization validation claims, not
release eligibility. Do not describe hosted synchronization as validated or
production-ready while the applicable device and failure matrix remains incomplete.

## Shared-work item isolation

These cases carry forward the outstanding acceptance from the archived
[beta.8 repair plan](../archive/MULTI_ITEM_CITATION_REPAIR_PLAN.md). They are requirements
for any future validation claim, not completed results or release gates.
Use an already-prepared disposable library with two distinct items P and Q
referring to the same OpenAlex work; include same-library and cross-library
variants and an item visible in multiple collections. Do not create fixtures
by altering production item metadata.

1. Give P and Q different unread sets and check times, with one shared citing
   work. Mark that work read on P on Device A, sync both ways, and confirm its
   already-known alerts clear on P and Q without clearing either item's other
   unread works or merging check histories. Add a previously unknown
   relationship after the action and confirm it can alert. Verify the affected
   portable paths converge on both devices; do not assume a global read marker
   exists for an item that was absent from Device A's current local state.
2. Keep different local/remote item histories, then alternate checks and read
   actions on both items. Confirm both portable paths survive; a no-change sync
   adds no duplicate records or repeated user mutations. Opposite edits to the
   same item follow the existing conflict rules, independently of the other item.
3. Where multiple monitoring sources already cover P, remove one source using
   supported controls. P keeps one history and Q remains independent. Review
   item deletion/restoration only in disposable data; unresolved paths must not
   silently erase the other item's history.
4. On an isolated migrated profile requiring recovery, restart while recovery
   is pending, fail a manual sync, and then complete one successfully. Failure,
   restart and mode changes must not clear the guard; successful full manual
   recovery restores writes. Retained unbound local history remains intact.
5. Separately exercise a live process losing/recovering its network, local edits
   while offline, and network loss during synchronization. Confirm eventual
   convergence without lost read state. Startup catch-up is a separate scenario
   and cannot substitute for live reconnection.
6. Repeat relevant interruption/crash and platform cases in disposable
   environments when available. Report power-loss and macOS checks separately;
   fault injection and Windows observations do not count as those real checks.

Local migration/failure coverage is owned by
[the lifecycle matrix](SYNC_STORAGE_LIFECYCLE_TEST_MATRIX.md#item-citation-migration-and-recovery).
Cache isolation, stale callbacks and UI response belong to
[the Citations Center checklist](CITATION_CENTER_TEST_CHECKLIST.md#shared-work-item-isolation).
No historical two-device observation establishes that this current matrix passed.

## Acceptance record

- Candidate XPI filename and SHA-256:
- Test dates:
- Testers:
- Supabase migration/version tested:
- Failed cases and issue links:
- Confirmed that original Zotero metadata, tags, notes, attachments, collection
  names, and `zotero.sqlite` were unchanged:
- Release decision:

## Historical observations

> Frozen excerpts retained on 2026-09-19 from earlier versions of this checklist.
> Dates, pass marks, pending work and references to release requirements below
> describe those historical runs only; none is a current candidate result or
> instruction. Current publication requirements are in the
> [release checklist](../RELEASE_CHECKLIST.md). Do not update these excerpts with new results.

### Historical environment template

This was the prefilled template, not proof of a completed run. Its version
does not establish the version used by each separately dated observation.

| Field                       | Device A | Device B |
| --------------------------- | -------- | -------- |
| Operating system            | Windows  | Windows  |
| Zotero version              |          |          |
| Citation Tracker version    | 0.16.52  | 0.16.52  |
| Device ID shown in settings |          |          |
| Zotero library used         |          |          |
| Supabase project reference  |          |          |
| Hosted test account         |          |          |
| Time zone / clock verified  |          |          |

### In-flight local edits

Automated status (2026-09-03, version 0.16.47): fixtures cover all seven
portable-state token inputs, one successful restart after an in-flight local
edit, three-attempt exhaustion without local application, and retryable failure
classification. The real two-device throttled-network cases above remain
pending.

### Manual target and citation-state path

Status: the Windows-to-Windows target and citation-state path passed on
2026-08-28. That historical run included collection targets that were exposed
by the product at the time. The current product creates direct-paper targets
only; rerun the current paper-membership indicator steps before release.

### Automatic target propagation

Status: Windows-to-Windows automatic synchronization passed its bidirectional
target propagation path on 2026-08-28 at the 1-minute interval. Device B added
a paper monitor and Device A received it automatically; Device A then removed
the monitor and Device B received the removal automatically. Neither direction
used **Sync Now** or **Check Citations**. The extended three-interval no-op and
same-target conflict checks remain pending. A separate simultaneous-edit check
also passed: each device monitored a different paper before convergence, and
both devices retained both targets after automatic synchronization.

### Realtime and restart smoke test

Status: the Windows-to-Windows bidirectional Realtime and restart smoke test
passed on 2026-08-30 with the identity-audit build. Both installations retained
distinct device IDs after restart and propagated monitoring changes in both
directions. The temporary disconnect/fallback and extended no-op-loop checks
remain pending.

### Authentication and authorization fixtures

Automated status (2026-08-30): focused fixtures cover a first rejected access
token followed by forced refresh, a second rejection that stops retrying, and
PostgREST RLS rejection classification. The v2 SQL contract also verifies that
anonymous clients cannot read tables or execute RPCs and authenticated clients
cannot bypass guarded RPC writes. The real-service account-isolation and token
rotation steps below remain required.

### Service and integrity fixtures

Automated status (2026-08-30): focused fixtures cover network and 503 failures,
bounded repeated revision conflicts, malformed/schema-1 envelopes, payload
hash mismatch, future clocks, excessive snapshot counts, and write-response
verification. The disposable-project outage and corrupted-test-row exercises
below remain required because fixtures cannot validate Supabase operational
behavior.

### Open-window UI fixtures

Automated status (2026-09-03, version 0.16.47): synchronized visible-state
changes emit one `hosted-state` invalidation, and the Citations Center routes
that event through both sidebar/index refresh and selected-detail reload. The
open-window two-device visual check remains pending.

### Historical platform results

The following pass marks are the original historical entries, not current
acceptance. Preserve them as evidence rather than carrying them into a new run.

| Combination                      | Pass | Notes                                         |
| -------------------------------- | ---- | --------------------------------------------- |
| Windows to Windows, manual       | Yes  | Passed 2026-08-28                             |
| Windows to Windows, automatic    | Yes  | Realtime/restart 2026-08-30                   |
| Windows offline/restart recovery |      | Startup catch-up passed; true offline pending |
| English settings UI              |      |                                               |
| Simplified Chinese settings UI   |      |                                               |
| Windows narrow settings layout   |      |                                               |
| macOS to Windows, user library   |      | Deferred: no macOS hardware                   |
| Windows to macOS, user library   |      | Deferred: no macOS hardware                   |
| macOS/Windows, group library     |      | Deferred: no macOS hardware                   |
