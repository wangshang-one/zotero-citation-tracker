-- Run after applying supabase/baselines/citation_tracker_sync_v2.sql to an
-- empty disposable Supabase project. Any failed assertion aborts the block.

do $contract$
declare
  v_missing text[];
  v_table text;
  v_function text;
begin
  select array_agg(expected.name order by expected.name)
  into v_missing
  from (
    values
      ('citation_tracker_accounts'),
      ('citation_tracker_devices'),
      ('citation_tracker_citation_chunks'),
      ('citation_tracker_snapshots')
  ) as expected(name)
  where to_regclass('public.' || expected.name) is null;

  if v_missing is not null then
    raise exception 'Missing v2 tables: %', v_missing;
  end if;

  if exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname like 'citation_tracker_%'
      and c.relkind = 'r'
      and not c.relrowsecurity
  ) then
    raise exception 'Every Citation Tracker table must enable RLS.';
  end if;

  foreach v_table in array array[
    'citation_tracker_accounts',
    'citation_tracker_devices',
    'citation_tracker_citation_chunks',
    'citation_tracker_snapshots'
  ] loop
    if has_table_privilege(
      'authenticated',
      'public.' || v_table,
      'INSERT,UPDATE,DELETE'
    ) then
      raise exception 'Authenticated must not write % directly.', v_table;
    end if;
    if has_table_privilege('anon', 'public.' || v_table, 'SELECT') then
      raise exception 'Anonymous users must not read %.', v_table;
    end if;
  end loop;

  foreach v_function in array array[
    'public.citation_tracker_register_device(uuid,text,text,text)',
    'public.citation_tracker_put_citation_chunk(uuid,uuid,text,integer,text,text)',
    'public.citation_tracker_put_snapshot(uuid,bigint,uuid,bigint,text,timestamptz,text,text)',
    'public.citation_tracker_rename_device(uuid,text)',
    'public.citation_tracker_retire_device(uuid,uuid)',
    'public.citation_tracker_maintain_storage(uuid)',
    'public.citation_tracker_storage_summary(uuid)',
    'public.citation_tracker_check_contract()'
  ] loop
    if has_function_privilege('anon', v_function, 'EXECUTE') then
      raise exception 'Anonymous users must not execute %.', v_function;
    end if;
  end loop;

  if not has_function_privilege(
    'authenticated',
    'public.citation_tracker_put_citation_chunk(uuid,uuid,text,integer,text,text)',
    'EXECUTE'
  ) then
    raise exception 'Authenticated cannot call the guarded chunk RPC.';
  end if;

  if not has_function_privilege(
    'authenticated',
    'public.citation_tracker_rename_device(uuid,text)',
    'EXECUTE'
  ) or not has_function_privilege(
    'authenticated',
    'public.citation_tracker_retire_device(uuid,uuid)',
    'EXECUTE'
  ) or not has_function_privilege(
    'authenticated',
    'public.citation_tracker_maintain_storage(uuid)',
    'EXECUTE'
  ) or not has_function_privilege(
    'authenticated',
    'public.citation_tracker_storage_summary(uuid)',
    'EXECUTE'
  ) or not has_function_privilege(
    'authenticated',
    'public.citation_tracker_check_contract()',
    'EXECUTE'
  ) then
    raise exception 'Authenticated lifecycle or contract RPC grants are incomplete.';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'citation_tracker_storage_summary'
      and p.pronargs = 1
      and not p.prosecdef
      and p.provolatile = 's'
  ) then
    raise exception 'Storage summary must be a stable SECURITY INVOKER RPC.';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'citation_tracker_maintain_storage'
      and p.pronargs = 1
      and position('citation_tracker_accounts' in p.prosrc) > 0
      and position('for update' in lower(p.prosrc)) > 0
      and position('citation_tracker_accounts' in p.prosrc)
        < position('for update' in lower(p.prosrc))
      and position('for update' in lower(p.prosrc))
        < position(
          'delete from public.citation_tracker_citation_chunks' in p.prosrc
        )
  ) then
    raise exception 'Storage maintenance must serialize through the account row.';
  end if;

  if not has_function_privilege(
    'authenticated',
    'public.citation_tracker_put_snapshot(uuid,bigint,uuid,bigint,text,timestamptz,text,text)',
    'EXECUTE'
  ) then
    raise exception 'Authenticated cannot call the guarded snapshot RPC.';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.citation_tracker_snapshots'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%schema_version = 2%'
  ) then
    raise exception 'Snapshot schema must be fixed to v2.';
  end if;

  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'citation_tracker_snapshots'
  ) then
    raise exception 'Snapshot table is missing from Supabase Realtime.';
  end if;

end;
$contract$;
