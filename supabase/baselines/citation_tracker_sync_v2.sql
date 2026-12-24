-- Citation Tracker canonical hosted schema v2.
--
-- This is a clean-project baseline, not an in-place migration. It intentionally
-- contains no DROP statements and must not be run over the active schema-v1
-- tables. Apply it only to a fresh Supabase project (or after the separately
-- reviewed test-project reset) once the schema-v2 client is ready.

begin;

create extension if not exists pgcrypto with schema extensions;

create table public.citation_tracker_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  document_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.citation_tracker_devices (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  display_name text not null check (char_length(display_name) between 1 and 100),
  platform text not null check (char_length(platform) between 1 and 50),
  app_version text not null check (char_length(app_version) between 1 and 64),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  retired_at timestamptz,
  retired_by_device_id uuid,
  primary key (user_id, device_id),
  foreign key (user_id, retired_by_device_id)
    references public.citation_tracker_devices(user_id, device_id)
    on delete restrict
);

create table public.citation_tracker_citation_chunks (
  user_id uuid not null,
  document_id uuid not null,
  chunk_hash text not null check (chunk_hash ~ '^[0-9a-f]{64}$'),
  paper_path text not null check (char_length(paper_path) between 1 and 512),
  work_count integer not null check (work_count between 1 and 10000),
  payload_text text not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  uploaded_by_device_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, document_id, chunk_hash),
  foreign key (user_id, uploaded_by_device_id)
    references public.citation_tracker_devices(user_id, device_id)
    on delete restrict
);

create table public.citation_tracker_snapshots (
  user_id uuid not null,
  device_id uuid not null,
  document_id uuid not null,
  generation bigint not null check (generation > 0),
  revision bigint not null check (revision > 0),
  schema_version integer not null check (schema_version = 2),
  app_version text not null check (char_length(app_version) between 1 and 64),
  payload_text text not null,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  payload_hash text not null check (payload_hash ~ '^[0-9a-f]{64}$'),
  written_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, device_id),
  foreign key (user_id, device_id)
    references public.citation_tracker_devices(user_id, device_id)
    on delete cascade
);

alter table public.citation_tracker_accounts enable row level security;
alter table public.citation_tracker_devices enable row level security;
alter table public.citation_tracker_citation_chunks enable row level security;
alter table public.citation_tracker_snapshots enable row level security;

revoke all on public.citation_tracker_accounts from public, anon;
revoke all on public.citation_tracker_devices from public, anon;
revoke all on public.citation_tracker_citation_chunks from public, anon;
revoke all on public.citation_tracker_snapshots from public, anon;
revoke insert, update, delete on public.citation_tracker_accounts from authenticated;
revoke insert, update, delete on public.citation_tracker_devices from authenticated;
revoke insert, update, delete on public.citation_tracker_citation_chunks from authenticated;
revoke insert, update, delete on public.citation_tracker_snapshots from authenticated;
grant select on public.citation_tracker_accounts to authenticated;
grant select on public.citation_tracker_devices to authenticated;
grant select on public.citation_tracker_citation_chunks to authenticated;
grant select on public.citation_tracker_snapshots to authenticated;

create policy citation_tracker_accounts_select_own
  on public.citation_tracker_accounts
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy citation_tracker_devices_select_own
  on public.citation_tracker_devices
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy citation_tracker_citation_chunks_select_own
  on public.citation_tracker_citation_chunks
  for select to authenticated
  using ((select auth.uid()) = user_id);

create policy citation_tracker_snapshots_select_own
  on public.citation_tracker_snapshots
  for select to authenticated
  using ((select auth.uid()) = user_id);

