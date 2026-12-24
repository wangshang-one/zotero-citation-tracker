-- Run only in a disposable Supabase project after the canonical v2 baseline.
-- Every fixture change is rolled back. The test proves account isolation for
-- the read-only summary and conservative maintenance behavior for referenced,
-- unreferenced, and other-account chunks.

begin;

insert into auth.users (id, aud, role, email, created_at, updated_at)
values
  (
    '10000000-0000-4000-8000-000000000001',
    'authenticated',
    'authenticated',
    'citation-tracker-lifecycle-a@example.invalid',
    now(),
    now()
  ),
  (
    '10000000-0000-4000-8000-000000000002',
    'authenticated',
    'authenticated',
    'citation-tracker-lifecycle-b@example.invalid',
    now(),
    now()
  );

insert into public.citation_tracker_devices (
  user_id,
  device_id,
  display_name,
  platform,
  app_version,
  last_seen_at,
  created_at,
  retired_at,
  retired_by_device_id
)
values
  (
    '10000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    'Account A active',
    'test',
    '0.16.43',
    '2026-08-31T02:00:00Z',
    '2026-08-31T00:00:00Z',
    null,
    null
  ),
  (
    '10000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000002',
    'Account A retired',
    'test',
    '0.16.43',
    '2026-08-31T01:00:00Z',
    '2026-08-31T00:00:00Z',
    '2026-08-31T01:30:00Z',
    '20000000-0000-4000-8000-000000000001'
  ),
  (
    '10000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000003',
    'Account B active',
    'test',
    '0.16.43',
    '2026-08-31T02:00:00Z',
    '2026-08-31T00:00:00Z',
    null,
    null
  );

insert into public.citation_tracker_citation_chunks (
  user_id,
  document_id,
  chunk_hash,
  paper_path,
  work_count,
  payload_text,
  payload,
  uploaded_by_device_id,
  created_at
)
values
  (
    '10000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    repeat('a', 64),
    'users/1/items/ACTIVE01',
    1,
    '{"fixture":"account-a-referenced"}',
    '{"fixture":"account-a-referenced"}'::jsonb,
    '20000000-0000-4000-8000-000000000001',
    '2026-08-31T00:00:00Z'
  ),
  (
    '10000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    repeat('b', 64),
    'users/1/items/ORPHAN01',
    1,
    '{"fixture":"account-a-unreferenced"}',
    '{"fixture":"account-a-unreferenced"}'::jsonb,
    '20000000-0000-4000-8000-000000000001',
    '2026-08-31T00:00:00Z'
  ),
  (
    '10000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000002',
    repeat('c', 64),
    'users/2/items/OTHER001',
    1,
    '{"fixture":"account-b-unreferenced"}',
    '{"fixture":"account-b-unreferenced"}'::jsonb,
    '20000000-0000-4000-8000-000000000003',
    '2026-08-31T00:00:00Z'
  );

insert into public.citation_tracker_snapshots (
  user_id,
  device_id,
  document_id,
  generation,
  revision,
  schema_version,
  app_version,
  payload_text,
  payload,
  payload_hash,
  written_at,
  updated_at
)
values
  (
    '10000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000001',
    '30000000-0000-4000-8000-000000000001',
    2,
    2,
    2,
    '0.16.43',
    '{"chunk":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}',
    '{}'::jsonb,
    repeat('d', 64),
    '2026-08-31T02:00:00Z',
    '2026-08-31T02:00:00Z'
  ),
  (
    '10000000-0000-4000-8000-000000000001',
    '20000000-0000-4000-8000-000000000002',
    '30000000-0000-4000-8000-000000000001',
    1,
    1,
    2,
    '0.16.43',
    '{"chunk":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}',
    '{}'::jsonb,
    repeat('e', 64),
    '2026-08-31T01:00:00Z',
    '2026-08-31T01:00:00Z'
  ),
  (
    '10000000-0000-4000-8000-000000000002',
    '20000000-0000-4000-8000-000000000003',
    '30000000-0000-4000-8000-000000000002',
    1,
    1,
    2,
    '0.16.43',
    '{"fixture":"account-b"}',
    '{}'::jsonb,
    repeat('f', 64),
    '2026-08-31T02:00:00Z',
    '2026-08-31T02:00:00Z'
  );

set local role authenticated;
select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-4000-8000-000000000001',
  true
);

do $account_a_summary$
declare
  v_summary jsonb := public.citation_tracker_storage_summary(
    '20000000-0000-4000-8000-000000000001'
  );
begin
  if (v_summary->>'retained_device_snapshots')::integer <> 2
    or (v_summary->>'active_device_snapshots')::integer <> 1
    or (v_summary->>'retired_device_snapshots')::integer <> 1
    or (v_summary->>'eligible_retired_snapshots')::integer <> 1
    or (v_summary->>'citation_chunks')::integer <> 2 then
    raise exception 'Account A storage summary crossed its RLS boundary: %',
      v_summary;
  end if;
end;
$account_a_summary$;

select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-4000-8000-000000000002',
  true
);

do $account_b_summary$
declare
  v_summary jsonb := public.citation_tracker_storage_summary(
    '20000000-0000-4000-8000-000000000003'
  );
begin
  if (v_summary->>'retained_device_snapshots')::integer <> 1
    or (v_summary->>'active_device_snapshots')::integer <> 1
    or (v_summary->>'retired_device_snapshots')::integer <> 0
    or (v_summary->>'eligible_retired_snapshots')::integer <> 0
    or (v_summary->>'citation_chunks')::integer <> 1 then
    raise exception 'Account B storage summary crossed its RLS boundary: %',
      v_summary;
  end if;
end;
$account_b_summary$;

select set_config(
  'request.jwt.claim.sub',
  '10000000-0000-4000-8000-000000000001',
  true
);

do $maintenance$
declare
  v_result jsonb := public.citation_tracker_maintain_storage(
    '20000000-0000-4000-8000-000000000001'
  );
begin
  if (v_result->>'retired_snapshots_deleted')::integer <> 1
    or (v_result->>'retired_snapshots_retained')::integer <> 0
    or (v_result->>'citation_chunks_deleted')::integer <> 1 then
    raise exception 'Unexpected conservative maintenance result: %', v_result;
  end if;
end;
$maintenance$;

reset role;

do $postconditions$
begin
  if not exists (
    select 1
    from public.citation_tracker_citation_chunks
    where user_id = '10000000-0000-4000-8000-000000000001'
      and chunk_hash = repeat('a', 64)
  ) then
    raise exception 'A chunk referenced by a retained snapshot was deleted.';
  end if;

  if exists (
    select 1
    from public.citation_tracker_citation_chunks
    where user_id = '10000000-0000-4000-8000-000000000001'
      and chunk_hash = repeat('b', 64)
  ) then
    raise exception 'An unreferenced account-A chunk was retained.';
  end if;

  if not exists (
    select 1
    from public.citation_tracker_citation_chunks
    where user_id = '10000000-0000-4000-8000-000000000002'
      and chunk_hash = repeat('c', 64)
  ) then
    raise exception 'Account-A maintenance deleted account-B data.';
  end if;

  if (
    select count(*)
    from public.citation_tracker_snapshots
    where user_id = '10000000-0000-4000-8000-000000000001'
  ) <> 1 then
    raise exception 'The eligible retired snapshot was not deleted exactly.';
  end if;
end;
$postconditions$;

rollback;
