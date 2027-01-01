# One way to keep the state (item `storage-sync`, stage 3)

The tracker store is the only state in every build since the removal of the JSON importer. Version 0.25.0 is the last release that can take over files of 0.21.0 or earlier, and 0.26.0 the last that takes over what stands under the former name of the plugin, Zotero Citation Tracker.

**Fact this rests on** (the user, 2026-12-27): they alone use the plugin, on two computers with the store. No computer has old data that was not taken over. The published 0.25.0 can still take it over, and Git keeps the code. Both computers were looked at with 0.26.0 on 2026-12-29: every folder, setting and log has the new name, and both have synchronized.

## Decided by the user

Binding until the user changes it; the rest of this document changes under the usual rules.

- **`name`** (2026-12-26, changed 2026-12-28). The plugin is called Zotero Craft, also in the title bar of the window.
  The same day the user had everything else renamed too: the GitHub repository and the local folder to `zotero-craft`,
  the installation file to `zotero-craft.xpi`, the folders of the data, the ID, the prefix of the settings and the names
  on the Supabase server ([the names](#the-names)). They have two computers and need nothing for older versions.
  Zotero is a registered trademark; its [terms](https://www.zotero.org/support/terms/trademark), read on 2026-12-28,
  neither name plugins nor clearly allow the word in their names, so README says that the plugin is independent.
- Follows from it: GitHub leads the old addresses to the new ones, so **never make another repository under the old
  name.** ZOTERO MCP Server has to know the new names before it is used again.

## Dissection

- **Core.** The running store, its recovery and its synchronization go on, and so does what `tracker.read.api.v1` says. A lost store is never taken for a new installation: it would run empty without a word. A store that cannot be looked at is never taken for a lost one: an empty start would stand over data that is there.
- **Support.** The receipt, the sign that a store was here. Session, transport, Realtime channel and schedule.
- **Edges.** A computer that has files of before 0.22.0 and no store: they show that a store was here, so the start asks about the lost store. No file or preference of the old state is changed for it. A folder, a setting or a login under the former name, as a backup can bring it back, is not looked at and not touched.

## Starting the store

The receipt is `zotero-craft-store.json`, directly under the profile and outside the plugin's folders: where the profile and the Zotero data are one folder, the loss of `zotero-craft` would take a receipt in it along with the store. Its presence counts even if damaged. Up to 0.26.0 it lay in `zotero-craft/local-state-v1/` under the profile. The database lives in `zotero-craft` under the Zotero data directory ([the names](#the-names)). See [the contract](../../src/modules/trackerStore/runtimeContract.ts).

1. The receipt, or anything in the store directory that is not of the store of the papers, requires an existing store. Its disappearance calls for the recovery question. An empty directory without a receipt does not: the store of the papers (`papers.*`, [its design](PAPER_DATA_DESIGN.md)) lies in the same one and can make it first.
2. Without either, any entry in `local-state-v1` is answered in the same way: the receipt of up to 0.26.0 or the files of before 0.22.0. An existing store is required then, and its absence leads to the question, never to an empty start. Cancelled, every file stays as it is and no receipt is written; an empty folder for the store may remain.
3. Otherwise open a new store. After either successful opening write a missing receipt durably before publishing the runtime or starting synchronization. Keep every existing receipt and everything in `local-state-v1`, into which nothing is written any more.
4. Only an explicit absence counts: the system's own "not found", never a check that also says no when the look is refused. A refused look stops startup without a question. Check the database, copy, log and their companions before creating scratch files. A receipt failure closes the store. The next start repeats the checks and finds the store directory.
5. A recovery is announced as soon as the store is open, before the receipt can fail.
6. The claim of the store is given back only when its native connection is known to be closed. Otherwise it stays until Zotero ends.

## The names

The user had the plugin renamed and every name follows it since 0.26.0 (2026-12-28).

| What                                                                                          | Name                                                                   |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| The store, in the Zotero data directory                                                       | `zotero-craft`                                                         |
| The receipt, in the profile                                                                   | `zotero-craft-store.json`                                              |
| Caches, in the profile                                                                        | `zotero-craft`                                                         |
| The id of this computer, in the folder for local data of programs (on Linux `~/.local/share`) | `Zotero Craft`                                                         |
| ID of the add-on; another ID is another plugin to Zotero                                      | `zotero-craft@wangshang-one`                                           |
| Prefix of the settings                                                                        | `extensions.zotero.zoterocraft`                                        |
| Realms of the two logins                                                                      | `Zotero Craft OpenAlex API key`, `Zotero Craft Supabase refresh token` |
| Tables and functions on the server                                                            | `zotero_craft_sync_*`                                                  |
| Format in the change log, in the receipt                                                      | `zotero-craft-changes`, `zotero-craft-store`                           |
| Claims of the open stores, a set on `Zotero` that a load of 0.26.0 uses too                   | `zoteroCraftStoreClaims`                                               |

`npm run check:names`, a part of `lint:check`, finds the former name in the code. What took over the former names was in 0.26.0 alone (`git log -- doc/design/NEW_NAMES_DESIGN.md`).

## Critical cases

On real files, in `test/trackerStore/firstStart.test.ts`, `trackerStoreDurability.test.ts` and `scripts/test-startup-shutdown.mjs`: a new installation; killed between the store and the receipt; receipt and store; receipt without a store; store without a receipt; every kind of entry in `local-state-v1` alone, cancelled and through the real `hooks.ts`; the receipt alone, with every folder gone; the update from 0.26.0; the claim of another load; the store, the log and the waiting changes that 0.26.0 left; a look that is refused, at once or only later; a receipt that cannot be written; an opening or closing that fails; the old files byte for byte as before.

Faults the tests must catch: an existing store not required; an empty start with a file in `local-state-v1`; the receipt inside a folder of the plugin; the receipt written before the store or after a cancelled question; an error taken for "not there"; another name for the claims; a line of a published log refused.

## Accepted

- A new user whose very first opening is killed after the folder was made gets the question about a missing store. Nothing is lost, and starting empty is the right answer there.
- A computer that loses the store and the receipt together before the receipt stood in its present place for the first time (from the first start with a version after 0.26.0 on), or that loses its profile too: the start takes it for a new installation. No sign is left to tell them apart.
- When the opening fails after a recovered file is in place, the recovery itself is not announced.
- A setting of the versions before 0.21.0 that still waits in Zotero's synchronized settings is not looked for.
- A store folder that is a link to a disk which is away: outside Windows the start stops with a failure and without a question, because the folder cannot be made there. On Windows it stops in the same way without a receipt; with one it asks about the lost store, and nothing is changed, whether the question is cancelled or answered with an empty start, which fails there. In every case all is back when the disk is.