create function public.citation_tracker_register_device(
  p_device_id uuid,
  p_display_name text,
  p_platform text,
  p_app_version text
)
returns public.citation_tracker_devices
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_existing public.citation_tracker_devices;
  v_device public.citation_tracker_devices;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Authentication required.';
  end if;
  if p_device_id is null
    or p_display_name is null
    or p_platform is null
    or p_app_version is null
    or char_length(btrim(p_display_name)) not between 1 and 100
    or char_length(btrim(p_platform)) not between 1 and 50
    or char_length(btrim(p_app_version)) not between 1 and 64 then
    raise exception using errcode = '22023', message = 'Invalid device registration.';
  end if;

  insert into public.citation_tracker_accounts (user_id)
  values (v_user_id)
  on conflict (user_id) do nothing;

  select * into v_existing
  from public.citation_tracker_devices
  where user_id = v_user_id and device_id = p_device_id
  for update;

  if found and v_existing.retired_at is not null then
    raise exception using errcode = '55000', message = 'This device is retired.';
  end if;

  insert into public.citation_tracker_devices (
    user_id, device_id, display_name, platform, app_version, last_seen_at
  ) values (
    v_user_id, p_device_id, btrim(p_display_name), btrim(p_platform),
    btrim(p_app_version), now()
  )
  on conflict (user_id, device_id) do update set
    platform = excluded.platform,
    app_version = excluded.app_version,
    last_seen_at = now()
  returning * into v_device;

  return v_device;
end;
$function$;

create function public.citation_tracker_put_citation_chunk(
  p_device_id uuid,
  p_document_id uuid,
  p_paper_path text,
  p_work_count integer,
  p_payload_text text,
  p_chunk_hash text
)
returns public.citation_tracker_citation_chunks
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_account public.citation_tracker_accounts;
  v_device public.citation_tracker_devices;
  v_payload jsonb;
  v_hash text;
  v_existing public.citation_tracker_citation_chunks;
  v_result public.citation_tracker_citation_chunks;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Authentication required.';
  end if;
  if p_device_id is null or p_document_id is null
    or p_paper_path is null or char_length(p_paper_path) not between 1 and 512
    or p_work_count is null or p_work_count not between 1 and 10000
    or p_payload_text is null
    or octet_length(convert_to(p_payload_text, 'UTF8')) > 2097152
    or p_chunk_hash is null or p_chunk_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'Invalid citation chunk arguments.';
  end if;

  begin
    v_payload := p_payload_text::jsonb;
  exception when others then
    raise exception using errcode = '22023', message = 'Citation chunk contains invalid JSON.';
  end;

  v_hash := encode(extensions.digest(convert_to(p_payload_text, 'UTF8'), 'sha256'), 'hex');
  if v_hash <> p_chunk_hash then
    raise exception using errcode = '22023', message = 'Citation chunk hash mismatch.';
  end if;
  if jsonb_typeof(v_payload) is distinct from 'object'
    or v_payload->>'format' is distinct from 'citation-tracker-citation-chunk'
    or (v_payload->>'schemaVersion')::integer is distinct from 2
    or (v_payload->>'documentId')::uuid is distinct from p_document_id
    or v_payload->>'paperPath' is distinct from p_paper_path
    or jsonb_typeof(v_payload->'works') is distinct from 'object'
    or (
      select count(*)::integer
      from jsonb_object_keys(v_payload->'works')
    ) is distinct from p_work_count then
    raise exception using errcode = '22023', message = 'Citation chunk does not match its write arguments.';
  end if;

  select * into v_device
  from public.citation_tracker_devices
  where user_id = v_user_id and device_id = p_device_id;
  if not found then
    raise exception using errcode = '23503', message = 'Register this device before writing citation chunks.';
  end if;
  if v_device.retired_at is not null then
    raise exception using errcode = '55000', message = 'A retired device cannot write citation chunks.';
  end if;

  select * into v_account
  from public.citation_tracker_accounts
  where user_id = v_user_id
  for update;
  if not found then
    raise exception using errcode = '23503', message = 'Register this device before writing citation chunks.';
  end if;
  if v_account.document_id is null then
    update public.citation_tracker_accounts
    set document_id = p_document_id, updated_at = now()
    where user_id = v_user_id
    returning * into v_account;
  elsif v_account.document_id <> p_document_id then
    -- Another first device may have established the lineage after this client
    -- read the account row. Make that race retryable so the client reloads and
    -- retargets instead of surfacing a permanent validation failure.
    raise exception using errcode = '40001', message = 'Citation chunk document lineage changed; reload before retrying.';
  end if;

  select * into v_existing
  from public.citation_tracker_citation_chunks
  where user_id = v_user_id
    and document_id = p_document_id
    and chunk_hash = p_chunk_hash;
  if found then
    if v_existing.payload_text <> p_payload_text
      or v_existing.paper_path <> p_paper_path
      or v_existing.work_count <> p_work_count then
      raise exception using errcode = '23505', message = 'Immutable citation chunk collision.';
    end if;
    return v_existing;
  end if;

  insert into public.citation_tracker_citation_chunks (
    user_id, document_id, chunk_hash, paper_path, work_count,
    payload_text, payload, uploaded_by_device_id
  ) values (
    v_user_id, p_document_id, p_chunk_hash, p_paper_path, p_work_count,
    p_payload_text, v_payload, p_device_id
  ) returning * into v_result;

  update public.citation_tracker_devices
  set last_seen_at = now()
  where user_id = v_user_id and device_id = p_device_id;

  return v_result;
