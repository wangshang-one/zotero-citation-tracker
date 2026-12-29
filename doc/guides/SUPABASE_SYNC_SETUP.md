# Set up the synchronization

Synchronization is optional. It keeps the monitored papers and collections, the citations
found and what you have read the same on all your computers, through a Supabase project of
your own. Each computer also holds everything itself and works without it.

If you synchronized with version 0.21.0 or earlier, go to
[Update from 0.21.0 or earlier](#update-from-0210-or-earlier). How the synchronization works is in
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

**Not for a project last used with version 0.25.0 or earlier,** also one that you restored: its tables have the former
names, `citation_tracker_sync_…`, and this text would make a second, empty set beside them. Run the
[text of 0.26.0](https://github.com/wangshang-one/zotero-craft/blob/v0.26.0/supabase/sync/zotero_craft_sync.sql) there, which gives them the new names and keeps every row.

1. In **Zotero Settings → Zotero Craft → Supabase Connection** click **Copy Setup
   SQL**. It is the file `supabase/sync/zotero_craft_sync.sql` of the same version.
2. In the project open **SQL Editor**, paste the whole text into a new query and run it. It
   has to end without an error.

It adds tables and functions, whose names begin with `zotero_craft_sync_`. Run it once for each
project: a second run stops with an error (`relation … already exists`) and changes nothing.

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

## Update from 0.21.0 or earlier

Go to version 0.25.0 first, by [its guide](https://github.com/wangshang-one/zotero-craft/blob/v0.25.0/doc/guides/SUPABASE_SYNC_SETUP.md#update-from-0210): it is the last one that takes over the old data
and that has the script for removing the old tables. Then go on with 0.26.0, as in [Install](../../README.md#install).

## The decisions of the old computers

If you removed the tables of 0.21.0 with the script of version 0.25.0, what the old computers had marked and
monitored stays in one small table of the project, `zotero_craft_old_decisions`. The program does not use it. In a rare case a work can show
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
from public.zotero_craft_old_decisions d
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

## If something is wrong

The settings say in one line what is wrong and what to do. Changes wait on the computer
until the synchronization works again, and nothing is lost. Zotero's error log has the
details. The usual cases:

- **The project does not answer.** A project of the Free plan is paused after a time without
  use; open it at Supabase.
- **The functions are missing.** [Run the setup SQL](#run-the-setup-sql), the text of 0.26.0 in a project of 0.25.0 or earlier. If you have just done so, run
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
