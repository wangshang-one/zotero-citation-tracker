-- Read-only readiness report for an existing Citation Tracker Supabase v2
-- project. This query never calls a mutating RPC and never changes hosted
-- data, privileges, functions, publications, or the PostgREST schema cache.
-- Run it in Supabase SQL Editor after applying numbered migrations through
-- 202608310007_serialize_storage_maintenance.sql.

with expected_tables(table_name) as (
  values
    ('citation_tracker_accounts'),
    ('citation_tracker_devices'),
    ('citation_tracker_citation_chunks'),
    ('citation_tracker_snapshots')
),
table_state as (
  select
    expected.table_name,
    class.oid as table_oid,
    coalesce(class.relrowsecurity, false) as rls_enabled
  from expected_tables as expected
  left join pg_catalog.pg_class as class
    on class.oid = to_regclass('public.' || expected.table_name)
   and class.relkind = 'r'
),
expected_functions(migration, signature) as (
  values
    ('baseline', 'public.citation_tracker_register_device(uuid,text,text,text)'),
    ('baseline', 'public.citation_tracker_put_citation_chunk(uuid,uuid,text,integer,text,text)'),
    ('baseline', 'public.citation_tracker_put_snapshot(uuid,bigint,uuid,bigint,text,timestamptz,text,text)'),
    ('baseline', 'public.citation_tracker_rename_device(uuid,text)'),
    ('baseline', 'public.citation_tracker_retire_device(uuid,uuid)'),
    ('001/007', 'public.citation_tracker_maintain_storage(uuid)'),
    ('002/006', 'public.citation_tracker_check_contract()'),
    ('003/005', 'public.citation_tracker_storage_summary(uuid)')
),
function_state as (
  select
    expected.migration,
    expected.signature,
    to_regprocedure(expected.signature) as function_oid
  from expected_functions as expected
),
function_security as (
  select
    state.*,
    proc.prosecdef as security_definer,
    proc.provolatile as volatility,
    proc.prosrc as source
  from function_state as state
  left join pg_catalog.pg_proc as proc
    on proc.oid = state.function_oid
),
checks(sort_order, check_name, status, details, remediation) as (
  select
    10,
    'canonical_tables',
    case
      when count(*) filter (where table_oid is not null) = 4 then 'PASS'
      else 'FAIL'
    end,
    format(
      '%s of 4 canonical v2 tables exist.',
      count(*) filter (where table_oid is not null)
    ),
    'For an empty project, apply supabase/baselines/citation_tracker_sync_v2.sql. Do not apply the baseline over an existing non-v2 schema.'
  from table_state

  union all

  select
    20,
    'schema_v2_constraint',
    case when exists (
      select 1
      from pg_catalog.pg_constraint
      where conrelid = to_regclass('public.citation_tracker_snapshots')
        and contype = 'c'
        and pg_get_constraintdef(oid) like '%schema_version = 2%'
    ) then 'PASS' else 'FAIL' end,
    'Snapshot rows must be constrained to schema version 2.',
    'Stop and compare the project with the current clean v2 baseline; do not install a v1 compatibility writer.'

  union all

  select
    30,
    'row_level_security',
    case
      when count(*) filter (where table_oid is not null and rls_enabled) = 4
        then 'PASS'
      else 'FAIL'
    end,
    format(
      '%s of 4 canonical tables exist with RLS enabled.',
      count(*) filter (where table_oid is not null and rls_enabled)
    ),
    'Restore the RLS declarations from the current clean v2 baseline before using hosted synchronization.'
  from table_state

  union all

  select
    40,
    'direct_write_isolation',
    case when bool_and(
      table_oid is not null
      and not coalesce(has_table_privilege(
        'authenticated',
        table_oid,
        'INSERT,UPDATE,DELETE'
      ), false)
    ) then 'PASS' else 'FAIL' end,
    'Authenticated clients must not INSERT, UPDATE, or DELETE canonical tables directly.',
    'Revoke direct authenticated writes and use only the guarded v2 RPCs from the current baseline.'
  from table_state

  union all

  select
    50,
    'anonymous_read_isolation',
    case when bool_and(
      table_oid is not null
      and not coalesce(has_table_privilege('anon', table_oid, 'SELECT'), false)
    ) then 'PASS' else 'FAIL' end,
    'Anonymous clients must not read canonical Citation Tracker tables.',
    'Revoke anonymous SELECT privileges before using the project.'
  from table_state

  union all

  select
    60,
    'latest_rpc_signatures',
    case when bool_and(function_oid is not null) then 'PASS' else 'FAIL' end,
    coalesce(
      string_agg(
        migration || ': ' || signature,
        E'\n' order by migration, signature
      ) filter (where function_oid is null),
      'Every required latest-v2 RPC signature exists.'
    ),
    'Apply the migration shown beside each missing signature, in numeric order through 007.'
  from function_state

  union all

  select
    70,
    'authenticated_rpc_execution',
    case when bool_and(
      function_oid is not null
      and coalesce(has_function_privilege(
        'authenticated',
        function_oid,
        'EXECUTE'
      ), false)
    ) then 'PASS' else 'FAIL' end,
    coalesce(
      string_agg(
        migration || ': ' || signature,
        E'\n' order by migration, signature
      ) filter (
        where function_oid is null
          or not coalesce(has_function_privilege(
            'authenticated',
            function_oid,
            'EXECUTE'
          ), false)
      ),
      'Authenticated has EXECUTE on every required latest-v2 RPC.'
    ),
    'Apply the indicated migration or restore its authenticated EXECUTE grant.'
  from function_state

  union all

  select
    80,
    'anonymous_rpc_isolation',
    case when bool_and(
      function_oid is not null
      and not coalesce(has_function_privilege('anon', function_oid, 'EXECUTE'), false)
    ) then 'PASS' else 'FAIL' end,
    coalesce(
      string_agg(
        migration || ': ' || signature,
        E'\n' order by migration, signature
      ) filter (
        where function_oid is null
          or coalesce(has_function_privilege('anon', function_oid, 'EXECUTE'), false)
      ),
      'Anonymous execution is denied for every required latest-v2 RPC.'
    ),
    'Apply the indicated migration or revoke EXECUTE from public and anon.'
  from function_state

  union all

  select
    90,
    '001_storage_maintenance_security',
    case when function_oid is not null
      and security_definer
      then 'PASS' else 'FAIL' end,
    'Storage maintenance must be a guarded SECURITY DEFINER function.',
    'Apply migrations 001 and 007 in numeric order.'
  from function_security
  where migration = '001/007'

  union all

  select
    95,
    '007_storage_maintenance_serialization',
    case when function_oid is not null
      and position('citation_tracker_accounts' in source) > 0
      and position('for update' in lower(source)) > 0
      and position('citation_tracker_accounts' in source)
        < position('for update' in lower(source))
      and position('for update' in lower(source))
        < position('delete from public.citation_tracker_citation_chunks' in source)
      then 'PASS' else 'FAIL' end,
    'Storage maintenance must lock the account row before inspecting snapshot-to-chunk references.',
    'Apply supabase/migrations/202608310007_serialize_storage_maintenance.sql.'
  from function_security
  where migration = '001/007'

  union all

  select
    100,
    '002_contract_check_security',
    case when function_oid is not null
      and security_definer
      and volatility = 's'
      then 'PASS' else 'FAIL' end,
    'Contract check must be a stable SECURITY DEFINER function.',
    'Apply migrations 002, 004, and 005 in numeric order.'
  from function_security
  where migration = '002/006'

  union all

  select
    110,
    '004_optional_capabilities',
    case when function_oid is not null
      and position(
        'v_storage_maintenance_ready'
        in split_part(source, '''ready''', 2)
      ) = 0
      and position(
        'v_storage_summary_ready'
        in split_part(source, '''ready''', 2)
      ) = 0
      then 'PASS' else 'FAIL' end,
    'Core ready must not depend on optional storage summary or maintenance capabilities.',
    'Apply migrations 004 and 005 in numeric order.'
  from function_security
  where migration = '002/006'

  union all

  select
    120,
    '005_actionable_summary_security',
    case when function_oid is not null
      and not security_definer
      and volatility = 's'
      and to_regprocedure('public.citation_tracker_storage_summary()') is null
      then 'PASS' else 'FAIL' end,
    'The current uuid summary must be stable SECURITY INVOKER and the obsolete no-argument summary must be absent.',
    'Apply supabase/migrations/202608310005_add_actionable_storage_summary.sql.'
  from function_security
  where migration = '003/005'

  union all

  select
    125,
    '006_contract_check_privileges',
    case when function_oid is not null
      and coalesce(has_function_privilege(
        'authenticated',
        function_oid,
        'EXECUTE'
      ), false)
      and not coalesce(has_function_privilege(
        'anon',
        function_oid,
        'EXECUTE'
      ), false)
      then 'PASS' else 'FAIL' end,
    'Contract check execution must be granted only to authenticated clients, not anon or PUBLIC.',
    'Apply supabase/migrations/202608310006_harden_contract_check_privileges.sql.'
  from function_security
  where migration = '002/006'

  union all

  select
    130,
    'realtime_publication',
    case when exists (
      select 1
      from pg_catalog.pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'citation_tracker_snapshots'
    ) then 'PASS' else 'FAIL' end,
    'citation_tracker_snapshots must be published through supabase_realtime.',
    'Restore the Realtime publication declaration from the current clean v2 baseline.'
),
report as (
  select * from checks

  union all

  select
    0,
    'overall_database_contract',
    case when bool_and(status = 'PASS') then 'PASS' else 'FAIL' end,
    case when bool_and(status = 'PASS')
      then 'All read-only PostgreSQL catalog checks passed.'
      else 'One or more database checks failed; use each failed row remediation.'
    end,
    'After every row passes, use Check Configuration in Zotero.'
  from checks

  union all

  select
    140,
    'postgrest_schema_cache',
    'MANUAL',
    'PostgreSQL cannot inspect whether the separate PostgREST process has refreshed its in-memory function signature cache.',
    'Only if all database checks pass but Zotero still reports a missing RPC, run: notify pgrst, ''reload schema'';'
)
select
  status,
  check_name,
  details,
  remediation
from report
order by sort_order;
