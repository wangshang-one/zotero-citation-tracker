-- The parts of a Supabase project that supabase/sync/citation_tracker_sync.sql
-- needs, for a throwaway local cluster. Not product code. Written on 2026-12-23
-- without a network, from Supabase's published initial schema and `auth` functions
-- as known and from supabase/baselines/citation_tracker_sync_v2.sql; the hosted
-- run repeats the product file on the real ones.
-- Run by `supabase_admin`, the superuser. `postgres`, which applies the file, is
-- none on Supabase.

-- Recreated: roles.
create role postgres login createdb createrole replication bypassrls;
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create role authenticator login noinherit;
grant anon, authenticated, service_role to authenticator;
grant anon, authenticated, service_role to postgres;

-- Recreated: rights in `public`. Whatever `postgres` creates there is open to
-- the API roles until the file revokes it.
grant all on schema public to postgres;
grant usage on schema public to anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on functions to anon, authenticated, service_role;
alter default privileges for role postgres in schema public
  grant all on sequences to anon, authenticated, service_role;

-- Recreated: extensions schema (the v2 baseline puts pgcrypto there).
create schema extensions;
grant all on schema extensions to postgres;
grant usage on schema extensions to anon, authenticated, service_role;
create extension pgcrypto with schema extensions;

-- Recreated: auth.users, the columns that anything here reads or writes.
create schema auth;
grant usage on schema auth to postgres, anon, authenticated, service_role;
create table auth.users (
  instance_id uuid,
  id uuid not null primary key,
  aud varchar(255),
  role varchar(255),
  email varchar(255),
  created_at timestamptz,
  updated_at timestamptz
);
grant all on auth.users to postgres;

-- Recreated: auth.uid().
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;

-- Recreated: the Realtime publication, empty, owned by `postgres`.
create publication supabase_realtime;
alter publication supabase_realtime owner to postgres;
