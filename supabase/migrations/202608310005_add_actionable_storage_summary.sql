-- Replace the engineering-oriented storage summary with an actionable v2
-- summary relative to the current device. Core guarded synchronization stays
-- independent from this optional read-only capability.

begin;

drop function if exists public.citation_tracker_storage_summary();

create function public.citation_tracker_storage_summary(
  p_device_id uuid
)
returns jsonb
language plpgsql
security invoker
stable
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_actor_snapshot public.citation_tracker_snapshots;
  v_retained_device_snapshots bigint := 0;
  v_active_device_snapshots bigint := 0;
  v_retired_device_snapshots bigint := 0;
  v_eligible_retired_snapshots bigint := 0;
  v_eligible_retired_snapshot_payload_bytes bigint := 0;
  v_snapshot_payload_bytes bigint := 0;
  v_citation_chunks bigint := 0;
  v_citation_chunk_payload_bytes bigint := 0;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Authentication required.';
  end if;
  if p_device_id is null then
    raise exception using errcode = '22023', message = 'Invalid summary device.';
  end if;

  select * into v_actor_snapshot
  from public.citation_tracker_snapshots
  where user_id = v_user_id and device_id = p_device_id;

  select count(*)::bigint,
         count(*) filter (where device.retired_at is null)::bigint,
         count(*) filter (where device.retired_at is not null)::bigint,
         coalesce(sum(octet_length(snapshot.payload_text)), 0)::bigint
  into v_retained_device_snapshots,
       v_active_device_snapshots,
       v_retired_device_snapshots,
       v_snapshot_payload_bytes
  from public.citation_tracker_snapshots as snapshot
  join public.citation_tracker_devices as device
    on device.user_id = snapshot.user_id
   and device.device_id = snapshot.device_id
  where snapshot.user_id = v_user_id;

  if v_actor_snapshot.device_id is not null then
    select count(*)::bigint,
           coalesce(sum(octet_length(snapshot.payload_text)), 0)::bigint
    into v_eligible_retired_snapshots,
         v_eligible_retired_snapshot_payload_bytes
    from public.citation_tracker_snapshots as snapshot
    join public.citation_tracker_devices as device
      on device.user_id = snapshot.user_id
     and device.device_id = snapshot.device_id
    where snapshot.user_id = v_user_id
      and snapshot.device_id <> p_device_id
      and device.retired_at is not null
      and snapshot.document_id = v_actor_snapshot.document_id
      and v_actor_snapshot.updated_at > snapshot.updated_at;
  end if;

  select count(*)::bigint,
         coalesce(sum(octet_length(payload_text)), 0)::bigint
  into v_citation_chunks, v_citation_chunk_payload_bytes
  from public.citation_tracker_citation_chunks
  where user_id = v_user_id;

  return jsonb_build_object(
    'retained_device_snapshots', v_retained_device_snapshots,
    'active_device_snapshots', v_active_device_snapshots,
    'retired_device_snapshots', v_retired_device_snapshots,
    'eligible_retired_snapshots', v_eligible_retired_snapshots,
    'eligible_retired_snapshot_payload_bytes',
      v_eligible_retired_snapshot_payload_bytes,
    'snapshot_payload_bytes', v_snapshot_payload_bytes,
    'citation_chunks', v_citation_chunks,
    'citation_chunk_payload_bytes', v_citation_chunk_payload_bytes,
    'total_payload_bytes',
      v_snapshot_payload_bytes + v_citation_chunk_payload_bytes
  );
end;
$function$;

revoke all on function public.citation_tracker_storage_summary(uuid)
  from public, anon;
grant execute on function public.citation_tracker_storage_summary(uuid)
  to authenticated;

create or replace function public.citation_tracker_check_contract()
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_schema_ready boolean;
  v_rls_ready boolean;
  v_guarded_writes_ready boolean;
  v_realtime_ready boolean;
  v_device_management_ready boolean;
  v_storage_maintenance_ready boolean;
  v_storage_summary_ready boolean;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Authentication required.';
  end if;

  select count(*) = 4 into v_schema_ready
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind = 'r'
    and c.relname in (
      'citation_tracker_accounts',
      'citation_tracker_devices',
      'citation_tracker_citation_chunks',
      'citation_tracker_snapshots'
    );
  v_schema_ready := v_schema_ready and exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = to_regclass('public.citation_tracker_snapshots')
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%schema_version = 2%'
  );

  select count(*) = 4 into v_rls_ready
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind = 'r'
    and c.relrowsecurity
    and c.relname in (
      'citation_tracker_accounts',
      'citation_tracker_devices',
      'citation_tracker_citation_chunks',
      'citation_tracker_snapshots'
    );

  v_guarded_writes_ready := v_schema_ready
    and coalesce(not has_table_privilege('authenticated', to_regclass('public.citation_tracker_accounts'), 'INSERT,UPDATE,DELETE'), false)
    and coalesce(not has_table_privilege('authenticated', to_regclass('public.citation_tracker_devices'), 'INSERT,UPDATE,DELETE'), false)
    and coalesce(not has_table_privilege('authenticated', to_regclass('public.citation_tracker_citation_chunks'), 'INSERT,UPDATE,DELETE'), false)
    and coalesce(not has_table_privilege('authenticated', to_regclass('public.citation_tracker_snapshots'), 'INSERT,UPDATE,DELETE'), false)
    and coalesce(has_function_privilege('authenticated', to_regprocedure('public.citation_tracker_register_device(uuid,text,text,text)'), 'EXECUTE'), false)
    and coalesce(has_function_privilege('authenticated', to_regprocedure('public.citation_tracker_put_citation_chunk(uuid,uuid,text,integer,text,text)'), 'EXECUTE'), false)
    and coalesce(has_function_privilege('authenticated', to_regprocedure('public.citation_tracker_put_snapshot(uuid,bigint,uuid,bigint,text,timestamptz,text,text)'), 'EXECUTE'), false);

  select exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'citation_tracker_snapshots'
  ) into v_realtime_ready;

  v_device_management_ready := coalesce(has_function_privilege(
    'authenticated',
    to_regprocedure('public.citation_tracker_rename_device(uuid,text)'),
    'EXECUTE'
  ), false) and coalesce(has_function_privilege(
    'authenticated',
    to_regprocedure('public.citation_tracker_retire_device(uuid,uuid)'),
    'EXECUTE'
  ), false);
  v_storage_maintenance_ready := coalesce(has_function_privilege(
    'authenticated',
    to_regprocedure('public.citation_tracker_maintain_storage(uuid)'),
    'EXECUTE'
  ), false);
  v_storage_summary_ready := coalesce(has_function_privilege(
    'authenticated',
    to_regprocedure('public.citation_tracker_storage_summary(uuid)'),
    'EXECUTE'
  ), false);

  return jsonb_build_object(
    'contract_version', 2,
    'schema_version', 2,
    'schema_ready', v_schema_ready,
    'rls_ready', v_rls_ready,
    'guarded_writes_ready', v_guarded_writes_ready,
    'realtime_ready', v_realtime_ready,
    'device_management_ready', v_device_management_ready,
    'storage_maintenance_ready', v_storage_maintenance_ready,
    'storage_summary_ready', v_storage_summary_ready,
    'ready', v_schema_ready and v_rls_ready and v_guarded_writes_ready
      and v_realtime_ready and v_device_management_ready
  );
end;
$function$;

commit;
