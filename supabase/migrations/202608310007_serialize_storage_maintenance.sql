-- Serialize conservative storage maintenance with every guarded chunk and
-- snapshot write for the same authenticated account. All three RPCs lock the
-- account row before inspecting chunk references, so maintenance cannot delete
-- a chunk after a concurrent snapshot has validated it but before it commits.

begin;

create or replace function public.citation_tracker_maintain_storage(
  p_device_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_account public.citation_tracker_accounts;
  v_actor public.citation_tracker_devices;
  v_actor_snapshot public.citation_tracker_snapshots;
  v_retired_snapshot_count integer := 0;
  v_retired_snapshots_deleted integer := 0;
  v_citation_chunks_deleted integer := 0;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Authentication required.';
  end if;
  if p_device_id is null then
    raise exception using errcode = '22023', message = 'Invalid maintenance device.';
  end if;

  select * into v_account
  from public.citation_tracker_accounts
  where user_id = v_user_id
  for update;
  if not found then
    raise exception using errcode = '55000', message = 'The maintenance account is unavailable.';
  end if;

  select * into v_actor
  from public.citation_tracker_devices
  where user_id = v_user_id and device_id = p_device_id;
  if not found or v_actor.retired_at is not null then
    raise exception using errcode = '55000', message = 'The maintenance device is unavailable.';
  end if;

  select * into v_actor_snapshot
  from public.citation_tracker_snapshots
  where user_id = v_user_id and device_id = p_device_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'Synchronize this device before storage maintenance.';
  end if;

  select count(*)::integer into v_retired_snapshot_count
  from public.citation_tracker_snapshots as snapshot
  join public.citation_tracker_devices as device
    on device.user_id = snapshot.user_id
   and device.device_id = snapshot.device_id
  where snapshot.user_id = v_user_id
    and snapshot.device_id <> p_device_id
    and device.retired_at is not null;

  delete from public.citation_tracker_snapshots as snapshot
  using public.citation_tracker_devices as device
  where snapshot.user_id = v_user_id
    and snapshot.device_id <> p_device_id
    and device.user_id = snapshot.user_id
    and device.device_id = snapshot.device_id
    and device.retired_at is not null
    and snapshot.document_id = v_actor_snapshot.document_id
    and v_actor_snapshot.updated_at > snapshot.updated_at;
  get diagnostics v_retired_snapshots_deleted = row_count;

  delete from public.citation_tracker_citation_chunks as chunk
  where chunk.user_id = v_user_id
    and not exists (
      select 1
      from public.citation_tracker_snapshots as snapshot
      where snapshot.user_id = chunk.user_id
        and snapshot.document_id = chunk.document_id
        and position(chunk.chunk_hash in snapshot.payload_text) > 0
    );
  get diagnostics v_citation_chunks_deleted = row_count;

  return jsonb_build_object(
    'retired_snapshots_deleted', v_retired_snapshots_deleted,
    'retired_snapshots_retained',
      v_retired_snapshot_count - v_retired_snapshots_deleted,
    'citation_chunks_deleted', v_citation_chunks_deleted
  );
end;
$function$;

revoke all on function public.citation_tracker_maintain_storage(uuid)
  from public, anon;
grant execute on function public.citation_tracker_maintain_storage(uuid)
  to authenticated;

commit;
