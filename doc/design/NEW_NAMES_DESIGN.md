# The new names

The user had the plugin renamed to Zotero Craft and wants every corresponding place changed, with 0.26.0 (decisions of 2026-12-28). They have two computers, change both by hand to the newest version, and need nothing for older versions. The folders on the disk: `ONE_STATE_DESIGN.md`, "The names of the folders".

| What                                                                                                                               | Former                                                                         | Now                                            |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------- |
| ID of the add-on                                                                                                                   | `zotero-citation-tracker@wangshang-one`                                        | `zotero-craft@wangshang-one`                   |
| Prefix of the settings                                                                                                             | `extensions.zotero.citationtracker`                                            | `extensions.zotero.zoterocraft`                |
| Realms of the two logins                                                                                                           | `Citation Tracker OpenAlex API key`, `Citation Tracker Supabase refresh token` | `Zotero Craft …`                               |
| Tables, functions and all else on the server                                                                                       | `citation_tracker_sync_*`                                                      | `zotero_craft_sync_*`                          |
| Format in the change log, in the receipt                                                                                           | `citation-tracker-changes`, `citation-tracker-import`                          | `zotero-craft-changes`, `zotero-craft-import`  |
| Element ids, classes, icons, registries on `Zotero`, observer and Realtime names, the read interface, names of variables for tests | `citationtracker…`, `citation-tracker…`, `CitationTracker`                     | `zoterocraft…`, `zotero-craft…`, `ZoteroCraft` |

- **Core.** The store of each computer with its pending changes, its writer and its account stays the same store; every row on the server stays, with its account and document. Two plugins never work on one store. No second, empty set of tables arises beside the real one.
- **Support.** The settings and the two logins come along, so that the synchronization goes on without a new link.
- **Edges.** A login or a setting that cannot be moved is entered again by the user. One computer or the server still on the former names: the synchronization stops and says so, and what waits goes on waiting.

## On the computer

The user removes the former plugin, installs the new one and restarts Zotero. Zotero takes the two for different plugins and never replaces one by the other. The start does, in this order and before anything of the plugin is registered or reads a setting, a login or a folder:

1. **The former plugin.** Asks Zotero's add-on manager for the former ID. If it is installed, also switched off, or if the question fails, the plugin does nothing, also in windows that open later, but say that Zotero Citation Tracker is to be removed and Zotero restarted. It removes nothing itself.
2. **The settings.** Each setting with a value of the user under the former prefix gets it under the new one, of the same type, unless it has one there; then the former value is cleared. So each runs once, a killed start goes on where it was, and a later reset brings nothing back.
3. **The folders,** as in their own design; a start that they stop goes no further. The claims of an open store are asked under the former name of their registry too.
4. **The logins.** Every login with a former realm gets the new one by `modifyLogin`, one act of the login manager, with origin, user and password unchanged. If a login with the new realm, the same origin and user is there, the former one is removed. A failure is logged and the next start tries again. No password is logged. Which account the store belongs to is checked by the store as before; a setting that came along links nothing anew. Signing out, clearing the key and entering a new one take the former login of the same origin and user away too, so that one whose move was refused never comes back.

The change log is accepted with either name in its header and gets the new name with the next log that is begun (with each new copy of the store); a log in use is not rewritten for its name, because it can hold the only copy of the latest changes. Nothing reads the name in the receipt. All other names change without a transition.

## On the server

The setup SQL (`supabase/sync/zotero_craft_sync.sql`, "Copy Setup SQL" in the settings) is the one script for both cases, in one transaction:

1. It counts the seven tables under each name first. It goes on only with none under both (a new setup) or with all seven former ones and no new one (the renaming); everything else, a second run included, ends with a message that says what is there, and changes nothing. Where the former tables stand, it renames the seven tables with their constraints and sequences, and removes the former functions, policy and indexes and the table's place in the publication. The table of the decisions of before 0.21.0, `citation_tracker_old_decisions`, which the program does not use, becomes `zotero_craft_old_decisions` in the same transaction where it is there; it has no other object of its own. In a project with this table and no tables of the synchronization under either name it is renamed too, and the new tables are made. The composite types, the indexes behind keys, row-level security and the rights of tables follow by themselves.
2. Then the text of a new setup follows. It creates a table only where it is missing; indexes, policy, publication, functions and rights are made anew.

So the button gives the right text in both cases, and no choice between two scripts can make an empty set beside the real one. The user runs it once, before or after the two computers were changed. The end of the script asks PostgREST to read the schema again.

Until then, and for a computer with the version before, a call finds no function or table (`PGRST202`, `PGRST205`): the synchronization stops as it does today when they are missing. Nothing is applied on the server, nothing counts as sent and no new link is made.

`doc/guides/SUPABASE_SYNC_SETUP.md` keeps the question to the table of old decisions, under its new name, and loses the part on removing old tables. The files of the schema before 0.21.0 (`supabase/migrations`, `baselines`, `tests`, `old-tables-remove.sql` with its test) name things that existed under these names. The user removed the last of these tables on 2026-12-26, so the files and their test go (Git keeps them), with the call in `scripts/test-sync.mjs` and the command in `package.json`. The test of the rights of a project whose default rights were taken away (S4, `access-cases.mjs`) keeps its assertion and makes that state itself.

## Critical cases

- **In Zotero, both plugins really installed:** the new one beside the former, active or switched off: no folder, setting, login or store is touched, the message stands; after the removal and a restart it starts with the settings, both logins, the store, the pending changes and the same id of the computer. The question to the add-on manager fails: the same as installed.
- **Settings:** each type; a value equal to a default; a value on both sides; killed between any two; a second start; a reset afterwards.
- **Logins, in the real login manager:** both realms; two accounts of one origin; one on both sides; a refused change; signed out before; a refused change, then signing out or clearing the key, then a restart: it stays gone.
- **Change log:** a store of 0.25.0 with changes not yet in the database and with ones not yet sent opens, recovers, goes on and sends each once.
- **Server, PostgreSQL 17 with the services of the harness:** the former setup filled by the former client, then the script: every row and the number of rows as before, and the catalog (`pg_dump --schema-only`) equal to that of a new setup; the next ids go on; a client linked before goes on without a new link, and a batch sent again counts once; another user sees nothing. The table of old decisions with its rows and without rights for anybody else, and a project without it. Run twice; both sets there; each part of a set (one table alone, six of seven) under either name; stopped in the middle; a push under way: all or nothing.
- **Mixed:** the former client on the new server, the new client on the former server, both ways: nothing lost, no new link, and all goes on after the script.

Faults the tests must catch: the new plugin working beside the former; a former value written over a new one; the former value left so that it returns; a login lost between two steps; the former log refused or taken for damaged; empty tables beside full ones; a function whose text still names a former table; a right or the policy missing; the table missing in the publication.

## Accepted

- The place and width of the column in Zotero's list go back to the default, because Zotero keeps them by the ID. The column is shown (`defaultIn`): without that Zotero hides a new column that comes after its list, as this one does.
- Another installation than the user's two gets no update by itself: the former version finds no newer one under its own ID.

The code that knows a former name goes step by step (`ROADMAP.md`), each after a look at both computers: the check for the former plugin, the settings, the logins and the part of the setup SQL when both have synchronized under the new names; the former folders when all three have their new names there; and the reader of the former log header only when the header of the log is new on both, because until then a log can hold changes that are nowhere else.
