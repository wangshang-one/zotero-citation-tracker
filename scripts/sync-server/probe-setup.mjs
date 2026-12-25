// The SQL that the user pastes into a scratch project before `npm run measure:hosted`:
// the product's file as it is, with what only the measurement needs around it. It is
// put together here, so that the repository has no second copy of the product's file.
// Each part has a transaction of its own: the SQL Editor sends the whole text as one
// query, where a `begin` would take in whatever stands before it.
import { readFileSync } from "node:fs";
import { fileURLToPath, URL } from "node:url";

const product = fileURLToPath(
  new URL("../../supabase/sync/citation_tracker_sync.sql", import.meta.url),
);

/** Before anything is made. The product's file cannot be run a second time, and a
 * project with v2 is one that somebody uses. */
const USER = `begin;
do $user$
begin
  if to_regclass('public.citation_tracker_accounts') is not null then
    raise exception 'Citation Tracker uses this project already, so nothing was changed. Run this text in a new, empty project.';
  end if;
  if not exists (select from auth.users) then
    raise exception 'This project has no user yet. Add one under Authentication > Users > Add user > Create new user, with "Auto Confirm User" on. Then run this text again.';
  end if;
end;
$user$;
commit;`;

/** Leaves nothing. Without an account of somebody else, "sees nothing" would say
 * nothing. */
const RIGHTS = `begin;
do $rights$
declare
  v_owner uuid;
  v_document uuid;
  v_rows integer;
  v_call text;
  v_state text;
begin
  select id into v_owner from auth.users order by created_at desc limit 1;
  insert into public.citation_tracker_sync_accounts (user_id) values (v_owner)
  returning document_id into v_document;

  perform set_config('request.jwt.claims', json_build_object(
    'sub', gen_random_uuid(), 'role', 'authenticated')::text, true);
  set local role authenticated;
  select count(*) into v_rows from public.citation_tracker_sync_accounts;
  if v_rows <> 0 then
    raise exception 'The rights are wrong: another user sees % account(s).', v_rows;
  end if;
  foreach v_call in array array['pull(%L, 0, 1)', 'summary(%L)',
    'push(gen_random_uuid(), %L, ''{}'')']
  loop
    v_state := 'no error';
    begin
      execute format('select public.citation_tracker_sync_' || v_call, v_document);
    exception when others then
      v_state := sqlstate;
    end;
    if v_state <> 'CT002' then
      raise exception 'The rights are wrong: another user gets "%" from %.',
        v_state, split_part(v_call, '(', 1);
    end if;
  end loop;

  perform set_config('request.jwt.claims', json_build_object(
    'sub', v_owner, 'role', 'authenticated')::text, true);
  select count(*) into v_rows from public.citation_tracker_sync_accounts;
  if v_rows <> 1 then
    raise exception 'The rights are wrong: the owner sees % account(s).', v_rows;
  end if;
end;
$rights$;
rollback;`;

/** Last, so that the measurement starts only where all before it went well. */
const PROBE = `begin;
create function public.citation_tracker_probe(p_sleep double precision default 0)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  perform pg_sleep(p_sleep);
  return jsonb_build_object(
    'version', current_setting('server_version_num')::integer,
    'limit', extract(epoch from current_setting('statement_timeout')::interval) * 1000,
    'size', pg_database_size(current_database()));
end;
$function$;
revoke all on function public.citation_tracker_probe from public, anon, authenticated;
grant execute on function public.citation_tracker_probe to authenticated;

-- The same with a limit of its own, as the product's comparison has it: it shows
-- whether the project applies that one in place of the role's.
create function public.citation_tracker_probe_long(p_sleep double precision)
returns jsonb
language sql
volatile
security definer
set search_path = ''
set statement_timeout = '60s'
as $function$
  select public.citation_tracker_probe(p_sleep);
$function$;
revoke all on function public.citation_tracker_probe_long from public, anon, authenticated;
grant execute on function public.citation_tracker_probe_long to authenticated;
commit;
select 'Everything is set up. Start the measurement now.' as result;`;

export const setupSql = () =>
  [USER, readFileSync(product, "utf8").trimEnd(), RIGHTS, PROBE, ""].join(
    "\n\n",
  );