end;
$function$;

create function public.citation_tracker_put_snapshot(
  p_device_id uuid,
  p_expected_revision bigint,
  p_document_id uuid,
  p_generation bigint,
  p_app_version text,
  p_written_at timestamptz,
  p_payload_text text,
  p_payload_hash text
)
returns public.citation_tracker_snapshots
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_account public.citation_tracker_accounts;
  v_device public.citation_tracker_devices;
  v_payload jsonb;
  v_hash text;
  v_current public.citation_tracker_snapshots;
  v_result public.citation_tracker_snapshots;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Authentication required.';
  end if;
  if p_device_id is null or p_document_id is null
    or p_generation is null or p_generation < 1
    or p_app_version is null
    or char_length(btrim(p_app_version)) not between 1 and 64
    or p_written_at is null or p_payload_text is null
    or octet_length(convert_to(p_payload_text, 'UTF8')) > 26214400
    or p_payload_hash is null or p_payload_hash !~ '^[0-9a-f]{64}$' then
    raise exception using errcode = '22023', message = 'Invalid snapshot arguments.';
  end if;

  begin
    v_payload := p_payload_text::jsonb;
  exception when others then
    raise exception using errcode = '22023', message = 'Snapshot contains invalid JSON.';
  end;

  v_hash := encode(extensions.digest(convert_to(p_payload_text, 'UTF8'), 'sha256'), 'hex');
  if v_hash <> p_payload_hash then
    raise exception using errcode = '22023', message = 'Snapshot hash mismatch.';
  end if;
  if jsonb_typeof(v_payload) is distinct from 'object'
    or v_payload->>'format' is distinct from 'citation-tracker-device-snapshot'
    or (v_payload->>'schemaVersion')::integer is distinct from 2
    or (v_payload->>'deviceId')::uuid is distinct from p_device_id
    or (v_payload->>'generation')::bigint is distinct from p_generation
    or (v_payload->>'writtenAt')::timestamptz is distinct from p_written_at
    or jsonb_typeof(v_payload->'document') is distinct from 'object'
    or (v_payload->'document'->>'schemaVersion')::integer is distinct from 2
    or (v_payload->'document'->>'documentId')::uuid is distinct from p_document_id
    or v_payload->'document'->>'updatedBy' is distinct from p_device_id::text
    or jsonb_typeof(v_payload->'document'->'citationManifests') is distinct from 'object' then
    raise exception using errcode = '22023', message = 'Snapshot envelope does not match its write arguments.';
  end if;

  select * into v_device
  from public.citation_tracker_devices
  where user_id = v_user_id and device_id = p_device_id;
  if not found then
    raise exception using errcode = '23503', message = 'Register this device before writing a snapshot.';
  end if;
  if v_device.retired_at is not null then
    raise exception using errcode = '55000', message = 'A retired device cannot write snapshots.';
  end if;

  select * into v_account
  from public.citation_tracker_accounts
  where user_id = v_user_id
  for update;
  if not found then
    raise exception using errcode = '23503', message = 'Register this device before writing a snapshot.';
  end if;
  if v_account.document_id is null then
    update public.citation_tracker_accounts
    set document_id = p_document_id, updated_at = now()
    where user_id = v_user_id
    returning * into v_account;
  elsif v_account.document_id <> p_document_id then
    raise exception using errcode = '40001', message = 'Snapshot document lineage changed; reload before retrying.';
  end if;

  if exists (
    select 1
    from jsonb_each(v_payload->'document'->'citationManifests') as manifest
    where jsonb_typeof(manifest.value) is distinct from 'object'
      or jsonb_typeof(manifest.value->'chunks') is distinct from 'array'
  ) then
    raise exception using errcode = '22023', message = 'Snapshot contains an invalid citation manifest.';
  end if;

  if exists (
    select 1
    from jsonb_each(v_payload->'document'->'citationManifests') as manifest
    cross join lateral jsonb_array_elements(manifest.value->'chunks') as reference
    left join public.citation_tracker_citation_chunks as chunk
      on chunk.user_id = v_user_id
      and chunk.document_id = p_document_id
      and chunk.chunk_hash = reference->>'hash'
      and chunk.paper_path = manifest.key
      and chunk.work_count = (reference->>'workCount')::integer
    where chunk.chunk_hash is null
  ) then
    raise exception using errcode = '23503', message = 'Snapshot references an unavailable citation chunk.';
  end if;

  select * into v_current
  from public.citation_tracker_snapshots
  where user_id = v_user_id and device_id = p_device_id
  for update;

  if found then
    if v_current.generation = p_generation
      and v_current.payload_hash = p_payload_hash then
      return v_current;
    end if;
    if p_expected_revision is null or p_expected_revision <> v_current.revision then
      raise exception using errcode = '40001', message = 'Snapshot revision conflict; reload before retrying.';
    end if;
    if p_generation <= v_current.generation then
      raise exception using errcode = '22023', message = 'Snapshot generation must increase.';
    end if;

    update public.citation_tracker_snapshots set
      document_id = p_document_id,
      generation = p_generation,
      revision = v_current.revision + 1,
      app_version = btrim(p_app_version),
      payload_text = p_payload_text,
      payload = v_payload,
      payload_hash = p_payload_hash,
      written_at = p_written_at,
      updated_at = now()
    where user_id = v_user_id and device_id = p_device_id
    returning * into v_result;
  else
    if coalesce(p_expected_revision, 0) <> 0 then
      raise exception using errcode = '40001', message = 'Snapshot revision conflict; reload before retrying.';
    end if;
    insert into public.citation_tracker_snapshots (
      user_id, device_id, document_id, generation, revision, schema_version,
      app_version, payload_text, payload, payload_hash, written_at
    ) values (
      v_user_id, p_device_id, p_document_id, p_generation, 1, 2,
      btrim(p_app_version), p_payload_text, v_payload, p_payload_hash, p_written_at
    ) returning * into v_result;
  end if;

  update public.citation_tracker_devices
  set last_seen_at = now(), app_version = btrim(p_app_version)
  where user_id = v_user_id and device_id = p_device_id;

  return v_result;
