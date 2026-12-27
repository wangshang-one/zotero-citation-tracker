# One way to keep the state (item `storage-sync`, stage 3)

The tracker store is the only state in every build since the removal of the JSON importer. Version 0.25.0 is the last release that can take over files of 0.21.0 or earlier.

**Fact this rests on** (the user, 2026-12-27): they alone use the plugin, on two computers, both on 0.25.0 with the store. No computer has old data that was not taken over. The published 0.25.0 can still take it over, and Git keeps the code.

## Dissection

- **Core.** The running store, its recovery and its synchronization go on, and so does what `tracker.read.api.v1` says. A lost store is never taken for a new installation: it would run empty without a word. A store that cannot be looked at is never taken for a lost one: an empty start would stand over data that is there.
- **Support.** The receipt, the sign that a store was here. Session, transport, Realtime channel and schedule.
- **Edges.** A computer that has old data and no store: the plugin stays off and names 0.25.0. No file or preference of the old state is changed for it.

## Starting the store

The receipt lives in `citation-tracker/local-state-v1/imported.json` under the profile. Its presence counts even if damaged. The database lives in `citation-tracker` under the Zotero data directory. See [the contract](../../src/modules/trackerStore/runtimeContract.ts).

1. The receipt or the store directory requires an existing store. Its disappearance calls for the recovery question even when the directory is empty.
2. Without either, any entry in the old folder, a user value for any of the seven component preferences, or a folder named after the store with `.importing` appended stops startup and points to 0.25.0. Earlier synchronized Zotero settings are left alone.
3. Otherwise open a new store. After either successful opening write a missing version 2 receipt before publishing the runtime or starting synchronization. Keep every existing receipt and all old data. The receipt keeps its form, so that 0.25.0 still reads it.
4. Only an explicit absence counts: the system's own "not found", never a check that also says no when the look is refused. A refused look stops startup without a question. Check the database, copy, log and their companions before creating scratch files. A receipt failure closes the store. The next start repeats the checks and finds the store directory.
5. A recovery is announced as soon as the store is open, before the receipt can fail.
6. The claim of the store is given back only when its native connection is known to be closed. Otherwise it stays until Zotero ends.

## Critical cases

On real files, in `test/trackerStore/firstStart.test.ts`, `trackerStoreDurability.test.ts` and `scripts/test-startup-shutdown.mjs`: a new installation; killed between the store and the receipt; receipt and store; receipt without a store; store without a receipt; each trace of old data alone, through the real `hooks.ts`; a look that is refused, at once or only later; a receipt that cannot be written; an opening or closing that fails; the old files byte for byte as before.

Faults the tests must catch: an existing store not required; the receipt written before the store; old data not looked for; an error taken for "not there".

## Accepted

- A new user whose very first opening is killed after the folder was made gets the question about a missing store. Nothing is lost, and starting empty is the right answer there.
- A store whose receipt was lost, followed by 0.25.0 at once: 0.25.0 stays off and changes nothing. One start of this version writes the receipt.
- When the opening fails after a recovered file is in place, the recovery itself is not announced.
- A setting of the versions before 0.21.0 that still waits in Zotero's synchronized settings is not looked for.
