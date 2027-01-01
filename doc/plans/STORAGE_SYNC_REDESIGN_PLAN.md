# Local storage and sync redesign plan

This plan replaces whole-state local generations and per-device hosted snapshots
with a row-level local database and an account-wide incremental sync. It was
agreed on 2026-12-19 by Claude Opus 5.5 (lead), a Claude Opus 5.5 subagent and
Codex Sol, each at high effort, after independent first answers, and completed for
stage 1 on 2026-12-20. The [stage 0](#stage-0-measurements) measurements that run
on one computer are done. Stage 1 is built, behind a build switch that has been on in every
build for users since 2026-12-26; what is built of stage 2 and what remains is `storage-sync` in
[the roadmap](../../ROADMAP.md#storage-sync).

## Decided by the user

Binding until the user changes it; the rest of this document changes under the usual rules.

The goal itself is `goal` in the [roadmap](../../ROADMAP.md#goals).

- **`read-state`** (2026-12-20). A citing work marked read in one list is read in every list, also where it is found
  later. Versions of one work count as one, and a later version of a read work does not remind again. Buttons that
  mark many works as read were not asked for. [Design](#read-state-belongs-to-the-citing-work).
- **`supabase-place`** (2026-12-20, last changed 2026-12-25). Zotero Craft has an organization of its own at Supabase
  with one project; Lingo Craft was moved to another one by the user. The connection details are stored locally and
  never read by a model, and the user types the password into the isolated test window.
- **Order of the stages** (agreed 2026-12-19): the local store, then the synchronization against a local PostgreSQL,
  then the hosted measurements and the final merge of the old state on the real account, before any real data moves.

Not the user's, but a limit of every later change: citation baselines are never pruned, and compacting them needs an
exact copy, a migration, mixed versions, hashes and the merge across devices to be settled first.

## Goals and boundaries

The user's requirements (2026-12-01 and 2026-12-19):

- Monitor about 5,000 papers on 2 to 3 computers within the Supabase Free plan,
  without paying.
- Citation lists are synchronized: computers do not each re-query OpenAlex for
  every monitored paper (OpenAlex request limits).
- A change on one computer reaches the others within seconds.
- Zotero does not stall during storage or sync.
- No loss of plugin data. No separate backup store beyond Supabase and the
  computers' own copies.
- Changing computers needs only installing the plugin and signing in.

Boundaries kept from the project rules: never modify `zotero.sqlite`; never
store plugin state in item metadata, tags, notes or collection names; no folder
or shared-file sync. The merge semantics of the
[canonical v2 contract](../design/SYNC_SCHEMA_V2_DESIGN.md) are preserved; the
transport and storage shape change.

## Dissection

- **Core.** The user's state is never lost and all computers converge: known
  citing work IDs, first-seen values, read state with its stamp, monitored
  targets, coverage and last-checked values. Storage and sync cost grows with
  the change, not with the total state. The state fits the Free plan at 5,000
  papers.
- **Support.** The local transactional store and outbox, the server merge RPCs,
  the change-cursor pull, the Realtime notice, resumable catch-up, migration,
  the comparison of two sides, server-side history, the settings that link the store.
- **Edges**, each handled by a simple fail-closed response: Realtime drops (the
  startup and periodic pulls catch up); an RPC fails (the outbox keeps the
  change and retries); the Supabase project is paused (sync stops and says so,
  local work continues); two computers check one paper at once (the union merge
  absorbs it, at the cost of a duplicate request); corrupt server data (apply
  nothing, stop); an old client after migration (what it writes to the v2
  tables is also in its own files, and those are what its import reads when it is
  updated); an import that cannot be made (the user is asked).

The root cause of the stalls, the size limit and the egress is "whole": every
local commit rewrites all state components, and every sync downloads every
device snapshot and merges everything. Read state sits inside content-addressed
citation chunks, so marking one citation read rewrites that paper's chunk and
every snapshot.

## Design

### Local storage

- One plugin-owned SQLite file in a `zotero-craft/` subfolder (`citation-tracker/` until 0.25.0) of the Zotero
  data directory, at an automatic path from `Zotero.DataDirectory`. It survives
  a profile deletion (the 2026-11-25 case) and travels with a copied data
  directory.
- Opened through Mozilla's asynchronous SQLite module, with statements off the
  main thread, WAL and a shutdown blocker.
- One row per record: monitored collections, papers (one per Zotero item:
  monitoring, seed binding, start of monitoring, total count, coverage, last
  checked), relationships and citing works as in
  [the read-state section](#read-state-belongs-to-the-citing-work), an outbox of
  pending mutations, sync metadata (cursor, clock,
  document identity), and a maintained per-paper unread summary for the UI.
- A user action or a check result is one transaction that writes only the
  affected rows and the outbox together. No operation rewrites the whole state;
  the 32 MiB limit disappears.
- One transaction at a time, with `synchronous=FULL`. One claim per process is
  taken before the startup gate and released at shutdown, because Zotero can
  start the plugin twice; a second start stops.
- **Stamps.** No stamp may be issued twice, also after an older file was put
  back, so each opening of the database draws a random writer ID at its first
  write. A stamp is (sequence, writer ID), and the sequence is the larger of the
  highest one seen plus one and the current time in milliseconds; a transaction
  takes one stamp. A restored file therefore needs no new identity. Its new
  stamps are also newer than its forgotten ones, except before its next pull
  when a clock was set back or another computer's clock ran ahead; then the
  user's later click can lose once.
- **Device identity** is one random ID per computer and operating-system user, in
  a machine-local marker outside the data directory and the profile (the
  operating system's local application-data folder). The database does not hold
  it, so a copied data directory takes the identity of the computer it is opened
  on. The server records with every push which device sent it; nothing else is kept
  per device, and there is no device list.
- **Previous copy and change log.** A pull returns only what reached the server,
  and sync is optional, so the computer keeps its own second record of every
  acknowledged change. Beside the database lie one copy, written by SQLite
  itself, and a log of the changes made on this computer since that copy. Each
  change takes the next number of a change counter, is appended to the log with that
  number and a checksum, and is flushed before its transaction commits; only then
  is it acknowledged. From the flush on it counts. After a failed append or commit
  the store accepts no writes until the gate has run again. A start whose gate
  passed first compares the counters of the database and the copy: a lower database, or
  one of another store, is an older file, so the copy stays and recovery applies. The
  counter alone decides; the contents of two valid files are not compared. Otherwise it
  applies the log through the normal merge, which changes nothing that is already
  there, makes and checks
  a new copy, replaces the older copy, and begins a new log only when the new copy
  is flushed and in its final place. An entry holds everything needed to apply it, its
  original stamp included, and recovery fills the outbox from the entries. The log
  needs no pulled rows, acknowledgements or cursor: an older cursor pulls again and a
  repeated push has no effect. Leaving an account makes a new copy first. An incomplete last entry is
  ignored; a gap or a wrong checksum before it is damage of the log. The first copy
  is made when the database is created.
- **Startup gate and recovery.** A lock, a permission, a full disk or a newer
  schema is not damage: the plugin stops and changes nothing. A database that
  fails `PRAGMA integrity_check` or strict validation is set aside with its WAL
  file and never deleted by the plugin. The store is rebuilt in a new file, put in
  place last, from the copy and the log through the normal merge. No row is taken
  from the damaged file, because a readable row is not a proven one and the
  server has no delete path. With a linked account a pull follows, and what the
  copy and the log held unpushed is pushed under its original stamps. Without one,
  or when the copy or the log is missing or damaged, the plugin shows what it can
  restore, with its date, and asks. It never starts empty in place of a damaged or
  missing database without the user's choice.
  The check at the start waits 1.5 s for a lock and then says so; every other wait for a
  lock ends after 15 s, because it also counts a slow disk.
  Every start keeps the whole gate before the lists are shown (decided 2026-12-23 on
  measurements, synthetic stores, Zotero 10.0.11 on Windows): 0.7 to 0.8 s with 23,000
  relationships, the size of the user's library, and 13 s with 640,000. Three integrity
  checks (database, copy, new copy) take about 90 % of the long start; the renewal of the
  copy without its check takes 1.3 s, reading the lists 0.05 s. It runs off the main
  thread. At today's size a shorter gate would save half a second and weaken the
  protection of the only copy of the user's marks. Look again when a library grows more
  than tenfold: the copy needs its full check only when the database is not usable, and
  it could be renewed after the lists are there, because the copy before it and the log
  still hold every change.
- Without a linked account no outbox is kept. Linking an account puts one entry
  without rows into it, which stands for the whole state: the client reads that state
  from the store in pages, papers before relationships, pushes them, and acknowledges
  the entry after the last one. Later changes have their own entries behind it.
  Joining again replaces outbox and cursor in the same way. The state at 640,000
  relationships would otherwise be one text of a few hundred MB.
- **Not covered** (the user's decision of 2026-12-20: keep to the core, do not handle
  the unnecessary and the extreme): a storage device or memory that silently puts a wrong
  but well-formed value into the database, the copy or a counter. A mark can then be
  wrong unnoticed, and in the extreme an account that was left can come back. The same
  holds where a file is put together by hand or by a tool from parts of different times:
  an older database beside a newer WAL file, or an older one that differs from the copy
  only in pulled or imported rows, which the counter does not count (pulled rows come
  again, because the cursor is as old). The comparison of contents that once looked for
  these cases was removed by the same decision. A review closes such a case with this
  text. Reopen on an observed case, or if the store moves to a network folder. Copy and
  log lie beside the database: deleting Zotero's whole data directory while syncing is
  off loses all three.

### Read state belongs to the citing work

The user's decision (2026-12-20): when one work cites several monitored papers,
marking it read in one citation list marks it read in all of them.

Today the action clears only the alerts known at that moment. When a later check
finds that the same work also cites another monitored paper, it appears there as
unread again, and the user has to mark it a second time. In the user's state of
2026-12-19, at most 19 works were marked read by hand and are unread elsewhere,
each with the unread relationship recorded later; no case shows that the action
missed an alert that already existed.

The user also decided (2026-12-20) that versions of one work count as one:
conference and journal paper, preprint, language editions, print and online
editions, but not what looks like a series (same source, same year). One read
mark covers all of them, also versions that appear later. Both cards stay in the
list, each naming the other version.

**The split.** "It existed when monitoring began" is a fact of the relationship;
"the user has dealt with it" is a fact of the work. Today one boolean holds
both.

| Record                                  | Holds                                                                                                                                                                           | Merge                                                                                               |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Relationship (paper, work)              | first seen; `alert`, set only by the import, for what was unread                                                                                                                | union; earliest; `alert` by OR                                                                      |
| Last complete check, in the paper's row | its stamp, time and total count, and the IDs of the known works it did not return, usually none                                                                                 | as a whole, by stamp; on a full tie the shorter list, then by value                                 |
| Work (OpenAlex ID)                      | the user's mark, read or unread, with a stamp, or none; the facts a list shows and the version rule compares (title, first author, publication date, source, DOI), with a stamp | mark and facts merge separately, each by stamp; unread wins a full tie, facts then compare by value |

Marks and facts may arrive before the relationship. Read is no longer stored per
relationship; this replaces the read value in the tables and merge rules below,
and for the mark also their tie rule, because a wrong "read" loses a reminder
silently and a wrong "unread" costs one click. Facts with equal stamps compare by
the bytes of their canonical JSON, the same in TypeScript and SQL.

**Alert and listed** are computed, never written back. A relationship is an alert
when its flag is set or when its first seen is later than the paper's earliest
start of monitoring. A check stores only when it saw a work, never the flag: starts
and citations travel in different rows, papers first, so a computer can hold the start
without the baseline, and a flag would keep the whole baseline unread on every
computer. What a check finds is first seen at the check, or 1 ms after the start where
the clock is not past it, because an earlier time would never show. When the baseline
arrives, first seen falls to the start and the work is quiet. The flag is for the
import, whose first seen is the start. A relationship is listed unless the paper's last
complete check names it as not returned. A newer check therefore always prevails over an older one that
arrives later, and a work the checking computer did not know yet stays listed.

**Unread.** A relationship is unread when it is an alert, is listed, and

- the newest mark among its work and that work's versions says unread; on a full
  tie between versions unread wins;
- or, where there is no such mark, the work is not **old** ([what can be news](#what-can-be-news)).

Mark as Read
and Mark as Unread each write one mark, on the clicked work. Mark as Unread
brings back every listed alert of the work and its versions; baseline
relationships stay quiet. It is offered on every card with an alert that counts
as read, also after a restart, and a delayed click still has to match the state
shown. An alert without a mark that leaves the list and returns is unread again,
unless it is old.

#### What can be news

Decided by the models on 2026-12-29, after the user had found reminders for works that were in
the library already and for works that had been published years before and that OpenAlex listed
late. No mark of the user is ever changed or outweighed by this, evidence that is missing
switches off only its own reason, and everything that is set aside stands under All, where
Mark as Unread brings it back.

**Old** is a work that was published more than one calendar year before the first seen of this
relationship, compared by days in UTC: exactly one year is not old. A date of 1 January counts as
31 December, because OpenAlex writes it when it knows the year only. Without a valid date a work
is not old. This is computed and never stored, so a corrected date changes it, quietly. The date is
that of the work itself and not of its earliest version: a journal edition of this year still
reminds when only its preprint is old.

**Saved** is a work whose DOI an item of the user's own library has (no group, not the trash) while
the work has no mark. The program then writes the mark "read" with the lowest stamp there is:
sequence 1 and the writer `00000000-0000-1000-8000-000000000000`, which no store draws for itself.
Every mark of the user therefore wins, whenever and wherever it was set, two computers write the
same, and the mark stays when the item goes. The DOI of the work and the missing mark are looked at
once more inside the transaction that writes. The comparison is the moment that counts: an item
that is removed after it leaves the mark.

The matching runs after the start, after a check that stored something, after rows came in by
synchronization and after an item of the own library was added or changed, one run at a time, with
one more for what was asked meanwhile. It keeps nothing of the library: each run lists the works
without a mark and then reads the DOIs of the own library with one query on Zotero's database, in a
transaction of Zotero, so that it sees only what is committed and an import that is taken back marks
nothing. It uses no index of the libraries and does not depend on a group. A run that fails is
logged, and the next request compares afresh. Accepted: a wrong DOI at the moment of the match sets
a work aside until the user marks it unread; an item that is there only for a short time can leave the mark or not; counts can
show a saved work for some seconds after the start.

**Versions** are pairs computed on each computer from the synchronized facts and
never stored, so a wrong rule is corrected by changing it. Two works are
versions of each other when:

1. their normalized titles are equal (markup, case, accents and punctuation
   removed) and not generic: at least three words and 15 letters, or eight
   characters in a script without spaces such as Chinese or Japanese;
2. their first authors have the same family name and given names that agree: equal,
   or one is only the initial of the other;
3. both publication dates are known and at most three years apart;
4. they do not look like a series: the same source (by its OpenAlex ID, else its
   name) in the same year, or the same year with a source missing.

A missing title, author or date means no pair: a wrong split costs one extra
reminder, a wrong pair loses one. A pair depends on its two works only, so a
later version never changes an existing pair. The facts come with the normal
citation check, which additionally asks OpenAlex for the authors. They are
synchronized as text, because another computer shows the list without asking
OpenAlex again.

Known limits: a mark on a version of 2018 does not cover one of 2022, even when
a version of 2020 lies between them. Print and online editions of one source in
one year stay separate. A preprint that matches two papers of one journal covers
both, and an editor's recurring introduction under one title can pair across
years; these two can lose a reminder, and both cards still name each other.

Until 0.26.0 there was an exception for papers whose first check, before 2026-08-17,
read only the first result page. It is gone: every paper in use has been checked with
all pages since, and it inferred its case from a count that now means something else,
so that it could have silenced real news.

A relationship that two computers found at their own starts takes the earlier time
and stays quiet. One that only the later start found is an alert, so a citation
published while the computers could not reach each other is not lost. One that the
earliest start had in its baseline is quiet, also when a later start found it by a
check: it was there when monitoring began.

Accepted, with the reason:

- Until the citations arrive, a computer that holds only the start shows what it checks
  as unread; one with a later start of its own shows its baseline so when the earlier
  start arrives first. Both heal with the rest of the rows. A mark clicked meanwhile
  stays. If the other computer never finishes its upload, they stay alerts: that
  baseline is lost.
- A last check written from a partly held list cannot name as missing what that computer
  does not hold. Such works are listed again until the next complete check by a computer
  that holds the list: it errs towards showing.
- A work that one computer found by a check is quiet when another holds it quietly at the
  same or an earlier start, also after Mark as Unread. That happens with an import that
  missed the last old synchronization and holds the work as read, whether from a baseline,
  a click or a return to the list.
- Two independent starts, and the clock of the later one is behind by more than their
  distance: its start counts as the earliest, so a work that appeared between the two is
  quiet everywhere, also when the other computer had found it. It is in the list.
- A paper of which only the first result page was ever read (before 2026-08-17) and that had
  no complete check since: the works of its other pages count as found now, and those
  published within the last year remind once.
- A store rebuilt without a start that it had only pulled shows these alerts after the
  next pull.
- After a start in the last millisecond of the year 9999 no later time can be stored: a
  check that finds a work is refused as an input error.

**Unread count.** It counts unread cards. The transaction that changes a mark, a
fact, a relationship, a start of monitoring or a last complete check recounts
the papers concerned from a partial index on the relationships that can be
alerts, so the cost follows the alerts. A changed fact recounts the old and the
new versions. All counts are rebuilt after the first pull and after a change of
the version rule.

**Conversion**, once on every computer, of its own old state; the link unites them:

- Stored unread becomes an alert without a mark.
- Stored read becomes a quiet baseline relationship without a mark. The old data
  does not say whether the user read a work: a baseline, an alert that vanished
  and returned, and a click can leave the same record, and a wrongly inferred
  mark would silence later reminders. The relationship takes the start of
  monitoring as first seen; the old value holds nothing else, because v2 writes
  that start for every work.
- What the user read stays read where it is. The cost of creating no mark: a work
  read before the conversion alerts again in a list where it is unread today (19
  works on 2026-12-19) or found later, until one click, and Mark as Unread is not
  offered for it.
- Every relationship starts as listed, and works without cached facts have no
  version until a check brings them; the next complete check corrects both.
- The conversion clears no reminder on the computer that runs it. One that imports later
  without the last old synchronization can clear what a check of another computer found
  (accepted above), because its read rows are first seen at the start. The v2 data stays
  as it is.

**Critical cases to test:** C marked read in the list of A and found later for B
is read there (the last part of the existing test "without suppressing later
relationships" asserts the opposite and is reversed); a baseline read is never
taken for a mark; a work in the baseline of one computer that a check of another found
is quiet when the baseline belongs to the earliest start and an alert when it belongs to
a later one, in either order; after a check on a computer that held the start without
the baseline, no baseline work stays an alert; a citation found only by the later of two
independent starts; a corrected fact that breaks a pair; the conversion creates no mark; series,
generic titles, a missing author or date and the exact three-year limit; an
incomplete check changes nothing that is listed; an older check that arrives
after a newer one; every arrival order of marks, facts and relationships on
three devices gives the same rows and the same counts as a full recount.

This section was agreed on 2026-12-20 by Claude Opus 5.5 (lead) and a Claude Opus 5.5
subagent, both at high effort; the subagent's first answer was blind. Codex Sol
(high) checked it the same day, and the corrections from that check are included.

The parts on local storage, migration and stage 1 were completed the same day by
Claude Opus 5.5 (lead), a Claude Opus 5.5 subagent and Codex Sol, each at high effort,
after blind first answers of the two others; participation is independent. The writer
ID per opening and the order at the cutover come from the subagent, the separate
record of acknowledged changes and the conversion without marks from Codex Sol's
objections.

### Server shape

- One account-wide dataset replaces per-device snapshots: accounts (lineage and
  the account change counter),
  the batches that changed something with their device and time, monitored
  collections, papers, citation relationships (paper, citing work) and citing
  works, each row of the last four with a server change revision. Short integer
  keys stand for the user, paper and work identifiers in the relationships;
  spelled out in every row they double the citation table. A stamp stands in its
  row with the writer ID itself: there is no table of writers, and the batch, not
  the writer, names the device. The schema is
  [one additive file](../../supabase/sync/zotero_craft_sync.sql).
- The merge skips rows it does not change, and the migration loads each row once in
  its final form, because rewriting every row doubles the space.
- Reads and writes go only through security-definer RPCs, which take the user from
  the sign-in. The tables are closed to clients, with row-level security on and no
  policy, except the account row: its owner can read it, because its revision is
  the Realtime notice.
- No delete path for citations. Unmonitoring is a flag, so history stays. No row is
  marked rejected either: nothing would read the mark, and no push can lower a
  union. The origin batch and the history hold what a later repair would need.
- **History instead of backup.** The push RPC appends every overwritten decision of
  the user (mark, monitored; also the first one, with no old value) and every
  overwritten value that decides whether something is an alert (alert, first seen,
  start of monitoring, a changed list of works not returned) to a history table,
  with its batch and thereby its device and time; each added citation row records
  its origin batch. Facts and coverage are not kept: nothing of the user's is in
  them, and the next check writes them again. A seed binding is never overwritten.
  Half a year of heavy use (90,000 overwritten values) takes about 7 MB. The
  Supabase Free plan has no restorable backup, so the design does not rely on one.
- **Restore** is not built; it comes with the first real mass mistake. A function that
  reads the history is additive: the client reads the old decisions (marks, monitored) of
  one device and time window, the user confirms, and the store writes them as its own new
  changes, which spread through normal sync. The import's flag, first seen, start and
  the list of works not returned have no way back by a push, because they merge by OR,
  by the earliest or as a whole; the history keeps them.

### Sync protocol

1. A local transaction writes the state and its outbox entry. Entries carry a
   random ID for the outbox alone; the server needs none, because the merge is
   idempotent and a repeated push changes nothing.
2. The client folds the outbox with the merge and pushes it at once, in parts that
   stay under the statement timeout: at most 5,000 rows and 2 MB of JSON. The server
   takes 4 MB, because it counts the spaces that PostgreSQL adds. Papers come before
   relationships (see "Seeds travel with citations"). The
   push RPC locks the account row before it reads any other, so revisions follow
   commit order and no older stamp replaces a newer one, merges the rows, gives
   every row it changes the next account revision, and acknowledges with the account
   revision before and after the push. Outbox entries are deleted only after the
   acknowledgement of every part.
3. Realtime carries only a notice that the account revision advanced, never the
   rows.
4. A receiver pulls rows with a revision above its cursor, in keyset pages until
   nothing is left, applies each page with the same merge in one local
   transaction, then advances its cursor and clock. A page that neither ends nor
   advances is a failure of the server, not a reason to ask again. No upper revision is fixed: a
   row that changes between two pages has a new revision and comes later. Re-applying a page
   is harmless. The cursor passes rows that this computer wrote only in the
   transaction in which the store deletes the entries that held them, and only when
   no other row lies between: the cursor stands at the revision before the push, and
   every one of those entries was still in the outbox. Otherwise the pull brings
   the own rows too, also to a restored or copied store, whose cursor is older. A
   cursor above the account revision means that the server's data was set back: the
   store joins again from revision 0.
5. The startup pull and a periodic pull are the fallback when a notice is
   missed.

One operation runs at a time (a cycle, linking, leaving). The client keeps nothing of
its own but one preference, with the last comparison and the papers with two seeds;
after a cut-off the next cycle starts from the beginning. Linking begins this preference
anew, because it can outlive the store that held the other seed.

**When a cycle runs.** Only while the store is linked and synchronization is automatic:

- 10 s after the start; 300 ms after the last change made here, at the latest 2 s after
  the first; at a notice at once, and whenever the notices are connected (again), which
  closes the gap before the subscription, because the client counts as connected only when
  the server listens to the table; 15 minutes after the last cycle. A connection that
  breaks within a minute is a failure and is made again in the steps below.
- After a failure the next cycle comes after 5, 15 and 60 s, then every 5 minutes.
  Changes and notices ask for none meanwhile, because the retry carries them; for those
  that come while the retry runs another cycle follows at once when it succeeds. The user's
  button, a new connection of the notices, a sign-in and turning synchronization on do
  not wait for the step.
- A change counts from its commit, also when the lists cannot be read again after it;
  what the client itself writes into the store counts as none.

The notices are open while somebody is also signed in. They tell the change
of the account row only, not its insertion or deletion. The saved session is restored
when the first cycle needs it, or when the settings open. The runtime ends the
synchronization before it closes the store to writes. A cycle too many costs one
request, a missed one waits for the next; so nothing here needs to be kept.

**Seeds travel with citations.** Only a paper's row shows for which OpenAlex work its
citations were found. So every batch, page of the store and page of the server that
holds relationships also holds the rows of their papers; in a page these count neither
towards its limit nor for its end. Both merges refuse a relationship whose paper has no
seed once the papers of the batch are merged. So a side that holds another seed sees it
with the first citation, also after a cut-off.

**The link.** Local data goes to an account only after the user has linked the store to
it, and to that of the user who was signed in at the click: when somebody else or nobody
is by the time of the joining or of the linking, the earlier link stays. While another
user is signed in, nothing is sent, and nothing is acknowledged either. Every request names the linked
document, so the server refuses it when the user changes in the middle of a cycle.
After such a refusal the client reads its account row: with the linked document the
store joins again; with any other the cycle ends, and so does every later one until
the user links again. The client never makes an account by itself. When the change of the link fails, the store
is asked which account it holds, because the failure can come after the commit.

**The settings** show one line that says first what the user does, and one button for it.
On "manual" the line never claims that all is up to date, because nothing looks for new
changes before the next synchronization. They name whose account it is before the first
link, and lock the fields while somebody is signed in. The first link merges this
computer's data into the account, which cannot be taken back, and sets synchronization to
automatic directly before it, so that a Zotero that ends meanwhile goes on by itself.
While the store is linked a sign-in never links; another account is linked only after a
question that names both. A session that the project refuses (HTTP 400 or 422 to
a request for a token) is over, and the user signs in again; a failure that passes (401
and 403, which answer the project key, 409, 429, 5xx, no connection) keeps it. A computer whose v2 synchronization was set up and
whose store is not linked is asked about it once per start, until the user links or
declines. Leaving an account without another one is not offered: signing out stops
everything. A lost computer is shut out by the password and the sessions of the project.

**Refusals.** What the server or the store refuses is neither acknowledged nor applied,
and a status names the reason; without a window, because a message from the background
would interrupt. A cycle that had nothing to ask the server leaves the status as it was,
so that a late notice hides no failure. Since the oldest entry holds up all later ones, both sides take the
same work IDs and times, and the store removes at its entrance what the server cannot
hold: the character U+0000, half surrogate pairs, and unknown fields of a coverage or
of facts.

**Merge.** The existing rules: known citation IDs by union, first seen the
earliest, marks, monitoring and the last complete check by their stamp; a
repeated discovery never resets an explicit read decision. When two computers bound
one item to different OpenAlex works, the server keeps the seed it has; the other
computer keeps its own list for that paper, the monitoring of the paper and all marks
still travel, and the status names it. The client remembers such a paper, which
saves a refused request each time: its relationships and the rest of its row are left out
of every later push and page. If the preference is lost, the next push or page with a
citation of the paper finds the two seeds again. The
ordering ends with the value
as a final deterministic tie-breaker (unread and monitored win a full tie), so
the merge stays commutative and convergent even if two live copies share a
writer ID (a virtual machine cloned while Zotero runs). The rule exists once in
TypeScript and once in SQL, identical, and both are tested against shared
fixtures, including property tests for order independence.

**A new or wiped computer** pulls from revision 0 in resumable pages. A
computer that has local data and joins an account with data first pushes its
state as mutations (union and last-writer-wins make this safe), then pulls.

**Comparison of two sides.** The server gives a summary: per kind the number of rows
and of alerts, reads and monitored rows, and sums over the stamps' sequences, the
times and the work and seed numbers. SQLite computes the same in one statement off
the main thread; rows of a local library and mere placeholders do not count. The
client compares when its outbox is empty and its cursor equals the revision of the
summary: after every catch-up from zero, linking included, and weekly; not while a paper
has two seeds, which makes both sides differ. On a difference it joins again once, a
pull from revision 0 and a push of its own state, which the merge makes harmless; one
cycle never does it twice, for whatever reason. If the
next comparison differs again, the status says so, and the client compares no more until
the user links again. Hashes per paper and group of works are left
out: joining again is needed anyway, and they would need a second canonical form in
SQLite. The cost is a full pull for each difference, about 2 MB compressed at today's
size and 53 MB, measured with synthetic texts, at 640,000 relationships. The summary shows a missing row
and any other sequence, time or flag. It does not show two sides that differ under one
sequence, or the same works under exchanged papers with equal times; the shared
fixtures of the merge exclude these.

The exchange does not depend on the comparison. On a hosted project with 640,000
relationships the server cancelled the first one (found by elimination) after the limit
of the role, 8 s; a later one took 1.5 s. So the function has a limit of its own, 60 s,
which PostgREST applies before the call; it only reads and holds up nobody on the server.
The push
keeps the limit of the role, because it holds the lock of the account. A comparison that
is cancelled nevertheless (SQLSTATE 57014) does not fail the cycle, which has sent and fetched
everything: it goes to the log, stays due and is asked for again an hour later at the
earliest, or at once after a restart or a new link, because at every cycle it would cost
a small server up to a minute. Every other failure of it is one of the cycle.

**Accepted residuals.** None of them loses anything.

- A server that was set back by a restored backup and has grown past the cursor again
  shows no refusal. What others pushed in between is missing here until the weekly
  comparison joins again; while that comparison is held off (two seeds, or two sides that
  still differed after joining again), until the user links again.
- That the store joins again because of a difference is kept before it does so. If Zotero
  ends exactly between the two, the status shows a difference and the user links again. In
  the other order it could join again for ever.
- When the server cancels the comparison again and again, only the log says so, and a row
  that was lost below the cursor stays missing until one gets through. The limit of 60 s
  makes that unlikely; that it is applied has been shown on a local PostgREST, not on a
  hosted project. A message would ask the user for something they cannot do.
- The client does one thing after the other, so a click or a notice during a slow
  comparison waits for it, up to 60 s: once a week or after a link, and at most once an
  hour while the server cancels it.
- A computer that holds another seed for a paper than the server goes on checking its own
  work, and that list stays on this computer. The settings name these papers. A way out
  is not built; as the server never replaces a seed, it can only end on the server's. The
  last v2 synchronization before publishing fails on such a paper and so shows it.
- When the store fails between the log and the commit of a link, nobody can say which
  account it holds until the next start, which takes the link from the log.
- The first check of a paper with 50,000 citations holds the main thread once for about
  0.1 s, because one outbox entry is parsed in one step; 1,797 citations take 4 ms.
- A new computer catches up with 640,000 relationships in 7 to 8 minutes, in the
  background and without a hold above 0.1 s; with 23,000 in 3 seconds.

A request may take 120 s, so that a full part also arrives over a slow line. The cases
that hold all this are in `test/trackerSync/` and run against the real server functions
(`npm run test:sync`); those of the two merges are `npm run test:server` and the store's
own tests.

### OpenAlex checks across computers

Requests grow with the papers and the interval, not with the computers or with what
happens on them. No paper is left without a time or a reason the user sees.

**One question gives the time of a paper**, or never. The wake, the list of a pass and
the look directly before each request use it, so that they cannot disagree. A paper
without a usable DOI has no time, and one that OpenAlex does not know none before its
recheck date. Within that the first that applies decides:

1. a DOI changed here: at once;
2. a kept failure later than the last complete check: its retry, or never while it needs
   the user. An older one is over, whichever computer made the check, and is deleted;
   only a refused key belongs to this computer;
3. no complete check: at once; otherwise the last one + the interval.

Linked computers hold the same last checks, so the same paper falls due on all of them
in the same second. So while synchronization is automatic, 2 and 3 come later by a time
that each start draws from 0 to 10 minutes: counted from the due time, the start or,
where a page turned the monitoring on, the arrival of that page, whichever is latest. A
paper that is new here in another way does not wait, because only this computer knows it.

**Events make no paper due.** A paper that becomes monitored or gets another DOI loses its
kept failure and wakes a pass in 3 s, which asks the question. So a new computer does not
ask again for what the pages bring with a fresh check, and a new OpenAlex key asks only for
what is due or was refused by the old one. The user's Check Now alone asks for papers
that are not due.

**A pass** on a computer that is linked and synchronizes automatically first runs a cycle,
unless one succeeded within a minute or a retry waits. On every computer it waits for the
end of a running operation: between two pages a rule can be here and its checks not yet. A Check Now does not wait. The due papers come in a drawn
order. A paper that a page brings a check for during the pass is left out.

**OpenAlex as a whole** can fail: no connection, an error of the server, a rate limit. That
is no property of the paper that was asked, so all papers wait: 5, 15, 30, 60, 180, then
360 minutes, by the number of such failures since a citation list last came to its end. A list that then
lacks works is a failure of its own paper and holds up no other. Any answer
to a request made here, a 404 too, ends the wait early; a restart begins without it. A
refused key pauses the checks until a request with the present key succeeds or another
key is stored.

**The stored seed decides which work is checked**, not the coverage, which another
computer may have written for another work. A lookup that finds another work than this
seed is refused each time and records nothing, so that no later check takes the old work
for that of a corrected DOI; the paper then needs the user.

**Accepted.** Two computers that wake with the same paper at the same moment both ask for
it. With synchronization on manual a computer cannot know what others have asked since.
A paper that always times out holds up the others at each of its retries. The rate of
duplicate requests is measured in the multi-device tests (`test/trackerSync/checks.test.ts`:
the ordinary day, a simultaneous start, a sleep; `checksMany.test.ts`: a large overdue
queue). If the hosted
step shows it to be material, an account-level lease (holder and expiry) is added;
Check Now stays outside any lease.

### Capacity at 5,000 papers

Stage 0 measured 79 citations per paper in the user's library, with a few papers
deciding the total, so 5,000 papers mean about 210,000 to 640,000 relationships.
The sizes come from a local PostgreSQL
([report](../../artifacts/storage-redesign-stage0/REPORT.md#server-size)).

| Quantity                                        | 415,000 | 640,000 | 1,500,000 |
| ----------------------------------------------- | ------- | ------- | --------- |
| Database with works and their texts, loaded     | 154 MB  | 232 MB  | 529 MB    |
| Added by half a year of heavy use, with history | 29 MB   | 31 MB   | 33 MB     |
| Catch-up of the relationships, raw / gzip       | 17 / 7  | 27 / 10 | 62 / 24   |

A hosted project adds about 30 to 50 MB of its own. The expected range fits the 500 MB
of the Free plan; from roughly 1.2 million relationships it does not. Whether the
limit counts per project or per organization is unclear in Supabase's documentation,
but the user decided on 2026-12-20 that this account can hold Citation Tracker alone,
so the whole limit is available either way.

The server function gives all rows of 640,000 relationships with 473,600 works and
synthetic texts in 609 MB, 53 MB compressed (PostgreSQL 17, local), with the papers
repeated on every page, because the citations of all papers were pushed interleaved.

The hosted run of 2026-12-25 (free plan, PostgreSQL 17, 640,000 relationships, synthetic
texts) confirms the table:

| Measured                                | Result                                        |
| --------------------------------------- | --------------------------------------------- |
| Database                                | 233 MB                                        |
| 256 pushes of 1.3 MB at most            | median 0.6 s, longest 8.0 s, none cancelled   |
| The same on the server alone            | longest 3.4 s, against the limit of 8 s       |
| 224 pages of a full pull                | median 0.2 s, longest 0.8 s                   |
| A page of 1.52 MB on the way            | 45 kB; synthetic texts compress better        |
| Comparison of the two sides             | the first over 8 s and cancelled, later 1.5 s |
| A click until the other computer has it | median 0.7 s, longest 1.6 s, 50 of 50 arrived |
| After 65 minutes without a change       | 2.2 s, over a renewed sign-in                 |
| After a break of the connection         | 1.9 s                                         |

The longest pushes do not follow the size of the database; the disk of a small project
stands still for seconds at times. The responses travel compressed. The monthly egress
(estimate: well under 1 GB including some catch-ups) and the number of Realtime messages
(estimate: 90,000 to 450,000 a month, against 2 million) stay estimates until the user
works with it.

### Migration without loss

The order at the cutover is: final v2 merge, import, conversion, link and push. Without
hosted sync the first and last are left out.

1. **Final v2 merge.** Before the new version is published, every computer that can be
   reached runs the existing v2 synchronization a last time, twice round, so that each
   holds what all of them had ([the steps](#the-steps-before-publishing)). For other users
   the release notes say so.
2. **Local.** The rows come from both the local components and the canonical v2
   state, because the canonical one is empty before the first hosted sync and the
   local one lacks papers whose items are gone from this computer. Where they differ,
   unread and monitored win: that can cost a click, not a reminder, on this computer; the
   exception is a second one that imports later without the last old synchronization
   (see [the read state](#read-state-belongs-to-the-citing-work)). A record that
   cannot be assigned with certainty no longer stops the import: it is left out and
   listed ([what the import leaves out](#what-the-import-leaves-out)). A pending
   recovery, a waiting setting of the versions before the local folder, no library of
   the user or two libraries with one path stop the import, and nothing is changed. So do
   differences in the comparison below and an old state that cannot be read. The start then asks: try again
   (not for a pending recovery, which only the old version can end), start without this
   computer's old data, after a second question, or cancel, the default, which leaves the
   plugin off until the next start asks again. The old files stay in each case. The new store is built in a folder
   beside its final place and read back, and a second reading of the old state that
   shares no code with the conversion compares both: the same relationships, targets,
   seeds, coverage and check times, every stored unread and no other as unread, and no
   mark. Only then does the whole folder get its final name, as one step. A kill before
   it leaves only a folder that the next attempt removes; after it the store is
   complete with its copy. No earlier database was ever in the final place, so an
   import without a change count cannot be mistaken for an older file.
   The JSON generations stay untouched and are deleted later, on the user's
   confirmation. The finished import is recorded in the store's folder and beside the
   generations, so that a missing
   database is never taken for a first start and old JSON is never imported again.
   For that reason the old code is never published again after this version.
   A computer whose store is already in place keeps it; JSON of another computer or
   profile is not merged into it, and stays where it is.
   The rebuilding of all seven components in temporary tables, planned earlier, was
   dropped on 2026-12-21 by Claude Opus 5.5 (lead) and Codex Sol, both at high effort,
   after independent first answers: it proves that the old files were read, not that the
   new store is right, and the old files stay anyway.
3. **Server.** Each computer pushes its converted state into the new tables when its user
   links it, in any order, in idempotent batches, and verifies with the comparison of two
   sides. The v2 tables stay as they are and are removed only by explicit confirmed
   maintenance. Old clients are not refused, because they cannot reach the new rows. A
   later incompatible format gets new function names.
4. An offline device that returns after migration imports its old state and links in the
   same way.

#### What the import leaves out

Since 2026-12-26 (decided by Claude Opus 5.6, lead, and Codex Sol, both at high effort).
Before, one record that could not be placed stopped the whole import, and the user could
only start without all old data or stay on a plugin that was off. Now the import takes
over all that is certain and lists the rest; the old files keep every listed record.

- **The list.** Each entry names the source (the component of the old state, or the
  backup file by its path in the old folder), the kind of record, its key there, the
  OpenAlex work of a history or coverage record, the title where Zotero has the item, and
  the reason. `import.json` in the store's folder and the receipt beside the old
  generations both hold the list and the generation it comes from.
- **`not-found`: a local record whose group is not certain.** The old local records
  name a library only by its number in this Zotero, and Zotero gives the number of a
  group that was left to another one. So each local record of a group counts only when
  Zotero has its item or collection under that number, or the synchronized document has
  the same key under the path of that group; with no library under the number, none
  counts. The user's own library keeps its number and is not looked up. The reader of
  the state asks Zotero for the keys only, which it has before it starts a plugin, and
  loads nothing. What the synchronized document holds under any path is taken over.
- **`not-confirmed`: a decision of a backup of the older setting.** When 0.21.0 was
  stopped between its backup of the synced setting and the merge (the preference
  `monitoringMigrationVersion` below 1), the backup can be the only place of these
  decisions. Each one, on or off, is listed unless the rows taken over have the same
  value for the same paper or collection. A backup counts only under the SHA-256 of its
  text, as 0.21.0 names its folder; any other content there is a damaged file and stops
  the import. A folder without `source.json` is no backup. While a library still has the
  setting, the import is refused as before, because 0.21.0 can still take it over.
- **`no-item`: a history without a Zotero item.** Its item is not guessed.
- **`other-work`: one paper with histories of two OpenAlex works,** here and in the
  synchronized document, or both here in the first format, which is read before the old
  migration would join them. Neither history is taken over, nor a coverage record of the
  paper, which could name the wrong work; its monitoring stays. The next check looks the
  DOI up anew and starts the paper as one checked for the first time. A choice by the
  coverage or the later check was not taken: both can name the wrong work, and a wrong
  choice would go on unnoticed. A question was not taken either: the user cannot know
  which OpenAlex work is right, and the lookup of the DOI can.
- **The comparison** derives by itself, from the old state alone, which records have to
  be on the list. An entry too many, one too few or one with another source, kind, work
  or reason is a difference like any other, and stops the import.
- **The message.** After the import and before the store is opened, so before every
  check, one message without a question says how many papers and collections were left
  out for which reason, up to five titles, what the new beginning means for a paper with
  two works, and the file that holds the whole list. The receipt notes that it was shown;
  a kill before the note shows it again. When it cannot be shown, or one of its lines has
  no text, the plugin does not start, and the next start tries again. A receipt that
  cannot be read still says that the import is done, but not that the user was told:
  then the list of `import.json` counts and a new receipt is written. When neither
  record can be read, one line says that some records may have been left out, at each
  start and without a note, until a record can be read again.

Known limits, accepted:

- A local record of an item that was erased from its group, or that Zotero has not
  fetched yet after the group was joined again under the same number, is listed and not
  taken over, unless the synchronized document has it. An erased item and one of a group
  that had the number before cannot be told apart.
- When 0.21.0 started once more after the group was gone, it marked the setting as taken
  over; the import does not look at the backups then, and they stay in the folder.
- A backup that 0.21.0 had not finished writing is not listed.
- Titles come only from Zotero, so an entry of a library that is gone has none; the list
  has its key.
- An entry of a group that is gone is listed also when the synchronized document has the
  same paper under the path of that group, because the number and the path cannot be
  connected any more. The message therefore says only that this computer's records of
  the group were left out.
- A later version that lets the old files be deleted has to say that an entry on the
  list loses its only source with them.

#### A paper with two works at the sign-in

Since 2026-12-26 (same participants; found by the review of the import). At the first
start after Zotero is signed in, the store moves the rows of the own library from the
local path to the account's path. A paper can have a history under both, of different
works: from the import (this computer's history, and that of the signed-in other computer
in the old synchronized document), or from the synchronization later. The move then threw
at every start, in 0.22.0 and 0.23.0 too, and nothing of the store could be opened.

- **Such a paper is not moved.** Its row under the local path and its relationships stay
  as they are, and so does the row under the account's path; only the monitoring is merged
  into the account's row, by the stamps. Everything else moves as before. The list under
  the account's path is the paper's list from then on, by the rules for every paper. The
  one under the local path is kept, not shown and never sent, as every row of a local
  path. The rule looks only at the rows that the store has, so a second move, a later pair
  and a replay need no case of their own.
- **The log names the papers that stay,** also one whose monitoring does not change, and a
  replay leaves exactly these, whatever the copy holds that it begins from: the account's
  row may have come with a pull, which is in no log. An entry without names, of an earlier
  version, is replayed as before. The log and the outbox get the same rows; of a paper
  that stays that is its monitoring under the account's path, without a work, and only
  where it is the newer one.
- **A move that changes nothing writes nothing,** no log entry and no new copy, because
  the rows that stay call for the move at every start.
- **The user is told once,** after the store was read and before the first check: for how
  many papers the account's list holds now, that the earlier one is kept, and up to five
  titles. The error console names each paper with its path and both works. The preference
  `trackerTwoListsTold` remembers each by its path and both works, and is written after
  the message, so a stop before that shows it again and a pair that comes later gets its
  own message. A message that cannot be shown, or a line of it without a text, is logged,
  and the start goes on: nothing is lost by it, and the next start tries again.
- **Not taken:** the local list wins and the account's goes, which dropped a history
  without a word when the pair arose after the import; and a way to see or choose the kept
  list, for which nothing is lost by waiting.

Known limits, accepted:

- What only this computer's earlier list had, its reminders included, is in the store and
  not shown.
- When the two works come from a DOI that was corrected in Zotero, the account's list can
  belong to the DOI before the correction. The paper is then what every paper is whose DOI
  was changed to that of another work: the Citations Center does not list it, and a check
  refuses the other work, so that no citations are mixed. Both lists stay in the store.
- A recovery from a copy that is older than the pull of the account's row leaves the local
  list under its own path, but has no list of the account. Unless a later check brought it
  back, the next start moves the local list as for a paper with one list; the next
  synchronization finds the account's work on the server and sets the paper apart, as
  every paper with two works. No mark or decision is lost.

#### The steps before publishing

No tool compares the hosted snapshots with what is imported, because the last v2
synchronizations show it: each reads the snapshot of every device, retired ones too, ends
with an error when it cannot read or merge one, and writes the whole result as the state
that the import takes. The first start of the new version is the trial of the import: it
builds the store beside its place, compares it with the old state, and asks when the old
state cannot be taken. The user does this, on every computer that can be reached:

1. Run the setup SQL (`citation_tracker_sync.sql` then, `supabase/sync/zotero_craft_sync.sql` since 0.26.0) in the project
   (PostgreSQL 16 or newer); it leaves the v2 tables as they are. Set synchronization and
   checks to manual, and sign in. **Clean Retired Device Data** is not used any more,
   because it deletes the snapshots of retired devices.
2. Click **Sync Now** on one computer after the other, until one full round says on each that
   no upload was needed, with the same number of hosted device snapshots. The number has to
   be that of the stored device snapshots under Cloud Data, active and retired together. If a
   computer of the device list has no snapshot, ask before going on. After an error stop and
   report it; the details are in Zotero's error log. If two computers have bound one paper to
   different OpenAlex works, the others go on, and the settings name the paper after the
   link. If every computer stops with this error, do not publish.
3. From then on read, monitor and check nothing in the old version. Install the new one by
   hand on every one of these computers, the same package on all, and look at it before any
   of them is linked: a link cannot be taken back, and some old states that stop the import
   can be helped only by a corrected new version. Until a computer is linked, only look:
   mark, monitor and check nothing.
4. If the new version asks about the import, choose **Cancel**, not **Start Without**, and
   report it. When the latest start ended with this **Cancel**, the old version can be put
   back and goes on with its files. After an import, or after a message without a question,
   it is not put back, because the next import could leave out what it wrote. If something is
   wrong then, stop and report it: the old files are still there as they were, and the
   corrected version comes with what is to be done.
5. Link one computer, then the others. Then set the checks back to automatic on each
   computer that had them so, and see one check pass run (**Check Now** will do). Then the
   version is published.

The last package of the old version is kept until the hosted v2 tables go. A computer that
was away can have changed its snapshot after the last round, and neither the number of
snapshots nor their list shows that. So the script that removes the tables first compares every
record in them with the new tables, under a lock and in the same transaction, and removes
nothing when something is missing
([design](https://github.com/wangshang-one/zotero-craft/blob/v0.25.0/doc/design/OLD_TABLES_REMOVAL_DESIGN.md), 2026-12-26). Then what is missing is
decided again or taken in through an empty Zotero profile, as the
[guide](https://github.com/wangshang-one/zotero-craft/blob/v0.25.0/doc/guides/SUPABASE_SYNC_SETUP.md#take-in-what-only-the-old-tables-hold) says, and
the script is run again.

## Stages and completion criteria

The user's order (2026-12-20): the server size is measured now on a local
PostgreSQL; stages 1 and 2 are developed against local databases; the hosted
measurements (speed, statement timeout, egress, Realtime) and the final v2 merge on
the real account run in a scratch project before any real data moves to the new
tables. The free plan's two projects are in use; the user decided on 2026-12-20 that
the account can hold Citation Tracker alone, so the other project's place is free for
the scratch project once the user has taken that project out. The hosted measurements ran
on 2026-12-25 ([numbers](#capacity-at-5000-papers)); the scratch project is deleted.

### Stage 0: measurements

Before any production change:

- Zotero 10, the stable version in use (the Zotero 11 beta is tested later, as
  its releases progress): the asynchronous SQLite module's availability and
  thread, WAL, shutdown behaviour, and writing the data-directory subfolder and
  the machine-local marker on Windows; main-thread stalls during a 415,000-row
  import and a pull. The user deferred macOS on 2026-12-19, so it stays untested.
- Supabase, in a scratch project: real table and index sizes at 0.5 to 1.5
  million synthetic rows, update bloat, the history table's growth; whether
  responses are compressed and whether egress counts compressed bytes; the
  statement timeout for the authenticated role against batch size; Realtime
  notice-plus-pull latency, reconnect after sleep and message counting.
- The real distribution of citations per paper in the user's library.
- Time and memory of the final v2 merge. Measured on 2026-12-25 on generated data, not on
  the real account: with 2 to 8 snapshots of the user's size, 11 to 44 MiB in the account, the
  merge takes 4 to 22 s, a whole pass 20 to 90 s in the first round and 12 to 55 s later, with
  at most 1.0 GiB of memory. The stall of 2026-12-01 with 44 MiB in the account ended at the
  third attempt and did not come back here. The merge fails, and changes nothing, when it takes
  over 60 s or the merged state exceeds 32 MiB.

Done when each measurement is recorded with its numbers and the capacity table
above is confirmed or corrected. The numbers are in
[the stage 0 report](../../artifacts/storage-redesign-stage0/REPORT.md).

### Stage 1: local store

The store in its final shape with the startup gate, recovery and the device
marker; the import and the conversion; and the lists, checks and the read
interface working on it. One build switch turns it on and v2 sync off. Since 2026-12-26 it
is on everywhere but in the tests of the old state (`zotero-plugin.config.ts`).

**Not released before stage 2.** v2 sync on top of SQLite would need an adapter
that rebuilds the whole v2 document for every sync and keeps read stamps per
relationship. It would keep the stall, be thrown away in stage 2 and convert the
real data twice; at 7 MB of 32 MiB nothing forces an early release. Until the
cutover the JSON store stays in use, and real state is only read, as a copy.

**The sluggish start of the present version.** The user reported on 2026-12-20 that
Zotero's main window is sluggish after every start and not with the plugin disabled,
and decided the same day that the present version is not repaired for it: only the new
one goes on. Likely cause, by reading, not measured: the automatic check rewrites the
whole state on the main thread once per paper (about 1 s at 23,000 relationships),
and a pass that a quit interrupts begins again with the first paper. The store removes
the rewriting. The work on the checks and lists has to bring the rest: a pass goes on
with the papers that are still due, and what the item list, the badges and the unread
menu need at a start comes from small summaries.

The risk class is R3: a mark made here and not yet pushed, or any mark without a
linked account, exists only in this database.

Done when the local import passes on fixtures and at the first start on the user's
computers before publishing, these cases pass, and lists, writes, import, start and
recovery show no stall at 640,000 relationships (1,500,000 is measured and reported). "No stall" means,
by the user's decision of 2026-12-22 (no fixed limit for a pause; the design is judged,
the time is its result): Zotero stays usable, no single step on the main thread grows
with the number of stored relationships, work is not repeated for an unchanged input, and
work over many papers, cards or relationships yields between batches. Gaps of 50 ms or
more are reported with their cause and fail nothing by themselves. One exception,
agreed on 2026-12-20: moving a whole library, which happens once when Zotero syncing is
switched on, may hold the window for about 1 s at that size (0.1 s at the size of today):

- a kill at every step of a write, the log, the copy replacement, import,
  conversion and recovery, a failed append or commit without a crash, a quit
  during a write and a double start of the plugin lose no acknowledged change
  and show no partial one;
- an older file put back: taken in the same session, with the marker, without
  its WAL file, and beside a newer copy and log; no stamp is issued twice and no copy
  with a higher counter is replaced;
- a missing marker, two data directories, a copied data directory;
- damage in the database, the copy and the log, alone and together, with and without a
  linked account; a full disk, a locked file and a newer schema;
- Zotero's main window shows no stall (as above) from its start until the lists are there and a due
  check pass runs, seen on the user's computers before publishing (the start at step 3, the
  check pass at step 5 of [the steps](#the-steps-before-publishing));
- an empty canonical state, unresolvable items, unbound histories, a pending
  recovery; the database missing after the import;
- the critical cases of the read-state section, and unread counts equal to a full
  recount.

### Stage 2: server schema and sync

The new tables, apply and pull RPCs, the history, the Realtime notice,
the identical TypeScript and SQL merge with shared fixtures, the comparison of two
sides, the settings, the question about an import that cannot be made and the notice
after the update. Done when multi-device tests
pass: concurrent edits, cloned identity, interrupted catch-up, missed notices,
a deleted profile, a link cut at each step, two accounts on one computer, old states linked
in any order, the duplicate-request rate, the comparison bringing back a
pulled row that is missing below the cursor (a database combined with a WAL of another
time can lack one, and the opening does not see it), and convergence within seconds.

### Stage 3: cleanup

Removal of the v2 snapshot path and, by the user, of the hosted v2 tables. The old local
generations stay: they are small and a second copy. The steps, and what of the import stays, are in the
[design](../design/ONE_STATE_DESIGN.md) (2026-12-27).

## Open questions

- Whether Zotero accepts plugin files in the data directory is undocumented. Stage 0
  found that the folder survives restarts on Zotero 10 and that the function Zotero
  uses to move the data directory carries it over; each new major Zotero version
  needs the same check.
- The history retention period follows the measured growth.
- [The capacity follow-up](LOCAL_STATE_CAPACITY_FOLLOWUP.md) holds the earlier
  capacity analysis; this plan supersedes its direction once stage 0 confirms
  the estimates.
