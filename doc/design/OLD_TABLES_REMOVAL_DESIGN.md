# Removal of the old server tables

How `supabase/sync/old-tables-remove.sql` decides that the tables of the synchronization up to
0.21.0 can go, and why it does so in this way. The user runs it as the
[setup guide](../guides/SUPABASE_SYNC_SETUP.md#remove-the-old-tables) says.

## What must not be lost

A decision (monitored, explicitly off, read, unread) or a known citation that only the old
tables hold. A computer that is away, retired or lost can have left one there. The local files
of the old version stay on each computer; the script has nothing to do with them.

Earlier versions of this design inferred from times of the server that every computer had read
everything back before the removal. That says nothing about what an import took afterwards, so
the script compares the records themselves. What stands in the new tables needs no local file:
the new store deletes no row, takes a decision only for a newer stamp, and an alert only grows.

Read and unread are not compared, they are kept: the script copies every decision of the old
tables, with its stamp and the times of the server. A comparison cannot do it, because the
import has no stamp for what an old computer marked: the new store knows a citation as an
alert or as quiet, without a date, and an earlier mark that arrives later leaves no trace of
the later one. And a refusal could only send the user to mark works anew, which does harm: the
message names the paper and not the work, a mark counts for the work in every paper and as a
decision of today, and what the program shows (with the marks on other versions of a work) is
not what a query can compare. The removal changes nothing of what the program shows.

Monitoring is kept and also compared, because it decides what the program checks from now on, and
because deciding it again touches only the paper or collection that the message names. What goes
is the bulk: the citations, the counts and the copies of both, which the comparison has just
found in the new tables.

## One script, one transaction

1. The old tables are missing, or one of the seven new ones is: it ends with an error that says so.
2. It locks the four old tables against every access. A write that is open is waited for and is
   then compared; one that comes later finds no table.
3. In a statement that begins after the lock is held, it compares each account by itself
   (`user_id`) with the new tables of the same account: all snapshots, those of retired devices
   included.
4. Something is missing: an error, and nothing is changed. A run that finds something missing
   is the look at the data; there is no separate one.
5. Everything is there: it copies the decisions into one new table, as described below. If a table
   of that name is there already, or if somebody besides the owner could delete from it, it ends with
   an error and nothing is changed.
6. It drops the old functions by name with all their overloads, and the
   four tables with `RESTRICT`. An object of somebody else that depends on them ends it with
   nothing changed. Auth, extensions, the publication and the new synchronization stay as they
   are, and no row of the new tables is changed.
7. Its last statement shows a table (`item`, `value`): accounts, snapshots, papers, collections and
   citations compared, what was removed, what of the plugin is left. psql goes on after an
   error, so this statement does not say "removed" after a refusal.

The numbers for this table outlive the dropped tables in a setting of the session
(`citation_tracker.removal`), so no helper object is made.

## The decisions that are kept

The table `citation_tracker_old_decisions` has one row for each snapshot and one for each chunk,
those of an upload that was given up included:

| Column        | Snapshot                              | Chunk                                                                      |
| ------------- | ------------------------------------- | -------------------------------------------------------------------------- |
| `user_id`     | the account                           | the account                                                                |
| `document_id` | its document                          | its document                                                               |
| `device_id`   | the computer that wrote it            | the computer that uploaded it                                              |
| `device_name` | its name in the old list of computers | the same                                                                   |
| `path`        | null                                  | the paper                                                                  |
| `written_at`  | `updated_at`                          | `created_at`                                                               |
| `named_at`    | null                                  | `updated_at` of the first stored snapshot that names it; null if none does |
| `decisions`   | `targets` as it is                    | for each work its `read` as it is, null where it has none                  |

`user_id` refers to no other table: the rows stay when the account is deleted from the project,
because they can be the only copy, and because more than the owner can delete accounts.

The values are copied as they are, without a cast, so nothing is refused or lost on the way.
The copy is made under the same lock as the comparison and in the same transaction as the removal,
so an upload that the script waited for is in both, and after an error there is no such table.
Row level security is on, and nobody but the owner of the table has a right on it: the script
takes back every right that the project gives on new tables by itself, whichever role has it,
because row level security does not stop a `TRUNCATE`. A role can also have the right to write
every table (`pg_write_all_data`) and pass every row level security; for the kept table that is one
accident away from the loss of an only copy, so the script ends with an error that names the
role, before anything is removed. The check looks at what a role can really do: `TRUNCATE`
alone, or `UPDATE` or `DELETE` together with `BYPASSRLS`, also for a role that cannot log in,
since another one may be able to act as it. Superusers and roles that have the rights of the owner,
by inheritance or because they can act as it, count as the owner; to be its member without either
is not enough.

The roles of Supabase itself pass this check: the tests make them with the attributes and
memberships that its public image has. Roles that may read every
table can read this one. The program does not know the table.
A publication for all tables, which the owner can have made, contains it. Realtime sends
nothing of it, since the row security binds its readers; a subscriber of the logical
replication, to whom the owner has given that right, receives it like every other table.

The table is there for the owner of the project, who can look up in the SQL editor what an old
computer had decided and when; the guide has the query. It can hold the only copy of a
decision, and nothing in the program shows that, so the guide says that it stays and names no
time after which it could go. It has no part in the synchronization.

## What counts as held

Of several old records for one thing the newest stamp counts (sequence, then device), as in the
old merge. Where the newest stamp has two different values, each of them has to be held by itself
as the table below says. So such a conflict is refused until a decision is there that has the
one value and is later than the other; the way out that the guide gives makes one.
All this concerns monitoring alone.

**Later.** The old version numbers its stamps with a counter, the new one with the milliseconds
of its clock. A stamp below 10^12 is of the old kind and is compared in the old order. A stamp
from 10^12 on is a time. It is later than an old record only when it is after the `updated_at`
of the first stored snapshot that holds this record; an equal time is not later. An old record
cannot be younger than a snapshot that already has it, so an old computer that went on deciding
after the others were updated is not taken for superseded.

| Kind in the message                              | It is held when                                                                                                                                                                                                                                   |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `monitoring`                                     | the new row has a stamp of the old kind that is newer, or equal with the same value; or a time with the same value, or with another value and later. The same value under an older stamp is refused, because a later import could win against it. |
| `OpenAlex work`                                  | the new paper has the same OpenAlex work as each manifest.                                                                                                                                                                                        |
| `known citations`                                | the work is there for this paper.                                                                                                                                                                                                                 |
| `known citations of an upload that was given up` | the same, for chunks that no snapshot names. Only the citation counts there, not its read state.                                                                                                                                                  |
| `missing chunks`                                 | each chunk that a snapshot names is there with the same account, document, paper and hash.                                                                                                                                                        |
| `incomplete manifests`                           | the distinct works found for a manifest are its `knownWorkCount`.                                                                                                                                                                                 |
| `unreadable records`                             | the record has the expected form (path, id of a work, value, stamp). Another one is refused and never left out.                                                                                                                                   |

An account with neither a snapshot nor a chunk passes, also when the new store does not know
it. One with chunks only is compared like any other.

## The message of a refusal

The error has the state `P0001` and begins with "Nothing was removed". Then comes one line for
each kind, `<kind>: <number> (<item keys>)`, with all of them, so that one run shows
everything. The keys are those of the papers or collections. Only a path that has the expected
form as a whole gives a key; for another one the line says "no item key", because it can hold any
text, also the number of a library. No title, address, library or work id appears.
Where the program may have no way through (a given-up upload, missing chunks, incomplete
manifests, unreadable records) the text says that the old tables stay.

How the details are read:

- One stamp with two values counts once. Citations are counted once for each account, paper and
  work.
- A missing chunk can also appear as an incomplete manifest, and a chunk filed under
  another paper, document or account also as an unreadable record or as a given-up upload.
- A document without `targets` is unreadable; one without `coverageRecords` is an older form and
  passes.
- A malformed work id is an unreadable record, also in a given-up chunk. A malformed read state
  is not: it is kept as it is with the other decisions.
- An old stamp is a counter from 1 to below 10^12; another one is an unreadable record.
- A citation that stands in a named chunk and in a given-up one is named under both kinds.
- The script runs only at the isolation level READ COMMITTED, because another one would compare
  the tables as they were before the lock. A role that row level security binds gets an error,
  because it would see no rows and find nothing missing.
- An object of somebody else ends the script with `P0001` or `2BP01`.
- An upload that arrives while the script waits for its lock can end the script with a deadlock
  (`40P01`). The upload is kept then, and the script can be run again.

## What is not compared

These are lost without harm or come back by themselves:

- whether OpenAlex covers a paper, and the numbers and times of checks: the next check gives
  them again;
- `firstSeenAt` of a single citation: the import leaves it out as well.

Whether a citation is read is not compared either, but every such decision is kept (above), those
of an upload that was given up included.

## Accepted residuals

- **What the program shows** can differ from the latest read or unread decision of an old
  computer, before the removal as after it. No decision is lost by it, since the table keeps
  all of them; neither the script nor the program says that they differ.
- **An older import after the removal** can turn a read citation into an alert, because the
  import has no stamps for reading. It does so with or without the old tables, which no import
  reads. The history of the new store and the table keep the old value.

## Tests

`npm run test:old-tables` runs `scripts/test-old-tables.mjs` on a local PostgreSQL with both
schemas in one database. The harness uploads historical snapshots through the original server functions and seeds linked computers directly with store rows. Each kind is missing once, in a snapshot, in one of a
retired device and in a second account; the cases of the conflicts, of open writes and of objects
of somebody else are there; the kept decisions are compared with the old rows, and the query of the
guide finds in them what the program no longer shows (the cases under "What is not compared"
and "Accepted residuals"); both ways to run the script, and a large account (400 papers, 100,000
citations, three snapshots) whose time is reported.
