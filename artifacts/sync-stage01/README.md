# Stage 0/1 validation and diagnostics

> Historical record of the snapshot synchronization through 0.21.0. The scripts and samples named here are in Git at e536656.

This round preserves canonical v2, field conflict rules, guarded remote writes,
full validation and the separate local-storage worker. It does not implement
selective downloads, local rebase, scheduler optimization or worker reuse.

## Baselines

The pre-change working source, diff and beta.8 XPI were saved to ignored
`.scaffold/baselines/sync-stage01-20260914-151235/`. `manifest.json` records
the Git base, hashes of 352 source/document files, archive hash and the actual
XPI manifest version. It excludes environment files, profiles and debug exports.
`historical-packages.json` verifies retained beta.6/7 XPI versions and hashes.
The existence of these packages does not reproduce their historical network
performance or establish that a reconstructed source tree is byte-identical.

## Measurement boundaries

Debug level 3 emits `[Citation Tracker sync]` JSON records:

- `run` is process-local correlation; `attempt` counts retries within that run.
  Elapsed time does not restart on retry. Automatic and manual/maintenance
  triggers are distinguished; local versus Realtime scheduling origins remain
  combined until the scheduler phase.
- Each hosted operation has start/end, duration and success. A client operation
  includes response parsing and validation, and is not pure network time.
  Counting these starts gives client-operation counts, not HTTP packet counts.
- Received and acknowledged snapshots include their already-verified hash,
  revision and generation. Match a sender's `after-upload` hash with a receiver's
  `snapshot-observed`, then locate that receiver's `local-applied`. No new hash
  of the whole state is calculated solely for logging.
- `local-captured`, `local-applied` and `local-mutation-committed` identify
  local revisions and structural mutation kinds. Combine these with
  `retry-local-change` to distinguish read-state, monitoring and check-result
  commits without logging a paper path, title, DOI or payload.
- Apply enqueue/dequeue and storage admission expose the two queues. Global
  `storage-*` records split queue waiting, preparation and atomic publication
  by local revision. Publication includes verification; stale-file cleanup and
  downstream notifications finish afterward.
- Worker constructor time, synchronous `postMessage` time, worker-reported
  compute duration and total round trip are separate. The remaining round-trip
  time combines worker loading, deserialization, result transfer and main-thread
  scheduling. Constructor duration is **not** total startup cost. Worker compute
  uses its own duration, not subtraction of different performance clock origins.
- `payloadCodeUnits` counts verified JSON text UTF-16 units, avoiding another
  large serialization/encoding allocation. It is **not** wire bytes, compression
  size or full HTTP response size. Peak memory and exact wire bytes still require
  dedicated profiling; these logs must not be presented as those measurements.

No change to settings UI is required. Use Zotero's existing debug logging and
export after a short reproducible sequence. Do not commit the raw exports.

```powershell
node artifacts/sync-stage01/summarize-trace.mjs <computer-a-debug.htm> <computer-b-debug.htm>
```

The script accepts text or HTML exports, groups events by run and keeps only
the structural diagnostic fields. It reports malformed records rather than
silently treating incomplete logs as complete traces. Files are labeled `file1`
and `file2`, so their absolute paths are not repeated in the output.

## Real-device capture procedure (pending)

1. Record both actual add-on versions, direction, approximate dataset size and
   network conditions. Establish that both are idle and connected.
2. Enable debug logging on both devices. Start monitoring one paper on the
   sender, allow the initial check and sync to settle, then cancel monitoring.
3. Repeat in the opposite direction. Include a separate single-read change,
   no-change sync and a change overlapping a background citation check.
4. Record local operation completion and remote UI visibility independently.
   Snapshot correlation proves which baseline was seen, but application timing
   alone does not prove that the UI has finished repainting.
5. Keep sample counts and failures. Compare the same sequence against the
   preserved beta.8; do not subtract absolute device clocks without verifying
   their synchronization or claim a representative P95 from a few observations.

No new real-device measurement has been performed in this implementation round.
The reported 13-second regression remains unresolved until measured again and
the subsequent download/retry work is validated.

## Cancellation contract

Session changes invalidate captured sync guards immediately, before credential
I/O. Configuration identity is also checked at asynchronous boundaries. A late
login/restore cannot install or return the old context; credential mutations are
serialized so sign-out removal follows an already-started token save. Runtime
shutdown invalidates sync and authentication before awaiting other subsystems.

Hosted apply checks the guard at business-queue dequeue and again inside the
storage mutator. Executing that synchronous mutator is the admission boundary:
preparation and atomic publication then complete, without terminating the storage
worker. Committed state still refreshes local views; a cancelled context cannot
schedule newly monitored checks or initiate its subsequent hosted upload.
Already-sent network writes cannot be recalled. Cancellation does not claim the
server rejected them; a later authorized sync reconciles the persisted state.

Regression coverage includes both apply queues, late worker results, cancellation
with authentication failure, a write already sent, an admitted real local-store
commit, refresh-account mismatch, delayed credential saves, late sign-in/restore,
shutdown, and immediate sign-out followed by shutdown. Tests run in the isolated
Zotero test profile, not either daily profile.

Final beta.9 verification: `npm run verify` exited successfully with lint,
517 isolated Zotero tests, TypeScript and production-bundle checks. The trace
analyzer was exercised with a synthetic HTML export containing two attempts,
a local mutation and a storage commit. The package manifest and both worker
assets were verified; the current package digest is recorded in CODEX_HANDOFF.md.

## Rollback

Install the preserved beta.8 package to roll back code. Do not restore an old
state backup over new user changes. There is no persisted format change or cloud
migration in this round. The baseline has the older cancellation risks described
in the review; rollback does not imply those risks have been resolved.
