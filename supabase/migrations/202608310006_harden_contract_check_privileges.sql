-- Repair projects where a later create-or-replace contract check was applied
-- before migration 002 established its least-privilege grants. This migration
-- changes function privileges only; it does not call the RPC or mutate sync
-- data.

begin;

do $guard$
begin
  if to_regprocedure('public.citation_tracker_check_contract()') is null then
    raise exception using
      errcode = '55000',
      message = 'Apply Citation Tracker v2 migrations through 005 before 006.';
  end if;
end;
$guard$;

revoke all on function public.citation_tracker_check_contract()
  from public, anon;
grant execute on function public.citation_tracker_check_contract()
  to authenticated;

commit;