end;
$function$;

create function public.citation_tracker_rename_device(
  p_device_id uuid,
  p_display_name text
)
returns public.citation_tracker_devices
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_device public.citation_tracker_devices;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Authentication required.';
  end if;
  if p_device_id is null or p_display_name is null
    or char_length(btrim(p_display_name)) not between 1 and 100 then
    raise exception using errcode = '22023', message = 'Invalid device name.';
  end if;

  update public.citation_tracker_devices
  set display_name = btrim(p_display_name)
  where user_id = v_user_id and device_id = p_device_id
  returning * into v_device;
  if not found then
    raise exception using errcode = 'P0002', message = 'Device not found.';
  end if;
  return v_device;
end;
$function$;

create function public.citation_tracker_retire_device(
  p_retiring_device_id uuid,
  p_device_id uuid
)
returns public.citation_tracker_devices
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := auth.uid();
  v_actor public.citation_tracker_devices;
  v_device public.citation_tracker_devices;
begin
  if v_user_id is null then
    raise exception using errcode = '28000', message = 'Authentication required.';
  end if;
  if p_retiring_device_id is null or p_device_id is null
    or p_retiring_device_id = p_device_id then
    raise exception using errcode = '22023', message = 'Invalid device retirement.';
  end if;

  select * into v_actor
  from public.citation_tracker_devices
  where user_id = v_user_id and device_id = p_retiring_device_id;
  if not found or v_actor.retired_at is not null then
    raise exception using errcode = '55000', message = 'The retiring device is unavailable.';
  end if;

  select * into v_device
  from public.citation_tracker_devices
  where user_id = v_user_id and device_id = p_device_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Device not found.';
  end if;
  if v_device.retired_at is null then
    update public.citation_tracker_devices
    set retired_at = now(), retired_by_device_id = p_retiring_device_id
    where user_id = v_user_id and device_id = p_device_id
    returning * into v_device;
  end if;
  return v_device;
