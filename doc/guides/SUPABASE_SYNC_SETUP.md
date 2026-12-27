# Set up the synchronization

Synchronization is optional. It keeps the monitored papers and collections, the citations
found and what you have read the same on all your computers, through a Supabase project of
your own. Each computer also holds everything itself and works without it.

If you synchronized with version 0.21.0 or earlier, go to
[Update from 0.21.0](#update-from-0210). How the synchronization works is in
[the plan of the store](../plans/STORAGE_SYNC_REDESIGN_PLAN.md#sync-protocol).

## Create the project

Create a project at [supabase.com](https://supabase.com); the Free plan is enough. It needs
PostgreSQL 16 or newer, which new projects have. `show server_version;` in the **SQL
Editor** tells the version of an existing one. During the creation:

- keep **Enable Data API** on;
- **Automatically expose new tables** and **Enable automatic RLS** may be on or off, because
  the setup SQL sets every right itself;
- choose the region closest to you;
- keep the database password in a safe place. The plugin never asks for it.

## Run the setup SQL

1. In **Zotero Settings → Zotero Citation Tracker → Supabase Connection** click **Copy Setup
   SQL**. It is the file `supabase/sync/citation_tracker_sync.sql` of the same version.
2. In the project open **SQL Editor**, paste the whole text into a new query and run it. It
   has to end without an error.

It only adds tables and functions, whose names begin with `citation_tracker_sync_`. Run it
once for each project: a second run stops with "already exists" and changes nothing.

## Create the account

Under **Authentication → Users** add one user with an e-mail address and a password of its
own, and with **Auto Confirm User** on. Then turn off new sign-ups in the settings of
**Authentication**: the project is yours alone. All your computers use this one user.

## Start synchronizing

On the first computer, in **Supabase Connection**:

1. Enter the project URL, the publishable key, the e-mail address and the password. The
   first two are in the API settings of the project. Never enter the database password, a
   secret key or a `service_role` key.
2. Click **Sign In and Synchronize**. If you are signed in already, the button is called
   **Start Synchronizing**. This merges the data of this computer into the account, which
   cannot be taken back, and turns on **Automatic sync**.
3. Wait until the settings say **Up to date**.

Then do the same on the other computers, one after the other. A new computer gets
everything this way. The order does not matter for the result: what each computer has is
united.

The password is not saved. What keeps the computer signed in stands in Zotero's protected
login store.

## Automatic or manual

- **Automatic sync** sends a change within seconds, and the other computers that are running
  get it at once. A computer that was off catches up when Zotero starts. A paper that one
  computer has checked is not due on the others, so OpenAlex is rarely asked twice.
- **Manual sync** sends and fetches only when you click **Synchronize Now**.

Papers of a library without a Zotero account stay on their computer until you sign in to
Zotero.

## Update from 0.21.0

**Use [0.25.0](https://github.com/wangshang-one/zotero-citation-tracker/releases/tag/v0.25.0) for the upgrade.** It is the last release that reads local data from 0.21.0 or earlier. The steps below refer to that release as the new version. Keep automatic updates off until you have checked the lists on every computer. The current plugin leaves the old files and preferences in place and stays off when it finds only those data.
It takes over what the old version has saved on the computer, but it does not read the old
tables, and it does not go on synchronizing by itself: each computer has to be linked
once. The old files and tables stay as they are; the tables can
[be removed](#remove-the-old-tables) at the end.
Only 0.21.0 has the snapshot controls mentioned below. See
[its setup guide](https://github.com/wangshang-one/zotero-citation-tracker/blob/v0.21.0/doc/guides/SUPABASE_SYNC_SETUP.md).

If no computer has the new version yet, go over in this order. Zotero installs an update by
itself; to have the time for the steps, turn off **Update Plugins Automatically** in the
gear menu of **Tools → Plugins** on every computer first.

1. **Last rounds in the old version.** On every computer choose **Manual sync** and
   **Manual check**, and see that you are signed in. Do not use **Clean Retired Device
   Data** any more, because it deletes what retired computers had. Then click **Sync Now**
   on one computer after the other, and go round again, until in one full round every
   computer says that no upload was needed and has read as many device snapshots as **Cloud
   Data** counts, active and retired together. After that mark, monitor and check nothing
   more in the old version.
2. **Setup SQL.** Run it in the project that you have ([above](#run-the-setup-sql)). The old
   version has no button for it: take
   [the file](../../supabase/sync/citation_tracker_sync.sql). The user and its password stay.
3. **Update.** Wait a few seconds after the last click, because the old version can lose a
   click made just before Zotero is quit. Then update every computer to 0.25.0. The
   plugin asks to start synchronizing: choose **Later**.
4. **Look.** On each computer see that the monitored papers and collections and their lists
   are there. Change nothing yet. A link cannot be taken back, so go on only when all is
   well.
5. **Link** one computer after the other: [Start synchronizing](#start-synchronizing). Then
   set the checks back to automatic where they were, and install the current release and turn automatic updates back on.

Some works that you had read are shown as unread once more, because the old data does not
say whether you have clicked them.

**If the numbers of step 1 differ,** click **Sync Now** once more. If they still differ, or
it ends with an error, do not update, and
[report it](https://github.com/wangshang-one/zotero-citation-tracker/issues). If Cloud Data
shows no number, count the rows of `citation_tracker_snapshots` in the **Table Editor** of the
project.

**If the Device List of step 1 has more computers than Cloud Data has active snapshots,** one
of them has never finished a synchronization, and the project has nothing of it. Click **Sync
Now** there. If you cannot reach it now, go on, and update and link it when you can.

**If a computer has the new version already,** it took over its own data and stays unlinked
until you link it. Run the setup SQL (**Copy Setup SQL** is there) and link the computers.
What a computer that is away, retired or lost has left in the project is not in the new
version then. It stays in the old tables: keep them, and
[take it in](#take-in-what-only-the-old-tables-hold). Without the last rounds, a citation
that was unread on one computer and read or known from the beginning on another can stop
being unread on both; it stays in the list.

**If the plugin says that the earlier data could not be taken over,** choose **Cancel**. The
plugin stays off and asks again at the next start, and nothing is changed. **Start Without**
gives up what only this computer has.

If the reason it gives is a recovery that the earlier version left unfinished, only 0.21.0 can
finish it. After **Cancel**:

1. Turn off **Update Plugins Automatically** and install the file of
   [0.21.0](https://github.com/wangshang-one/zotero-citation-tracker/releases/tag/v0.21.0)
   with **Install Plugin From File…** in the same menu.
2. In its settings sign in and click **Sync Now**. The recovery has ended when this ends
   without an error. Then go on with the last rounds.

Put 0.21.0 back only when the latest start ended with this **Cancel**. Once the data has been
taken over, the old version would go on with its old files, and what it writes then is not
taken over again.

### Take in what only the old tables hold

Go through this when something is missing that a computer had which is away, retired or lost,
or when [the removal of the old tables](#remove-the-old-tables) says so. It does no harm,
except that some works can change between read and unread. It can be repeated.

First update and link every computer that you still have. Then use an empty Zotero on any
computer:

1. Quit Zotero. Make two new empty folders and start Zotero with them, on Windows in the
   Command Prompt:

   ```bat
   "C:\Program Files\Zotero\zotero.exe" -no-remote -profile "C:\old-sync\profile" -datadir "C:\old-sync\data"
   ```

   Start it only like this until the end. Without its own data folder it would use your real
   data.

2. Turn off **Update Plugins Automatically** and install the file of
   [0.21.0](https://github.com/wangshang-one/zotero-citation-tracker/releases/tag/v0.21.0).
   Sign in to your project in its settings, not to Zotero, and click **Sync Now** twice. The
   second time it has to say that no upload was needed, with the number of snapshots that
   **Cloud Data** counts, active and retired together.
3. Install 0.25.0, open the settings and click **Start Synchronizing**. Wait until
   they say **Up to date**. No papers appear, because the library is empty.
4. If this ended with an error, or the settings name a paper under another OpenAlex work,
   [report it](https://github.com/wangshang-one/zotero-citation-tracker/issues).
5. Quit Zotero, but keep the two folders until
   [the removal of the old tables](#remove-the-old-tables) has gone through, or for as long as
   you keep those tables: only its comparison shows whether everything has arrived.

A work that an old computer had marked as read can still show as unread afterwards. Nothing is
missing then, and nothing has to be done: the program cannot tell which of several old marks was
the last. Do not mark works again only for this. A mark is a new decision, and it counts for the
work and its versions in every paper, also where you had left it unread on purpose.

### Remove the old tables

The new version does not use the tables of the old one. They only take space, so this step is
optional. It cannot be taken back.

First update and link every computer that you still have, and let each say **Up to date**. An
old computer that goes on uploading can make the script stop again and again. If a computer is
away, retired or lost that may have had marks of its own,
[take them in](#take-in-what-only-the-old-tables-hold) first: afterwards the program cannot.

In the project open **SQL Editor**, paste the whole text of
[the script](../../supabase/sync/old-tables-remove.sql) into a new query and run it. It compares
what is monitored, and every citation, with the new tables and removes the old tables and
their functions only when nothing is missing. Read and unread it does not compare: it keeps
them. The table at the end shows what was compared and removed. The editor may warn before
the run that the query removes tables: that is what it is for.

What the old computers had marked and monitored stays in one small table of the project,
`citation_tracker_old_decisions`. The program does not use it. In a rare case a work can show
as read although an old computer had marked it as unread later, or the other way round; then
this query in the SQL Editor shows what each of them had decided. Put the key of the paper or
collection in Zotero in place of `ABCD2345`:

```sql
select coalesce(d.path, e.key) as path,
  case when d.path is not null then e.key end as work,
  coalesce(e.value -> 'monitored', e.value -> 'value') as decision,
  e.value #> '{stamp,sequence}' as counter,
  e.value #>> '{stamp,deviceId}' as decided_by,
  d.device_name, d.written_at, d.named_at, d.user_id
from public.citation_tracker_old_decisions d
cross join jsonb_each(d.decisions) e
where coalesce(d.path, e.key) like '%/ABCD2345'
order by d.user_id, path, work nulls first, counter desc nulls last,
  decided_by desc;
```

`true` means read, or monitored. Lines with the same `user_id` belong to one account of the
project, and among them the first line of a work under one `path` is the latest decision. When
the next line has the same `counter` and `decided_by` but the other `decision`, the old version
kept two answers and did not know which is right. `device_name` is the computer that uploaded
it, which can have got it from another one (`decided_by`). `work` is the id of the citing work
at OpenAlex. If you want to change what Zotero shows, mark that work there; the mark counts for
it and its versions in every paper.

To see uploads that no stored snapshot names, which a computer did not finish or which a later
upload has replaced, put
`where d.named_at is null and d.path is not null` in place of the line with the key.

Do not remove this table. It is small, and it can hold the only copy of a decision; nothing in
Zotero shows you that there is one.

**If it ends with "Nothing was removed",** nothing has changed. Each line says what is missing,
how often, and the keys of the papers or collections in Zotero:

| The line says                                            | What to do                                                                                                 |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| monitoring                                               | Turn the monitoring of the paper or collection off and on again, and leave it as you want it.              |
| known citations                                          | Check the paper again. If the line stays, [take the old data in](#take-in-what-only-the-old-tables-hold).  |
| OpenAlex work                                            | [Take the old data in](#take-in-what-only-the-old-tables-hold).                                            |
| known citations of an upload that was given up           | Check the paper again. If the line stays, the old tables stay.                                             |
| missing chunks, incomplete manifests, unreadable records | The old tables stay. You can [report it](https://github.com/wangshang-one/zotero-citation-tracker/issues). |

Wait for **Up to date** and run the script again.

**If it ends with another error,** nothing has changed either. With "deadlock detected" run it
again. An error that names an object which depends on the tables means something that you or
another program added to the project. One that names a role means that this role could delete
the kept decisions: take away its right to write every table, or leave the old tables.

## If something is wrong

The settings say in one line what is wrong and what to do. Changes wait on the computer
until the synchronization works again, and nothing is lost. Zotero's error log has the
details. The usual cases:

- **The project does not answer.** A project of the Free plan is paused after a time without
  use; open it at Supabase.
- **The functions are missing.** Run the setup SQL. If you have just done so, run
  `notify pgrst, 'reload schema';` in the SQL Editor and try again.
- **The setup SQL ends with an error.** Look at the version of PostgreSQL first. An error
  changes nothing, because the whole file is one transaction.
- **A lost computer.** Change the password of the user and end its sessions in the project.
- **You are signed in as another user than the linked one.** Nothing is sent then. If it was
  a mistake, sign out and sign in as the right user; do not link.
- **You want to move to another account.** Sign in to it and choose **Link This Account…**. It
  puts everything of this computer into that account, also what came from the old one, and
  cannot be taken back. Changes that still wait no longer reach the old account.

## What is not covered

The synchronization was measured on a real project, and its author uses it on two
computers. It has not been tested on macOS. [The changelog](../../CHANGELOG.md) says what
was checked for a version.
