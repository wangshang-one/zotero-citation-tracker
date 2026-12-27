# One way to keep the state (item `storage-sync`, stage 3)

Until 0.21.0 the plugin kept its state in JSON files and synchronized whole snapshots ("v2"). Since 0.22.0 every build for
users runs on the tracker store and its own synchronization. The old code still stands behind the build switch
`__trackerStore__`, and the default test suite runs on it.

**Fact this rests on** (the user, 2026-12-27): they alone use the plugin, on two computers, both on 0.25.0 with the store. No
computer has old data that was not taken over. When that changes before the last step, the taking over is looked at again;
the published 0.25.0 can take over old data, and Git keeps the code.

## Dissection

**Core.** The running store, its recovery and its synchronization go on on both computers, and what `tracker.read.api.v1` says. A lost
store is not taken for a new installation: it would run empty without a word.
**Support.** Session, transport, Realtime channel, schedule; tests that show on the store what users see.
**Edges.** A computer that still has old data and no store: the plugin stays off and says that 0.25.0 takes the data over.
Settings elements, messages, diagnostics and scripts of the old way: they go. No file or preference of the user is deleted for it.

## What stays although it looks old

- **The sign that a store was here:** the receipt `local-state-v1/imported.json`. Today the import before each start sees it, and only
  therefore the store is opened with `expectExisting: true`.
- Helpers that the store uses (hash, UUID, time stamps, primitives), the session and transport of Supabase, the operation guard, the
  types of the Realtime channel, the coordination of checks. What `src/index.ts` still reaches is where the search begins, not the proof:
  `runtimePreferenceCleanup` drags parts of v2 along, and `preferences.xhtml` holds old groups without the class `old-sync` beside
  Sign Out and the choice of the mode, which are used.

## Steps, each publishable

1. **The hosted v2 synchronization goes:** snapshots, transaction, automatic and Realtime runtime, recovery, devices, storage, merge
   worker, developer import and export of v2, their controllers, elements, messages, scripts and tests. Before that, without a change
   of behaviour, the client is narrowed to account and session, and the types of the channel leave `syncRealtime.ts`.
2. **The default suite runs on the store:** the cases of behaviour move, area by area; no change of `src`.
3. **The switch, the JSON state and its import go** together with worker, conversion, comparison and their tests. The start:
   - receipt there, or a folder of the store there: open with `expectExisting: true`; a missing receipt is written after the opening;
   - neither, but a trace of old data (anything in the folder `local-state-v1`, one of the seven component preferences, or a folder
     `.importing` beside the store's place): off, with the message, and nothing written;
   - neither: a new store; the receipt is written before anything can be written to the store by a user or the synchronization.
     A look that fails is none of these: the plugin stays off, and the next start looks again. When the receipt cannot be written, the
     store is closed again and nothing starts; the next start finds the folder and goes the first way.
     Left aside: a setting of the versions before 0.21.0 that still waits in Zotero's synchronized settings. No computer has one,
     and it is not touched.
     The receipt keeps its form, so that 0.25.0 still understands it.
     The exports that only tests use since step 1 go too, with those tests: `runExclusiveSyncOperation`, `SyncOperationBusyError`,
     `SyncOperationGuard` (`syncOperation.ts`) and `subscribeLocalSyncStateChanges` (`syncInvalidation.ts`).

Step 1 also shows with the real `hooks.ts` that a start with the old settings, signed in and not, keeps the session and links no computer by
itself. The table of the cases begins before step 1.

Documents, npm scripts and CI change with the step that touches them.

## The cases of the default suite

A table by a script, before and after steps 1 to 3: file, full name, what can be observed. A case that is gone has the name of the
case that shows the same on the store, or the reason "tests only <what went>", which is never the reason for something users see. The
checker reads the table, and tries faults in the moved areas. Executed and pending are counted apart.

## Class

Steps 1 and 2 normal: one model writes, another checks. Step 3 critical, because the start decides there whether a store is there: tests
first, reviewed before the code, a fault check, one review.
Critical tests of step 3, on real files: new installation; killed between the store and the receipt; receipt and store; receipt, store gone
(the question, no empty start); store without a receipt; each trace of old data alone, through the real `hooks.ts` with its clean-up of preferences; a look that fails; a receipt that cannot be written; the old files byte for byte as before.
`scripts/test-startup-shutdown.mjs` shows the production start (2026-12-27).
Faults: `expectExisting` always false; the receipt written before the store; old data not looked for; an error taken for "not there".

## Not here

No change of the store's form or of the server; `doi-corrected`; Zotero 11; `paper-data`.