end;
$function$;

create function public.citation_tracker_maintain_storage(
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

create function public.citation_tracker_check_contract()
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
    and coalesce(has_function_privilege(
      'authenticated',
      to_regprocedure('public.citation_tracker_register_device(uuid,text,text,text)'),
      'EXECUTE'
    ), false)
    and coalesce(has_function_privilege(
      'authenticated',
      to_regprocedure('public.citation_tracker_put_citation_chunk(uuid,uuid,text,integer,text,text)'),
      'EXECUTE'
    ), false)
    and coalesce(has_function_privilege(
      'authenticated',
      to_regprocedure('public.citation_tracker_put_snapshot(uuid,bigint,uuid,bigint,text,timestamptz,text,text)'),
      'EXECUTE'
    ), false);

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

revoke all on function public.citation_tracker_register_device(uuid, text, text, text)
  from public, anon;
revoke all on function public.citation_tracker_put_citation_chunk(
  uuid, uuid, text, integer, text, text
) from public, anon;
revoke all on function public.citation_tracker_put_snapshot(
  uuid, bigint, uuid, bigint, text, timestamptz, text, text
) from public, anon;
revoke all on function public.citation_tracker_rename_device(uuid, text)
  from public, anon;
revoke all on function public.citation_tracker_retire_device(uuid, uuid)
  from public, anon;
revoke all on function public.citation_tracker_maintain_storage(uuid)
  from public, anon;
revoke all on function public.citation_tracker_storage_summary(uuid)
  from public, anon;
revoke all on function public.citation_tracker_check_contract()
  from public, anon;

grant execute on function public.citation_tracker_register_device(uuid, text, text, text)
  to authenticated;
grant execute on function public.citation_tracker_put_citation_chunk(
  uuid, uuid, text, integer, text, text
) to authenticated;
grant execute on function public.citation_tracker_put_snapshot(
  uuid, bigint, uuid, bigint, text, timestamptz, text, text
) to authenticated;
grant execute on function public.citation_tracker_rename_device(uuid, text)
  to authenticated;
grant execute on function public.citation_tracker_retire_device(uuid, uuid)
  to authenticated;
grant execute on function public.citation_tracker_maintain_storage(uuid)
  to authenticated;
grant execute on function public.citation_tracker_storage_summary(uuid)
  to authenticated;
grant execute on function public.citation_tracker_check_contract()
  to authenticated;
grant usage on schema public to authenticated;

alter table public.citation_tracker_snapshots replica identity full;

do $block$
begin
  if not exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'citation_tracker_snapshots'
  ) then
    alter publication supabase_realtime
      add table public.citation_tracker_snapshots;
  end if;
end;
$block$;

commit;
