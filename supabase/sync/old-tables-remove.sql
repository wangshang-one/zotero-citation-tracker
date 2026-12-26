-- Citation Tracker: removes the old synchronization (schema v2) from a project.
--
-- Run it as it is in the SQL editor of Supabase, as `postgres`, once the new
-- synchronization (citation_tracker_sync.sql) is set up and every computer is updated
-- or stopped: an old computer that goes on uploading makes it refuse again.
--
-- It compares the monitoring, the OpenAlex works and the known citations of the old
-- tables with the new ones, account by account, and drops the old tables and functions
-- only when each one is there or a later decision is. Read and unread are not compared
-- but kept: every decision of the old computers, with its stamps, stays in one new
-- table, public.citation_tracker_old_decisions, for the owner of the project alone.
-- Otherwise it changes nothing and ends with an error that names, for each kind, the
-- number of records and the item keys of their papers and collections:
--   monitoring                 turn it off and on again, and leave it as you want it
--   known citations            check the paper again; if the line stays, as the next
--   OpenAlex work              take the old data in with the published 0.21.0 in a
--                              profile of its own, and update that one
--   known citations of an upload that was given up
--                              check the paper again; if the line stays, as the next
--   missing chunks, incomplete manifests, unreadable records
--                              no way leads through the program: the old tables stay
-- Then run it again. It also ends when a role besides the owner could delete the kept
-- decisions. Nothing of the new synchronization, of Auth, of an extension or of the
-- publication is changed. The guide (doc/guides/SUPABASE_SYNC_SETUP.md, "Remove the
-- old tables") has the steps and the query for the kept decisions.

-- A report of an earlier run in this session.
set citation_tracker.removal = '';

-- One statement, so one transaction in the editor and in psql alike.
do $removal$
declare
  c_paper constant text := '^(users|groups)/[1-9][0-9]{0,15}/items/[A-Z0-9]{8}$';
  c_collection constant text :=
    '^(users|groups)/[1-9][0-9]{0,15}/collections/[A-Z0-9]{8}$';
  c_work constant text := '^W(0|[1-9][0-9]{0,17})$';
  c_device constant text :=
    '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
  -- From here on a stamp is the time of a clock in milliseconds; below it, a counter
  -- of the old version.
  c_time constant bigint := 1000000000000;
  v_missing text;
  v_stay text;
  v_report jsonb;
  v_function text;
  v_role text;
  v_functions text[] := '{}';
begin
  if (select count(*) from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'r'
        and relname in ('citation_tracker_accounts', 'citation_tracker_devices',
          'citation_tracker_citation_chunks', 'citation_tracker_snapshots')) < 4 then
    raise exception
      'Nothing was removed: the four tables of the old synchronization are not there.';
  end if;
  if (select count(*) from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'r'
        and relname in ('citation_tracker_sync_accounts',
          'citation_tracker_sync_batches', 'citation_tracker_sync_collections',
          'citation_tracker_sync_papers', 'citation_tracker_sync_relationships',
          'citation_tracker_sync_works', 'citation_tracker_sync_history')) < 7 then
    raise exception
      'Nothing was removed: the new synchronization is not set up in this project.';
  end if;
  -- Under another level the comparison would see the tables as they were before the
  -- lock was held.
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception
      'Nothing was removed: run this at the isolation level READ COMMITTED.';
  end if;
  -- A role that the policies bind would see no rows and find nothing missing. So it
  -- gets an error.
  set local row_security = off;

  -- In the order in which an upload takes them. An open write is waited for and is
  -- then compared; a later one finds no table.
  lock table public.citation_tracker_accounts, public.citation_tracker_devices,
    public.citation_tracker_citation_chunks, public.citation_tracker_snapshots
    in access exclusive mode;

  -- The comparison. Each part of `missing` states when a record is held and lists
  -- those for which that is not true; the message and the removal follow from it alone.
  with snapshot as materialized (
    select user_id, document_id, device_id, updated_at,
      payload #> '{document,targets}' as targets,
      payload #> '{document,citationManifests}' as manifests
    from public.citation_tracker_snapshots
  ), target as materialized (
    select s.user_id, s.updated_at, t.key as path,
      t.value -> 'monitored' as value, t.value -> 'stamp' as stamp,
      ((t.key ~ c_paper and t.value ->> 'kind' = 'paper')
        or (t.key ~ c_collection and t.value ->> 'kind' = 'collection'))
      and jsonb_typeof(t.value -> 'monitored') = 'boolean'
      and jsonb_typeof(t.value #> '{stamp,sequence}') = 'number'
      and t.value #>> '{stamp,sequence}' ~ '^[1-9][0-9]{0,11}$'
      and t.value #>> '{stamp,deviceId}' ~ c_device as readable
    from snapshot s
    cross join jsonb_each(
      case jsonb_typeof(s.targets) when 'object' then s.targets end) t
  ), manifest as materialized (
    select s.user_id, s.document_id, s.device_id, m.key as path,
      m.value ->> 'seedOpenAlexId' as seed, m.value ->> 'knownWorkCount' as works,
      m.value -> 'chunks' as chunks,
      m.key ~ c_paper and m.value ->> 'seedOpenAlexId' ~ c_work
        and jsonb_typeof(m.value -> 'chunks') = 'array' as formed
    from snapshot s
    cross join jsonb_each(
      case jsonb_typeof(s.manifests) when 'object' then s.manifests end) m
  ), named as materialized (
    select m.user_id, m.document_id, m.device_id, m.path, r.value ->> 'hash' as hash
    from manifest m
    cross join jsonb_array_elements(
      case jsonb_typeof(m.chunks) when 'array' then m.chunks end) r
  ), chunk as materialized (
    -- All chunks, as the old upload knows them: by account, document, paper and hash.
    -- One that no snapshot names is of an upload that was given up.
    select c.user_id, c.document_id, c.paper_path as path, c.chunk_hash as hash,
      c.payload -> 'works' as works, n.hash is not null as named
    from public.citation_tracker_citation_chunks c
    left join (select distinct user_id, document_id, path, hash from named) n
      on (n.user_id, n.document_id, n.path, n.hash)
        = (c.user_id, c.document_id, c.paper_path, c.chunk_hash)
  ), citation as materialized (
    -- Whether a citation is read is not compared, and its form not looked at: it is
    -- kept below as it is.
    select c.user_id, c.document_id, c.path, c.hash, c.named, w.key as work,
      c.path ~ c_paper and w.key ~ c_work as formed
    from chunk c
    cross join jsonb_each(case jsonb_typeof(c.works) when 'object' then c.works end) w
  ), newest as (
    -- Of several records for the monitoring of one path the newest stamp counts, as in
    -- the old merge; two values under it are two rows, so that each has to be held.
    -- `first` is when the first snapshot that holds the record was last written: no
    -- old record is younger than that.
    select *
    from (
      select user_id, path, value, sequence, device, min(updated_at) as first,
        rank() over (
          partition by user_id, path order by sequence desc, device desc
        ) as place
      from (
        select user_id, path, updated_at, value::boolean as value,
          (stamp ->> 'sequence')::bigint as sequence,
          (stamp ->> 'deviceId')::uuid as device
        from target
        where readable
      ) read
      group by user_id, path, value, sequence, device
    ) ranked
    where place = 1
  ), missing as (
    -- Held by a counter that is newer in the old order, or equal with the same value;
    -- or by a time with the same value, or with another value and later. The same value
    -- under an older counter is not held: a later import could win against it with a
    -- decision that the old newest one had beaten.
    select 'monitoring' as kind, o.user_id, o.path, null as thing
    from newest o
    left join public.citation_tracker_sync_accounts a on a.user_id = o.user_id
    left join (
      select account, path, monitored, monitored_sequence, monitored_writer
      from public.citation_tracker_sync_collections
      union all
      select account, path, monitored, monitored_sequence, monitored_writer
      from public.citation_tracker_sync_papers
    ) n on n.account = a.id and n.path = o.path
    where (
      case when n.monitored_sequence < c_time then
        (n.monitored_sequence, n.monitored_writer) > (o.sequence, o.device)
        or ((n.monitored_sequence, n.monitored_writer) = (o.sequence, o.device)
          and n.monitored = o.value)
      else
        n.monitored = o.value
        or n.monitored_sequence > extract(epoch from o.first) * 1000
      end) is not true
    union
    select 'OpenAlex work', m.user_id, m.path, null
    from manifest m
    where m.formed and not exists (
      select
      from public.citation_tracker_sync_accounts a
      join public.citation_tracker_sync_papers p on p.account = a.id
      where a.user_id = m.user_id and p.path = m.path and 'W' || p.seed = m.seed)
    union
    select case when c.named then 'known citations'
        else 'known citations of an upload that was given up' end,
      c.user_id, c.path, c.work
    from citation c
    where c.formed and not exists (
      select
      from public.citation_tracker_sync_accounts a
      join public.citation_tracker_sync_papers p on p.account = a.id
      join public.citation_tracker_sync_relationships r on r.paper = p.id
      where a.user_id = c.user_id and p.path = c.path and 'W' || r.work = c.work)
    union
    select 'missing chunks', n.user_id, n.path, n.hash
    from named n
    where not exists (
      select
      from chunk c
      where (c.user_id, c.document_id, c.path, c.hash)
        = (n.user_id, n.document_id, n.path, n.hash))
    union
    -- The old functions do not check this number.
    select 'incomplete manifests', m.user_id, m.path, null
    from manifest m
    left join (
      select n.user_id, n.device_id, n.path, count(distinct c.work) as works
      from named n
      join citation c on (c.user_id, c.document_id, c.path, c.hash)
        = (n.user_id, n.document_id, n.path, n.hash)
      group by n.user_id, n.device_id, n.path
    ) held on (held.user_id, held.device_id, held.path)
      = (m.user_id, m.device_id, m.path)
    where (coalesce(held.works, 0)::text = m.works) is not true
    union
    select 'unreadable records', u.*, null
    from (
      select user_id, 'targets' from snapshot
      where jsonb_typeof(targets) is distinct from 'object'
      union all
      select user_id, 'citationManifests' from snapshot
      where jsonb_typeof(manifests) is distinct from 'object'
      union all
      select user_id, path from target where readable is not true
      union all
      select user_id, path from manifest where formed is not true
      union all
      select user_id, path from chunk
      where jsonb_typeof(works) is distinct from 'object'
      union all
      select user_id, path from citation where formed is not true
    ) u
  ), line as (
    -- Item keys only: no library, no title, no work. A path in another form can hold
    -- any text, also the number of a library, so nothing of it is shown.
    select k.place, k.stays, format('%s: %s (%s)', k.kind, count(*),
      string_agg(distinct m.key, ', ' order by m.key)) as text, k.kind
    from (
      select kind, case when path ~ c_paper or path ~ c_collection
        then right(path, 8) else 'no item key' end collate "C" as key
      from missing
    ) m
    join (values
      (1, 'monitoring', false), (2, 'OpenAlex work', false),
      (3, 'known citations', false),
      (4, 'known citations of an upload that was given up', true),
      (5, 'missing chunks', true), (6, 'incomplete manifests', true),
      (7, 'unreadable records', true)
    ) k(place, kind, stays) using (kind)
    group by k.place, k.kind, k.stays
  ), compared(place, item, value) as (
    values
      (1, 'accounts compared', (select count(*) from (
        select user_id from snapshot union select user_id from chunk) u)),
      (2, 'snapshots compared', (select count(*) from snapshot)),
      (3, 'papers compared', (select count(*) from (
        select user_id, path from target where path ~ '/items/'
        union select user_id, path from manifest) u)),
      (4, 'collections compared', (select count(*) from (
        select distinct user_id, path from target where path ~ '/collections/') u)),
      (5, 'citations compared', (select count(*) from (
        select distinct user_id, path, work from citation) u))
  )
  select (select string_agg(text, E'\n' order by place) from line),
    (select string_agg(kind, ', ' order by place) from line where stays),
    (select jsonb_agg(jsonb_build_object('item', item, 'value', value) order by place)
     from compared)
  into v_missing, v_stay, v_report;

  if v_missing is not null then
    raise exception using message = concat(
      'Nothing was removed: the new synchronization does not hold all that the old ',
      'tables hold. Not held, by kind, with the number of records and the item keys ',
      E'of their papers and collections:\n', v_missing,
      E'\nThe head of this script says what to do for each kind; then run it again.',
      E'\nNo way leads through the program for: ' || v_stay
        || '. As long as these are missing, the old tables stay.');
  end if;

  -- Everything is held. What goes is the bulk; every decision of the old tables stays,
  -- read and unread too, as it is: a row for each snapshot with its `targets`, and
  -- one for each chunk with the `read` of each work. No cast and no condition, so
  -- nothing is refused or left out on the way. `named_at` is when the first snapshot
  -- that names the chunk was last written. `user_id` refers to nothing: the rows stay
  -- when the account goes.
  if to_regclass('public.citation_tracker_old_decisions') is not null then
    raise exception 'Nothing was removed: public.citation_tracker_old_decisions, '
      'which would keep the old decisions, is there already. Rename it.';
  end if;
  create table public.citation_tracker_old_decisions (
    user_id uuid,
    document_id uuid,
    device_id uuid,
    device_name text,
    path text,
    written_at timestamptz,
    named_at timestamptz,
    decisions jsonb
  );
  -- For its owner alone: the program does not know the table. Every right that the
  -- project gives on new tables by itself is taken back, whoever has it, because row
  -- level security does not stop a TRUNCATE.
  alter table public.citation_tracker_old_decisions enable row level security;
  for v_role in
    select distinct case grantee when 0 then 'public' else grantee::regrole::text end
    from pg_class, aclexplode(relacl)
    where oid = 'public.citation_tracker_old_decisions'::regclass
      and grantee <> relowner
  loop
    execute format(
      'revoke all on public.citation_tracker_old_decisions from %s', v_role);
  end loop;
  insert into public.citation_tracker_old_decisions
  with named as (
    select s.user_id, s.document_id, m.key as path, r.value ->> 'hash' as hash,
      min(s.updated_at) as named_at
    from public.citation_tracker_snapshots s
    cross join jsonb_each(s.payload #> '{document,citationManifests}') m
    cross join jsonb_array_elements(
      case jsonb_typeof(m.value -> 'chunks') when 'array' then m.value -> 'chunks' end
    ) r
    group by s.user_id, s.document_id, m.key, r.value ->> 'hash'
  )
  select s.user_id, s.document_id, s.device_id, d.display_name, null, s.updated_at,
    null, s.payload #> '{document,targets}'
  from public.citation_tracker_snapshots s
  left join public.citation_tracker_devices d using (user_id, device_id)
  union all
  select c.user_id, c.document_id, c.uploaded_by_device_id, d.display_name,
    c.paper_path, c.created_at, n.named_at,
    (select jsonb_object_agg(w.key, w.value -> 'read')
     from jsonb_each(c.payload -> 'works') w)
  from public.citation_tracker_citation_chunks c
  left join public.citation_tracker_devices d
    on (d.user_id, d.device_id) = (c.user_id, c.uploaded_by_device_id)
  left join named n on (n.user_id, n.document_id, n.path, n.hash)
    = (c.user_id, c.document_id, c.paper_path, c.chunk_hash);
  -- A role besides the owner (or one that has its rights or can act as it) can still
  -- empty the table when it may write every table: by TRUNCATE, or by UPDATE or DELETE
  -- where no row level security binds it.
  select r.rolname into v_role
  from pg_roles r
  cross join pg_class t
  where t.oid = 'public.citation_tracker_old_decisions'::regclass
    and not pg_has_role(r.oid, t.relowner, 'USAGE, SET')
    and (has_table_privilege(r.oid, t.oid, 'TRUNCATE')
      or (r.rolbypassrls and has_table_privilege(r.oid, t.oid, 'UPDATE, DELETE')))
  order by r.rolname
  limit 1;
  if found then
    raise exception 'Nothing was removed: the role % could delete the kept decisions. '
      'Take away its right to write every table, or leave the old tables.', v_role;
  end if;

  -- The functions by their names, with every overload that is there; they go first,
  -- because they answer with rows of the tables. RESTRICT: an object of somebody else
  -- that uses one of them ends the script with nothing changed.
  for v_function in
    select format('public.%I(%s)', proname, pg_get_function_identity_arguments(oid))
    from pg_proc
    where pronamespace = 'public'::regnamespace
      and proname in ('citation_tracker_register_device',
        'citation_tracker_put_citation_chunk', 'citation_tracker_put_snapshot',
        'citation_tracker_rename_device', 'citation_tracker_retire_device',
        'citation_tracker_maintain_storage', 'citation_tracker_storage_summary',
        'citation_tracker_check_contract')
    order by 1
  loop
    execute format('drop function %s restrict', v_function);
    v_functions := v_functions || v_function;
  end loop;
  drop table public.citation_tracker_accounts, public.citation_tracker_devices,
    public.citation_tracker_citation_chunks, public.citation_tracker_snapshots
    restrict;

  -- A setting of the session and no table, so that nothing stays behind; after an
  -- error it is empty as before.
  perform set_config('citation_tracker.removal', (v_report || jsonb_build_array(
    jsonb_build_object('item', 'removed tables', 'value',
      'citation_tracker_accounts, citation_tracker_devices, '
      'citation_tracker_citation_chunks, citation_tracker_snapshots'),
    jsonb_build_object('item', 'removed functions', 'value',
      array_to_string(v_functions, ', ')),
    jsonb_build_object('item', 'tables of this plugin that are left', 'value', (
      select string_agg(relname::text, ', ' order by relname::text) from pg_class
      where relnamespace = 'public'::regnamespace and relkind = 'r'
        and relname like 'citation\_tracker\_%')),
    jsonb_build_object('item', 'functions of this plugin that are left', 'value', (
      select string_agg(distinct proname::text, ', ' order by proname::text)
      from pg_proc
      where pronamespace = 'public'::regnamespace
        and proname like 'citation\_tracker\_%'))
  ))::text, false);
end
$removal$;

-- psql goes on after an error, so this says "removed" only with the report of the
-- removal.
select item, value
from jsonb_to_recordset(coalesce(
  nullif(current_setting('citation_tracker.removal', true), ''),
  '[{"item": "result", "value": "Nothing was removed: see the error above."}]'
)::jsonb) as report(item text, value text);
