# One way to keep the state (item `storage-sync`, stage 3)

The tracker store is the only state in every build since the removal of the JSON importer. Version 0.25.0 is the last release that can take over files of 0.21.0 or earlier.

**Fact this rests on** (the user, 2026-12-27): they alone use the plugin, on two computers, both on 0.25.0 with the store. No computer has old data that was not taken over. The published 0.25.0 can still take it over, and Git keeps the code.

## Dissection

- **Core.** The running store, its recovery and its synchronization go on, and so does what `tracker.read.api.v1` says. A lost store is never taken for a new installation: it would run empty without a word. A store that cannot be looked at is never taken for a lost one: an empty start would stand over data that is there.
- **Support.** The receipt, the sign that a store was here. Session, transport, Realtime channel and schedule.
- **Edges.** A computer that has old data and no store: the plugin stays off and names 0.25.0. No file or preference of the old state is changed for it.

## Starting the store

The receipt lives in `zotero-craft/local-state-v1/imported.json` under the profile. Its presence counts even if damaged. The database lives in `zotero-craft` under the Zotero data directory, or under a former name ([below](#the-names-of-the-folders)). See [the contract](../../src/modules/trackerStore/runtimeContract.ts).

1. The receipt or the store directory requires an existing store. Its disappearance calls for the recovery question even when the directory is empty.
2. Without either, any entry in the old folder, a user value for any of the seven component preferences, or the folder `citation-tracker.importing` beside the store stops startup and points to 0.25.0. Earlier synchronized Zotero settings are left alone.
3. Otherwise open a new store. After either successful opening write a missing version 2 receipt before publishing the runtime or starting synchronization. Keep every existing receipt and all old data. A new receipt is called `zotero-craft-import`; one that is there keeps its former name.
4. Only an explicit absence counts: the system's own "not found", never a check that also says no when the look is refused. A refused look stops startup without a question. Check the database, copy, log and their companions before creating scratch files. A receipt failure closes the store. The next start repeats the checks and finds the store directory.
5. A recovery is announced as soon as the store is open, before the receipt can fail.
6. The claim of the store is given back only when its native connection is known to be closed. Otherwise it stays until Zotero ends.

## The names of the folders

The user had the plugin renamed and wants every folder of it named after it, by itself and with 0.26.0 (2026-12-28). They use it on two computers and put the newest version on both, so nothing is done for going back to an older one.

| What                                                                                          | Former name        | Name now       |
| --------------------------------------------------------------------------------------------- | ------------------ | -------------- |
| The store, in the Zotero data directory                                                       | `citation-tracker` | `zotero-craft` |
| Receipt and caches, in the profile                                                            | `citation-tracker` | `zotero-craft` |
| The id of this computer, in the folder for local data of programs (on Linux `~/.local/share`) | `Citation Tracker` | `Zotero Craft` |

- **Core.** The files of a store are never apart, never copied and deleted, and never replaced by an empty store. Which of two stores is the right one is never guessed.
- **Support.** The receipt and the id of the computer come along: with a new id it would be another computer to the synchronization.
- **Edges.** A renaming is refused (a virus scanner, a backup): the former folder is used as before, and the next start tries again.

The start settles the three folders before it looks for anything in them, the store first. Each look counts only an explicit absence; one that is refused stops the start as in point 4 above.

1. The former one is not there: the new name is used.
2. Only the former one is there: it is renamed by `nsIFile.renameTo(null, <new name>)`, one call of the system that moves the folder whole or not at all. Not `IOUtils.move`: on Windows Firefox answers a refused move of a folder by moving file after file, which could part the database from its log. Afterwards both names are looked at again, whatever the call answered: the one that is there is used, and with none or both the start stops.
3. Both are there: for the store the start stops with the message of a failed opening, and the error log names both; nothing is changed. That takes an act by hand. Of the other two the one with the receipt or the id is used, the new one if both have it or neither (the version before can still leave a cache under the former name when it ends); nothing is changed.

Where the profile and the Zotero data are one folder, the store and the receipt lie in the same one: it is settled once, and the receipt takes the answer of the store. The place for files being imported is named by itself and not after the store's folder.

Right before the store is renamed, with nothing awaited between, the claims of this Zotero are asked. The registry of claims has a former name too (`NEW_NAMES_DESIGN.md`), and both are asked. While the version before still has the store open (it was removed without a restart), nothing is renamed in this start, all former folders are used, and the claim stops the start as it does today.

A process killed at any point leaves each folder under one of its two names, with every file in it. A folder that is a link is renamed as the link that it is; one whose target is gone counts as absent, or, on Windows, where the system answers the look with another error, stops the start as a refused look. Messages name the folder in use. All other names of the plugin: `NEW_NAMES_DESIGN.md`.

When all three folders have their new names on both computers, looked at there, the former names and this renaming go out of the code (`ROADMAP.md`).

## Critical cases

On real files, in `test/trackerStore/firstStart.test.ts`, `trackerStoreDurability.test.ts` and `scripts/test-startup-shutdown.mjs`: a new installation; killed between the store and the receipt; receipt and store; receipt without a store; store without a receipt; each trace of old data alone, through the real `hooks.ts`; a look that is refused, at once or only later; a receipt that cannot be written; an opening or closing that fails; the old files byte for byte as before.

The names of the folders, on real files in `test/trackerStore/folderNames.test.ts`: every state above for each folder; every file byte for byte the same after the renaming, unknown ones and `set-aside` included, and the store opens with its data, the same receipt and the same id of the computer; a file held open by another program on Windows, released before the next start; killed before, between and after the renamings; the claim of an open store in the former folder; a refused look at either name; a link; the folder that the messages name; the real places of `productionRuntimeEnvironment`.

Faults the tests must catch: a new store beside a former one; files moved one by one; one of two stores taken; a refused renaming that stops the plugin or starts empty; a new id of the computer; an existing store not required; the receipt written before the store; old data not looked for; an error taken for "not there".

## Accepted

- A new user whose very first opening is killed after the folder was made gets the question about a missing store. Nothing is lost, and starting empty is the right answer there.
- A store whose receipt was lost, followed by 0.25.0 at once: 0.25.0 stays off and changes nothing. One start of this version writes the receipt.
- When the opening fails after a recovered file is in place, the recovery itself is not announced.
- A setting of the versions before 0.21.0 that still waits in Zotero's synchronized settings is not looked for.
- Two folders with different ids of the computer: the one under the new name counts. That takes going back to an older version, which the user has ruled out; the worst is one more computer in the synchronization.
- A store folder that is a link to a disk which is away, and no receipt either: outside Windows the start takes it for a new installation. The data on that disk are untouched, and when it is back the start finds two stores and stops.
- Data of 0.21.0 or older and no store at all: their folder gets the new name too, so 0.25.0, which the message sends the user to, finds them only after the folder has its former name again. Neither computer of the user is in this state, and nothing is lost. The same without the question about them, when a folder with the new name stands in the profile already: the start is that of a new installation, and the old files stay where they are.
- A receipt without a store leaves an empty folder with the new name. If the former store comes back later (from a backup), the start stops because of two, until the empty one is removed by hand.
- A link that the user made from the store into the plugin's folder in the profile: renaming that folder breaks it. Every file stays, the start stops, and the link has to be made anew.
