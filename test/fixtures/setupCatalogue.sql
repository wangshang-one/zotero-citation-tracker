--
-- PostgreSQL database dump
--



SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: auth; Type: SCHEMA; Schema: -; Owner: supabase_admin
--

CREATE SCHEMA auth;


ALTER SCHEMA auth OWNER TO supabase_admin;

--
-- Name: extensions; Type: SCHEMA; Schema: -; Owner: supabase_admin
--

CREATE SCHEMA extensions;


ALTER SCHEMA extensions OWNER TO supabase_admin;

--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;


--
-- Name: EXTENSION pgcrypto; Type: COMMENT; Schema: -; Owner: 
--

COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';


--
-- Name: uid(); Type: FUNCTION; Schema: auth; Owner: supabase_admin
--

CREATE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;


ALTER FUNCTION auth.uid() OWNER TO supabase_admin;

SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: zotero_craft_sync_accounts; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.zotero_craft_sync_accounts (
    user_id uuid NOT NULL,
    document_id uuid DEFAULT gen_random_uuid() NOT NULL,
    revision bigint DEFAULT 0 NOT NULL,
    id integer NOT NULL
);


ALTER TABLE public.zotero_craft_sync_accounts OWNER TO postgres;

--
-- Name: zotero_craft_sync_account(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_account(p_document uuid) RETURNS public.zotero_craft_sync_accounts
    LANGUAGE plpgsql STABLE
    AS $$
declare
  v_account public.zotero_craft_sync_accounts;
begin
  if auth.uid() is null then
    raise exception using errcode = '28000', message = 'Authentication required.';
  end if;
  if p_document is null then
    raise exception using errcode = '22023', message = 'The document is missing.';
  end if;
  select * into v_account
  from public.zotero_craft_sync_accounts
  where user_id = auth.uid() and document_id = p_document;
  if not found then
    raise exception using errcode = 'CT002',
      message = 'This is not the document of the account; join again.';
  end if;
  return v_account;
end;
$$;


ALTER FUNCTION public.zotero_craft_sync_account(p_document uuid) OWNER TO postgres;

--
-- Name: zotero_craft_sync_canonical(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_canonical(p_value jsonb) RETURNS text
    LANGUAGE sql STABLE
    AS $$
  select '{' || string_agg(
    to_json(key)::text || ':' || case jsonb_typeof(value)
      when 'array' then replace(value::text, ', ', ',')
      else value::text
    end, ',' order by key collate "C") || '}'
  from jsonb_each(p_value)
$$;


ALTER FUNCTION public.zotero_craft_sync_canonical(p_value jsonb) OWNER TO postgres;

--
-- Name: zotero_craft_sync_works; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.zotero_craft_sync_works (
    mark_writer uuid,
    facts_writer uuid,
    mark_sequence bigint,
    facts_sequence bigint,
    work bigint NOT NULL,
    revision bigint NOT NULL,
    account integer NOT NULL,
    mark boolean,
    title text,
    first_author text,
    publication_date text,
    source_id text,
    source_name text,
    doi text
);


ALTER TABLE public.zotero_craft_sync_works OWNER TO postgres;

--
-- Name: zotero_craft_sync_facts(public.zotero_craft_sync_works); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_facts(p_work public.zotero_craft_sync_works) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
  select jsonb_build_object(
    'title', p_work.title,
    'firstAuthor', p_work.first_author,
    'publicationDate', p_work.publication_date,
    'sourceId', p_work.source_id,
    'sourceName', p_work.source_name,
    'doi', p_work.doi)
$$;


ALTER FUNCTION public.zotero_craft_sync_facts(p_work public.zotero_craft_sync_works) OWNER TO postgres;

--
-- Name: zotero_craft_sync_has_keys(jsonb, text[], text[]); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_has_keys(p_value jsonb, p_required text[], p_optional text[] DEFAULT '{}'::text[]) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  select case when jsonb_typeof(p_value) = 'object' then
    p_value ?& p_required and p_value - p_required - p_optional = '{}'
  end
$$;


ALTER FUNCTION public.zotero_craft_sync_has_keys(p_value jsonb, p_required text[], p_optional text[]) OWNER TO postgres;

--
-- Name: zotero_craft_sync_is_check(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_is_check(p_value jsonb) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  select public.zotero_craft_sync_has_keys(p_value, '{at,totalCount,missing}')
    and public.zotero_craft_sync_is_time(p_value -> 'at')
    and public.zotero_craft_sync_is_integer(p_value -> 'totalCount')
    and case when jsonb_typeof(p_value -> 'missing') = 'array' then (
      select coalesce(bool_and(coalesce(
          public.zotero_craft_sync_is_work(to_jsonb(id)), false)), true)
        and p_value -> 'missing' = coalesce(
          jsonb_agg(distinct id collate "C" order by id collate "C"), '[]')
      from jsonb_array_elements_text(p_value -> 'missing') as id)
    end
$$;


ALTER FUNCTION public.zotero_craft_sync_is_check(p_value jsonb) OWNER TO postgres;

--
-- Name: zotero_craft_sync_is_coverage(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_is_coverage(p_value jsonb) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  select public.zotero_craft_sync_has_keys(p_value,
      '{source,identifier,status,assessedAt}',
      '{reason,nextRecheckAt,seedOpenAlexId}')
    and p_value -> 'source' = '"openalex"'
    and jsonb_typeof(p_value -> 'identifier') in ('string', 'null')
    and p_value -> 'status' in (
      '"supported"', '"temporarily-unavailable"', '"unsupported"')
    and public.zotero_craft_sync_is_time(p_value -> 'assessedAt')
    and (not p_value ? 'reason' or p_value -> 'reason' in (
      '"missing-doi"', '"invalid-doi"', '"openalex-not-found"',
      '"source-excludes-item-type"'))
    and (not p_value ? 'nextRecheckAt'
      or public.zotero_craft_sync_is_time(p_value -> 'nextRecheckAt'))
    and (not p_value ? 'seedOpenAlexId'
      or public.zotero_craft_sync_is_work(p_value -> 'seedOpenAlexId'))
$$;


ALTER FUNCTION public.zotero_craft_sync_is_coverage(p_value jsonb) OWNER TO postgres;

--
-- Name: zotero_craft_sync_is_facts(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_is_facts(p_value jsonb) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  select public.zotero_craft_sync_has_keys(p_value,
      '{title,firstAuthor,publicationDate,sourceId,sourceName,doi}')
    and case when jsonb_typeof(p_value) = 'object' then (
      select bool_and(jsonb_typeof(value) in ('string', 'null'))
      from jsonb_each(p_value))
    end
$$;


ALTER FUNCTION public.zotero_craft_sync_is_facts(p_value jsonb) OWNER TO postgres;

--
-- Name: zotero_craft_sync_is_flag(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_is_flag(p_value jsonb) RETURNS boolean
    LANGUAGE sql STABLE
    AS $$
  select public.zotero_craft_sync_is_stamped(p_value)
    and jsonb_typeof(p_value -> 'value') = 'boolean'
$$;


ALTER FUNCTION public.zotero_craft_sync_is_flag(p_value jsonb) OWNER TO postgres;

--
-- Name: zotero_craft_sync_is_integer(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_is_integer(p_value jsonb) RETURNS boolean
    LANGUAGE sql STABLE
    AS $_$
  select case when jsonb_typeof(p_value) = 'number'
      and p_value::text ~ '^[0-9]{1,16}$' then
    p_value::text::bigint <= 9007199254740991
  end
$_$;


ALTER FUNCTION public.zotero_craft_sync_is_integer(p_value jsonb) OWNER TO postgres;

--
-- Name: zotero_craft_sync_is_path(jsonb, text); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_is_path(p_value jsonb, p_kind text) RETURNS boolean
    LANGUAGE sql STABLE
    AS $_$
  select case when jsonb_typeof(p_value) = 'string' and p_value #>> '{}'
      ~ ('^(users|groups)/[1-9][0-9]{0,15}/' || p_kind || '/[A-Z0-9]{8}$') then
    split_part(p_value #>> '{}', '/', 2)::bigint <= 9007199254740991
  end
$_$;


ALTER FUNCTION public.zotero_craft_sync_is_path(p_value jsonb, p_kind text) OWNER TO postgres;

--
-- Name: zotero_craft_sync_is_stamped(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_is_stamped(p_value jsonb) RETURNS boolean
    LANGUAGE sql STABLE
    AS $_$
  select public.zotero_craft_sync_has_keys(p_value, '{value,stamp}')
    and public.zotero_craft_sync_has_keys(p_value -> 'stamp', '{sequence,writer}')
    and public.zotero_craft_sync_is_integer(p_value #> '{stamp,sequence}')
    and p_value #> '{stamp,sequence}' <> '0'
    and jsonb_typeof(p_value #> '{stamp,writer}') = 'string'
    and p_value #>> '{stamp,writer}'
      ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
$_$;


ALTER FUNCTION public.zotero_craft_sync_is_stamped(p_value jsonb) OWNER TO postgres;

--
-- Name: zotero_craft_sync_is_time(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_is_time(p_value jsonb) RETURNS boolean
    LANGUAGE sql STABLE
    AS $_$
  select case when jsonb_typeof(p_value) = 'string'
      and p_value #>> '{}' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]{12}Z$'
      and pg_input_is_valid(p_value #>> '{}', 'timestamptz') then
    public.zotero_craft_sync_time_text((p_value #>> '{}')::timestamptz)
      = p_value #>> '{}'
  end
$_$;


ALTER FUNCTION public.zotero_craft_sync_is_time(p_value jsonb) OWNER TO postgres;

--
-- Name: zotero_craft_sync_is_work(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_is_work(p_value jsonb) RETURNS boolean
    LANGUAGE sql STABLE
    AS $_$
  select jsonb_typeof(p_value) = 'string'
    and p_value #>> '{}' ~ '^W(0|[1-9][0-9]{0,17})$'
$_$;


ALTER FUNCTION public.zotero_craft_sync_is_work(p_value jsonb) OWNER TO postgres;

--
-- Name: zotero_craft_sync_join(); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_join() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if auth.uid() is null then
    raise exception using errcode = '28000', message = 'Authentication required.';
  end if;
  insert into public.zotero_craft_sync_accounts (user_id)
  values (auth.uid())
  on conflict (user_id) do nothing;
  return (
    select jsonb_build_object('document', document_id, 'revision', revision)
    from public.zotero_craft_sync_accounts
    where user_id = auth.uid());
end;
$$;


ALTER FUNCTION public.zotero_craft_sync_join() OWNER TO postgres;

--
-- Name: zotero_craft_sync_pull(uuid, bigint, integer); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_pull(p_document uuid, p_after bigint, p_limit integer) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_account public.zotero_craft_sync_accounts;
  v_next bigint;
begin
  select * into v_account
  from public.zotero_craft_sync_account(p_document);
  if p_after is null or p_after < 0
    or p_limit is null or p_limit not between 1 and 5000 then
    raise exception using errcode = '22023', message = 'Invalid cursor or limit.';
  end if;
  if p_after > v_account.revision then
    raise exception using errcode = 'CT002',
      message = 'The cursor is above the revision; join again.';
  end if;

  select max(revision) into v_next
  from (
    select revision from (
      (select revision from public.zotero_craft_sync_collections
        where account = v_account.id and revision > 0 and revision > p_after
        order by revision limit p_limit)
      union all
      (select revision from public.zotero_craft_sync_papers
        where account = v_account.id and revision > 0 and revision > p_after
        order by revision limit p_limit)
      union all
      (select revision from public.zotero_craft_sync_relationships
        where account = v_account.id and revision > p_after
        order by revision limit p_limit)
      union all
      (select revision from public.zotero_craft_sync_works
        where account = v_account.id and revision > 0 and revision > p_after
        order by revision limit p_limit)
    ) following
    order by revision limit p_limit
  ) page;
  v_next := coalesce(v_next, v_account.revision);

  return jsonb_build_object(
    'revision', v_account.revision,
    'next', v_next,
    'batch', jsonb_build_object(
      'collections', (
        select coalesce(jsonb_agg(
          jsonb_build_object('path', path)
          || public.zotero_craft_sync_stamped('monitored',
            to_jsonb(monitored), monitored_sequence, monitored_writer)
          order by revision), '[]')
        from public.zotero_craft_sync_collections
        where account = v_account.id and revision > 0
          and revision > p_after and revision <= v_next),
      'papers', (
        select coalesce(jsonb_agg(
          jsonb_strip_nulls(jsonb_build_object(
            'path', path,
            'seed', 'W' || seed,
            'startedAt', public.zotero_craft_sync_time_text(started_at)))
          || public.zotero_craft_sync_stamped('monitored',
            to_jsonb(monitored), monitored_sequence, monitored_writer)
          || public.zotero_craft_sync_stamped('lastCheck',
            last_check, last_check_sequence, last_check_writer)
          || public.zotero_craft_sync_stamped('coverage',
            coverage, coverage_sequence, coverage_writer)
          order by revision), '[]')
        from public.zotero_craft_sync_papers
        where id in (
          select id from public.zotero_craft_sync_papers
          where account = v_account.id and revision > 0
            and revision > p_after and revision <= v_next
          union
          select paper from public.zotero_craft_sync_relationships
          where account = v_account.id
            and revision > p_after and revision <= v_next)),
      'relationships', (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'paper', p.path,
            'work', 'W' || r.work,
            'firstSeen', public.zotero_craft_sync_time_text(r.first_seen),
            'alert', r.alert)
          order by r.revision), '[]')
        from public.zotero_craft_sync_relationships r
        join public.zotero_craft_sync_papers p on p.id = r.paper
        where r.account = v_account.id
          and r.revision > p_after and r.revision <= v_next),
      'works', (
        select coalesce(jsonb_agg(
          jsonb_build_object('id', 'W' || w.work)
          || public.zotero_craft_sync_stamped('mark',
            to_jsonb(w.mark), w.mark_sequence, w.mark_writer)
          || public.zotero_craft_sync_stamped('facts',
            public.zotero_craft_sync_facts(w), w.facts_sequence, w.facts_writer)
          order by w.revision), '[]')
        from public.zotero_craft_sync_works w
        where w.account = v_account.id and w.revision > 0
          and w.revision > p_after and w.revision <= v_next)));
end;
$$;


ALTER FUNCTION public.zotero_craft_sync_pull(p_document uuid, p_after bigint, p_limit integer) OWNER TO postgres;

--
-- Name: zotero_craft_sync_push(uuid, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_push(p_device uuid, p_document uuid, p_batch jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    SET plan_cache_mode TO 'force_custom_plan'
    AS $$
declare
  v_account public.zotero_craft_sync_accounts;
  v_revision bigint;
  v_batch integer;
  v_written bigint;
  v_conflict text;
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise exception using errcode = '40001', message = 'A push needs READ COMMITTED.';
  end if;

  -- The lock comes before every reading. Under READ COMMITTED each statement sees
  -- what was committed before it began, so from here on nothing that another push
  -- wrote can be missed, and the lock holds until this one is committed.
  perform from public.zotero_craft_sync_accounts
  where user_id = auth.uid()
  for update;
  select * into v_account
  from public.zotero_craft_sync_account(p_document);

  if p_device is null or p_batch is null then
    raise exception using errcode = '22023', message = 'An argument is missing.';
  end if;
  perform public.zotero_craft_sync_validate(p_batch);

  v_revision := v_account.revision;
  v_batch := nextval('public.zotero_craft_sync_batches_id_seq');

  -- One statement for each kind. A pushed value wins when its stamp is larger;
  -- the last members of a comparison decide between equal stamps, and PostgreSQL
  -- computes them only then. The stored rows are looked up one by one: `limit 1`
  -- keeps the planner from a join that reads all rows of the account.

  with pushed as (
    select path,
      (monitored ->> 'value')::boolean as monitored,
      (monitored #>> '{stamp,sequence}')::bigint as monitored_sequence,
      (monitored #>> '{stamp,writer}')::uuid as monitored_writer
    from jsonb_to_recordset(p_batch -> 'collections')
      as r(path text, monitored jsonb)
  ), changed as (
    select n.*, o.monitored as old_monitored,
      v_revision + row_number() over () as revision
    from pushed n
    left join lateral (
      select * from public.zotero_craft_sync_collections s
      where s.account = v_account.id and s.path = n.path
      limit 1) o on true
    where o.path is null
      or (n.monitored_sequence, n.monitored_writer, n.monitored)
        > (o.monitored_sequence, o.monitored_writer, o.monitored)
  ), written as (
    insert into public.zotero_craft_sync_collections
      (account, path, revision, monitored, monitored_sequence, monitored_writer)
    select v_account.id, path, revision,
      monitored, monitored_sequence, monitored_writer
    from changed
    on conflict (account, path) do update set
      revision = excluded.revision,
      monitored = excluded.monitored,
      monitored_sequence = excluded.monitored_sequence,
      monitored_writer = excluded.monitored_writer
    returning 1
  ), kept as (
    insert into public.zotero_craft_sync_history (account, batch, kind, path, old)
    select v_account.id, v_batch, 'collection_monitored', path, to_jsonb(old_monitored)
    from changed
    where monitored is distinct from old_monitored
  )
  select count(*) into v_written from written;
  v_revision := v_revision + v_written;

  select o.path into v_conflict
  from jsonb_to_recordset(p_batch -> 'papers') as n(path text, seed text)
  cross join lateral (
    select * from public.zotero_craft_sync_papers s
    where s.account = v_account.id and s.path = n.path
    limit 1) o
  where 'W' || o.seed <> n.seed
  order by o.path
  limit 1;
  if found then
    raise exception using errcode = 'CT003',
      message = 'The paper has another OpenAlex work.', detail = v_conflict;
  end if;

  with pushed as (
    select path,
      substr(seed, 2)::bigint as seed,
      "startedAt" as started_at,
      (monitored ->> 'value')::boolean as monitored,
      (monitored #>> '{stamp,sequence}')::bigint as monitored_sequence,
      (monitored #>> '{stamp,writer}')::uuid as monitored_writer,
      "lastCheck" -> 'value' as last_check,
      ("lastCheck" #>> '{stamp,sequence}')::bigint as last_check_sequence,
      ("lastCheck" #>> '{stamp,writer}')::uuid as last_check_writer,
      coverage -> 'value' as coverage,
      (coverage #>> '{stamp,sequence}')::bigint as coverage_sequence,
      (coverage #>> '{stamp,writer}')::uuid as coverage_writer
    from jsonb_to_recordset(p_batch -> 'papers') as r(path text, seed text,
      "startedAt" timestamptz, monitored jsonb, "lastCheck" jsonb, coverage jsonb)
  ), compared as (
    select n as new, o as old,
      n.monitored_sequence is not null and (o.monitored_sequence is null
        or (n.monitored_sequence, n.monitored_writer, n.monitored)
          > (o.monitored_sequence, o.monitored_writer, o.monitored))
        as takes_monitored,
      n.last_check_sequence is not null and (o.last_check_sequence is null
        or (n.last_check_sequence, n.last_check_writer,
            -jsonb_array_length(n.last_check -> 'missing'),
            public.zotero_craft_sync_canonical(n.last_check) collate "C")
          > (o.last_check_sequence, o.last_check_writer,
            -jsonb_array_length(o.last_check -> 'missing'),
            public.zotero_craft_sync_canonical(o.last_check) collate "C"))
        as takes_last_check,
      n.coverage_sequence is not null and (o.coverage_sequence is null
        or (n.coverage_sequence, n.coverage_writer,
            public.zotero_craft_sync_canonical(n.coverage) collate "C")
          > (o.coverage_sequence, o.coverage_writer,
            public.zotero_craft_sync_canonical(o.coverage) collate "C"))
        as takes_coverage,
      n.seed is not null and o.seed is null as takes_seed,
      n.started_at is not null
        and (o.started_at is null or n.started_at < o.started_at) as takes_start
    from pushed n
    left join lateral (
      select * from public.zotero_craft_sync_papers s
      where s.account = v_account.id and s.path = n.path
      limit 1) o on true
  ), changed as (
    select *, v_revision + row_number() over () as revision
    from compared
    where takes_monitored or takes_last_check or takes_coverage
      or takes_seed or takes_start
  ), written as (
    insert into public.zotero_craft_sync_papers as t
      (account, path, revision, seed, started_at,
       monitored, monitored_sequence, monitored_writer,
       last_check, last_check_sequence, last_check_writer,
       coverage, coverage_sequence, coverage_writer)
    select v_account.id, (new).path, revision,
      case when takes_seed then (new).seed else (old).seed end,
      case when takes_start then (new).started_at else (old).started_at end,
      case when takes_monitored then (new).monitored else (old).monitored end,
      case when takes_monitored
        then (new).monitored_sequence else (old).monitored_sequence end,
      case when takes_monitored
        then (new).monitored_writer else (old).monitored_writer end,
      case when takes_last_check then (new).last_check else (old).last_check end,
      case when takes_last_check
        then (new).last_check_sequence else (old).last_check_sequence end,
      case when takes_last_check
        then (new).last_check_writer else (old).last_check_writer end,
      case when takes_coverage then (new).coverage else (old).coverage end,
      case when takes_coverage
        then (new).coverage_sequence else (old).coverage_sequence end,
      case when takes_coverage
        then (new).coverage_writer else (old).coverage_writer end
    from changed
    on conflict (account, path) do update set
      revision = excluded.revision,
      seed = excluded.seed,
      started_at = excluded.started_at,
      monitored = excluded.monitored,
      monitored_sequence = excluded.monitored_sequence,
      monitored_writer = excluded.monitored_writer,
      last_check = excluded.last_check,
      last_check_sequence = excluded.last_check_sequence,
      last_check_writer = excluded.last_check_writer,
      coverage = excluded.coverage,
      coverage_sequence = excluded.coverage_sequence,
      coverage_writer = excluded.coverage_writer
    returning t.id, t.path
  ), kept as (
    insert into public.zotero_craft_sync_history (account, batch, kind, paper, old)
    select v_account.id, v_batch, h.kind, w.id, h.old
    from changed c
    join written w on w.path = (c.new).path
    cross join lateral (values
      ('paper_monitored', to_jsonb((c.old).monitored),
        c.takes_monitored and (c.new).monitored is distinct from (c.old).monitored),
      ('started_at',
        to_jsonb(public.zotero_craft_sync_time_text((c.old).started_at)),
        c.takes_start and (c.old).id is not null),
      ('missing', (c.old).last_check -> 'missing',
        c.takes_last_check
        and (c.new).last_check -> 'missing' <> (c.old).last_check -> 'missing')
    ) as h(kind, old, is_kept)
    where h.is_kept
  )
  select count(*) into v_written from written;
  v_revision := v_revision + v_written;

  -- Without the seed nobody could say for which work the citation was found.
  if exists (
    select from (
      select distinct paper
      from jsonb_to_recordset(p_batch -> 'relationships') as r(paper text)) n
    left join lateral (
      select * from public.zotero_craft_sync_papers s
      where s.account = v_account.id and s.path = n.paper
      limit 1) p on true
    where p.seed is null
  ) then
    raise exception using errcode = '22023',
      message = 'A relationship of a paper without an OpenAlex work.';
  end if;

  with changed as (
    select p.id as paper, substr(n.work, 2)::bigint as work,
      least(n."firstSeen", o.first_seen) as first_seen,
      n.alert or coalesce(o.alert, false) as alert,
      o.first_seen as old_first_seen, o.alert as old_alert,
      v_revision + row_number() over () as revision
    from jsonb_to_recordset(p_batch -> 'relationships')
      as n(paper text, work text, "firstSeen" timestamptz, alert boolean)
    cross join lateral (
      select * from public.zotero_craft_sync_papers s
      where s.account = v_account.id and s.path = n.paper
      limit 1) p
    left join lateral (
      select * from public.zotero_craft_sync_relationships s
      where s.paper = p.id and s.work = substr(n.work, 2)::bigint
      limit 1) o on true
    where o.paper is null or n."firstSeen" < o.first_seen or n.alert > o.alert
  ), written as (
    insert into public.zotero_craft_sync_relationships
      (account, paper, work, revision, first_seen, alert, batch)
    select v_account.id, paper, work, revision, first_seen, alert, v_batch
    from changed
    -- `batch` stays the one that brought the relationship.
    on conflict (paper, work) do update set
      revision = excluded.revision,
      first_seen = excluded.first_seen,
      alert = excluded.alert
    returning 1
  ), kept as (
    insert into public.zotero_craft_sync_history
      (account, batch, kind, paper, work, old)
    select v_account.id, v_batch, h.kind, c.paper, c.work, h.old
    from changed c
    cross join lateral (values
      ('first_seen',
        to_jsonb(public.zotero_craft_sync_time_text(c.old_first_seen)),
        c.first_seen < c.old_first_seen),
      ('alert', to_jsonb(c.old_alert), c.alert > c.old_alert)
    ) as h(kind, old, is_kept)
    where h.is_kept
  )
  select count(*) into v_written from written;
  v_revision := v_revision + v_written;

  with pushed as (
    select substr(id, 2)::bigint as work,
      (mark ->> 'value')::boolean as mark,
      (mark #>> '{stamp,sequence}')::bigint as mark_sequence,
      (mark #>> '{stamp,writer}')::uuid as mark_writer,
      facts -> 'value' as facts,
      (facts #>> '{stamp,sequence}')::bigint as facts_sequence,
      (facts #>> '{stamp,writer}')::uuid as facts_writer
    from jsonb_to_recordset(p_batch -> 'works')
      as r(id text, mark jsonb, facts jsonb)
  ), compared as (
    select n as new, o::public.zotero_craft_sync_works as old,
      n.mark_sequence is not null and (o.mark_sequence is null
        or (n.mark_sequence, n.mark_writer, not n.mark)
          > (o.mark_sequence, o.mark_writer, not o.mark))
        as takes_mark,
      n.facts_sequence is not null and (o.facts_sequence is null
        or (n.facts_sequence, n.facts_writer,
            public.zotero_craft_sync_canonical(n.facts) collate "C")
          > (o.facts_sequence, o.facts_writer,
            public.zotero_craft_sync_canonical(
              public.zotero_craft_sync_facts(
                o::public.zotero_craft_sync_works)) collate "C"))
        as takes_facts
    from pushed n
    left join lateral (
      select * from public.zotero_craft_sync_works s
      where s.account = v_account.id and s.work = n.work
      limit 1) o on true
  ), changed as (
    select *, v_revision + row_number() over () as revision
    from compared
    where takes_mark or takes_facts
  ), written as (
    insert into public.zotero_craft_sync_works
      (account, work, revision, mark, mark_sequence, mark_writer,
       title, first_author, publication_date, source_id, source_name, doi,
       facts_sequence, facts_writer)
    select v_account.id, (new).work, revision,
      case when takes_mark then (new).mark else (old).mark end,
      case when takes_mark then (new).mark_sequence else (old).mark_sequence end,
      case when takes_mark then (new).mark_writer else (old).mark_writer end,
      f.title, f."firstAuthor", f."publicationDate", f."sourceId", f."sourceName",
      f.doi,
      case when takes_facts then (new).facts_sequence else (old).facts_sequence end,
      case when takes_facts then (new).facts_writer else (old).facts_writer end
    from changed
    cross join lateral jsonb_to_record(case when takes_facts then (new).facts
        else public.zotero_craft_sync_facts(old) end)
      as f(title text, "firstAuthor" text, "publicationDate" text,
        "sourceId" text, "sourceName" text, doi text)
    on conflict (account, work) do update set
      revision = excluded.revision,
      mark = excluded.mark,
      mark_sequence = excluded.mark_sequence,
      mark_writer = excluded.mark_writer,
      title = excluded.title,
      first_author = excluded.first_author,
      publication_date = excluded.publication_date,
      source_id = excluded.source_id,
      source_name = excluded.source_name,
      doi = excluded.doi,
      facts_sequence = excluded.facts_sequence,
      facts_writer = excluded.facts_writer
    returning 1
  ), kept as (
    insert into public.zotero_craft_sync_history (account, batch, kind, work, old)
    select v_account.id, v_batch, 'mark', (new).work, to_jsonb((old).mark)
    from changed
    where takes_mark and (new).mark is distinct from (old).mark
  )
  select count(*) into v_written from written;
  v_revision := v_revision + v_written;

  if v_revision > v_account.revision then
    insert into public.zotero_craft_sync_batches (id, account, device)
    values (v_batch, v_account.id, p_device);
    update public.zotero_craft_sync_accounts
    set revision = v_revision
    where id = v_account.id;
  end if;
  -- Under the lock, `previous` tells a client whether other rows came before its own.
  return jsonb_build_object('previous', v_account.revision, 'revision', v_revision);
end;
$$;


ALTER FUNCTION public.zotero_craft_sync_push(p_device uuid, p_document uuid, p_batch jsonb) OWNER TO postgres;

--
-- Name: zotero_craft_sync_stamped(text, jsonb, bigint, uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_stamped(p_name text, p_value jsonb, p_sequence bigint, p_writer uuid) RETURNS jsonb
    LANGUAGE sql STABLE
    AS $$
  select case when p_sequence is null then '{}' else jsonb_build_object(
    p_name, jsonb_build_object(
      'value', p_value,
      'stamp', jsonb_build_object('sequence', p_sequence, 'writer', p_writer)))
  end
$$;


ALTER FUNCTION public.zotero_craft_sync_stamped(p_name text, p_value jsonb, p_sequence bigint, p_writer uuid) OWNER TO postgres;

--
-- Name: zotero_craft_sync_summary(uuid); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_summary(p_document uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    SET plan_cache_mode TO 'force_custom_plan'
    SET statement_timeout TO '60s'
    AS $$
declare
  v_account public.zotero_craft_sync_accounts;
begin
  select * into v_account
  from public.zotero_craft_sync_account(p_document);
  return jsonb_build_object(
    'revision', v_account.revision,
    'collections', (
      select jsonb_build_object(
        'rows', count(*),
        'monitored', count(*) filter (where monitored),
        'monitoredSequence', coalesce(sum(monitored_sequence % 2147483647), 0))
      from public.zotero_craft_sync_collections
      where account = v_account.id),
    'papers', (
      select jsonb_build_object(
        'rows', count(*),
        'monitored', count(*) filter (where monitored),
        'monitoredSequence', coalesce(sum(monitored_sequence % 2147483647), 0),
        'lastCheckSequence', coalesce(sum(last_check_sequence % 2147483647), 0),
        'coverageSequence', coalesce(sum(coverage_sequence % 2147483647), 0),
        'seed', coalesce(sum(seed % 2147483647), 0),
        'startedAt', coalesce(sum(
          (extract(epoch from started_at) * 1000)::bigint % 2147483647), 0))
      from public.zotero_craft_sync_papers
      where account = v_account.id),
    'relationships', (
      select jsonb_build_object(
        'rows', count(*),
        'alerts', count(*) filter (where alert),
        'firstSeen', coalesce(sum(
          (extract(epoch from first_seen) * 1000)::bigint % 2147483647), 0),
        'work', coalesce(sum(work % 2147483647), 0))
      from public.zotero_craft_sync_relationships
      where account = v_account.id),
    'works', (
      select jsonb_build_object(
        'rows', count(*),
        'read', count(*) filter (where mark),
        'markSequence', coalesce(sum(mark_sequence % 2147483647), 0),
        'factsSequence', coalesce(sum(facts_sequence % 2147483647), 0),
        'work', coalesce(sum(work % 2147483647), 0))
      from public.zotero_craft_sync_works
      where account = v_account.id));
end;
$$;


ALTER FUNCTION public.zotero_craft_sync_summary(p_document uuid) OWNER TO postgres;

--
-- Name: zotero_craft_sync_time_text(timestamp with time zone); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_time_text(p_time timestamp with time zone) RETURNS text
    LANGUAGE sql STABLE
    AS $$
  select to_char(p_time at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$$;


ALTER FUNCTION public.zotero_craft_sync_time_text(p_time timestamp with time zone) OWNER TO postgres;

--
-- Name: zotero_craft_sync_validate(jsonb); Type: FUNCTION; Schema: public; Owner: postgres
--

CREATE FUNCTION public.zotero_craft_sync_validate(p_batch jsonb) RETURNS void
    LANGUAGE plpgsql STABLE
    AS $$
declare
  v_wrong text;
begin
  if public.zotero_craft_sync_has_keys(
      p_batch, '{}', '{collections,papers,relationships,works}') is not true then
    raise exception using errcode = '22023', message = 'Invalid batch.';
  end if;
  if exists (select from jsonb_each(p_batch) where jsonb_typeof(value) <> 'array') then
    raise exception using errcode = '22023', message = 'A kind of a batch is no list.';
  end if;
  if (select sum(jsonb_array_length(value)) from jsonb_each(p_batch)) > 5000
    or octet_length(p_batch::text) > 4194304 then
    raise exception using errcode = '22023', message = 'The batch is too large.';
  end if;

  select format('%s row: %s/%s',
      case when valid then 'Repeated' else 'Invalid' end, kind, n - 1)
  into v_wrong
  from (
    select kind, n, valid, count(*) over (partition by kind, key) as copies
    from (
      select 'collections' as kind, n, row ->> 'path' as key,
        public.zotero_craft_sync_has_keys(row, '{path,monitored}')
        and public.zotero_craft_sync_is_path(row -> 'path', 'collections')
        and public.zotero_craft_sync_is_flag(row -> 'monitored') as valid
      from jsonb_array_elements(p_batch -> 'collections')
        with ordinality as r(row, n)
      union all
      select 'papers', n, row ->> 'path',
        public.zotero_craft_sync_has_keys(row, '{path}',
          '{monitored,seed,startedAt,lastCheck,coverage}')
        and public.zotero_craft_sync_is_path(row -> 'path', 'items')
        and (not row ? 'monitored'
          or public.zotero_craft_sync_is_flag(row -> 'monitored'))
        and (not row ? 'seed'
          or public.zotero_craft_sync_is_work(row -> 'seed'))
        and (not row ? 'startedAt'
          or public.zotero_craft_sync_is_time(row -> 'startedAt'))
        and (not row ? 'lastCheck'
          or public.zotero_craft_sync_is_stamped(row -> 'lastCheck')
          and public.zotero_craft_sync_is_check(row #> '{lastCheck,value}'))
        and (not row ? 'coverage'
          or public.zotero_craft_sync_is_stamped(row -> 'coverage')
          and public.zotero_craft_sync_is_coverage(row #> '{coverage,value}'))
      from jsonb_array_elements(p_batch -> 'papers')
        with ordinality as r(row, n)
      union all
      select 'relationships', n, (row ->> 'paper') || ' ' || (row ->> 'work'),
        public.zotero_craft_sync_has_keys(row, '{paper,work,firstSeen,alert}')
        and public.zotero_craft_sync_is_path(row -> 'paper', 'items')
        and public.zotero_craft_sync_is_work(row -> 'work')
        and public.zotero_craft_sync_is_time(row -> 'firstSeen')
        and jsonb_typeof(row -> 'alert') = 'boolean'
      from jsonb_array_elements(p_batch -> 'relationships')
        with ordinality as r(row, n)
      union all
      select 'works', n, row ->> 'id',
        public.zotero_craft_sync_has_keys(row, '{id}', '{mark,facts}')
        and public.zotero_craft_sync_is_work(row -> 'id')
        and (not row ? 'mark'
          or public.zotero_craft_sync_is_flag(row -> 'mark'))
        and (not row ? 'facts'
          or public.zotero_craft_sync_is_stamped(row -> 'facts')
          and public.zotero_craft_sync_is_facts(row #> '{facts,value}'))
      from jsonb_array_elements(p_batch -> 'works')
        with ordinality as r(row, n)
    ) every_row
  ) counted
  where valid is not true or copies > 1
  limit 1;
  if v_wrong is not null then
    raise exception using errcode = '22023', message = v_wrong;
  end if;
end;
$$;


ALTER FUNCTION public.zotero_craft_sync_validate(p_batch jsonb) OWNER TO postgres;

--
-- Name: users; Type: TABLE; Schema: auth; Owner: supabase_admin
--

CREATE TABLE auth.users (
    instance_id uuid,
    id uuid NOT NULL,
    aud character varying(255),
    role character varying(255),
    email character varying(255),
    created_at timestamp with time zone,
    updated_at timestamp with time zone
);


ALTER TABLE auth.users OWNER TO supabase_admin;

--
-- Name: zotero_craft_sync_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.zotero_craft_sync_accounts ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.zotero_craft_sync_accounts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: zotero_craft_sync_batches; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.zotero_craft_sync_batches (
    device uuid NOT NULL,
    pushed_at timestamp with time zone DEFAULT now() NOT NULL,
    id integer NOT NULL,
    account integer NOT NULL
);


ALTER TABLE public.zotero_craft_sync_batches OWNER TO postgres;

--
-- Name: zotero_craft_sync_batches_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.zotero_craft_sync_batches ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.zotero_craft_sync_batches_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: zotero_craft_sync_collections; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.zotero_craft_sync_collections (
    monitored_writer uuid NOT NULL,
    monitored_sequence bigint NOT NULL,
    revision bigint NOT NULL,
    account integer NOT NULL,
    monitored boolean NOT NULL,
    path text NOT NULL COLLATE pg_catalog."C"
);


ALTER TABLE public.zotero_craft_sync_collections OWNER TO postgres;

--
-- Name: zotero_craft_sync_history; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.zotero_craft_sync_history (
    work bigint,
    account integer NOT NULL,
    batch integer NOT NULL,
    paper integer,
    kind text NOT NULL,
    path text COLLATE pg_catalog."C",
    old jsonb
);


ALTER TABLE public.zotero_craft_sync_history OWNER TO postgres;

--
-- Name: zotero_craft_sync_papers; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.zotero_craft_sync_papers (
    monitored_writer uuid,
    last_check_writer uuid,
    coverage_writer uuid,
    monitored_sequence bigint,
    last_check_sequence bigint,
    coverage_sequence bigint,
    revision bigint NOT NULL,
    seed bigint,
    started_at timestamp with time zone,
    id integer NOT NULL,
    account integer NOT NULL,
    monitored boolean,
    path text NOT NULL COLLATE pg_catalog."C",
    last_check jsonb,
    coverage jsonb
);


ALTER TABLE public.zotero_craft_sync_papers OWNER TO postgres;

--
-- Name: zotero_craft_sync_papers_id_seq; Type: SEQUENCE; Schema: public; Owner: postgres
--

ALTER TABLE public.zotero_craft_sync_papers ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.zotero_craft_sync_papers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: zotero_craft_sync_relationships; Type: TABLE; Schema: public; Owner: postgres
--

CREATE TABLE public.zotero_craft_sync_relationships (
    work bigint NOT NULL,
    revision bigint NOT NULL,
    first_seen timestamp with time zone NOT NULL,
    paper integer NOT NULL,
    account integer NOT NULL,
    batch integer NOT NULL,
    alert boolean NOT NULL
);


ALTER TABLE public.zotero_craft_sync_relationships OWNER TO postgres;

--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: auth; Owner: supabase_admin
--

ALTER TABLE ONLY auth.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: zotero_craft_sync_accounts zotero_craft_sync_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_accounts
    ADD CONSTRAINT zotero_craft_sync_accounts_pkey PRIMARY KEY (id);


--
-- Name: zotero_craft_sync_accounts zotero_craft_sync_accounts_user_id_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_accounts
    ADD CONSTRAINT zotero_craft_sync_accounts_user_id_key UNIQUE (user_id);


--
-- Name: zotero_craft_sync_batches zotero_craft_sync_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_batches
    ADD CONSTRAINT zotero_craft_sync_batches_pkey PRIMARY KEY (id);


--
-- Name: zotero_craft_sync_collections zotero_craft_sync_collections_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_collections
    ADD CONSTRAINT zotero_craft_sync_collections_pkey PRIMARY KEY (account, path);


--
-- Name: zotero_craft_sync_papers zotero_craft_sync_papers_account_path_key; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_papers
    ADD CONSTRAINT zotero_craft_sync_papers_account_path_key UNIQUE (account, path);


--
-- Name: zotero_craft_sync_papers zotero_craft_sync_papers_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_papers
    ADD CONSTRAINT zotero_craft_sync_papers_pkey PRIMARY KEY (id);


--
-- Name: zotero_craft_sync_relationships zotero_craft_sync_relationships_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_relationships
    ADD CONSTRAINT zotero_craft_sync_relationships_pkey PRIMARY KEY (paper, work);


--
-- Name: zotero_craft_sync_works zotero_craft_sync_works_pkey; Type: CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_works
    ADD CONSTRAINT zotero_craft_sync_works_pkey PRIMARY KEY (account, work);


--
-- Name: zotero_craft_sync_collections_revision; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX zotero_craft_sync_collections_revision ON public.zotero_craft_sync_collections USING btree (account, revision) WHERE (revision > 0);


--
-- Name: zotero_craft_sync_papers_revision; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX zotero_craft_sync_papers_revision ON public.zotero_craft_sync_papers USING btree (account, revision) WHERE (revision > 0);


--
-- Name: zotero_craft_sync_relationships_revision; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX zotero_craft_sync_relationships_revision ON public.zotero_craft_sync_relationships USING btree (account, revision);


--
-- Name: zotero_craft_sync_works_revision; Type: INDEX; Schema: public; Owner: postgres
--

CREATE INDEX zotero_craft_sync_works_revision ON public.zotero_craft_sync_works USING btree (account, revision) WHERE (revision > 0);


--
-- Name: zotero_craft_sync_accounts zotero_craft_sync_accounts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_accounts
    ADD CONSTRAINT zotero_craft_sync_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: zotero_craft_sync_batches zotero_craft_sync_batches_account_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_batches
    ADD CONSTRAINT zotero_craft_sync_batches_account_fkey FOREIGN KEY (account) REFERENCES public.zotero_craft_sync_accounts(id) ON DELETE CASCADE;


--
-- Name: zotero_craft_sync_collections zotero_craft_sync_collections_account_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_collections
    ADD CONSTRAINT zotero_craft_sync_collections_account_fkey FOREIGN KEY (account) REFERENCES public.zotero_craft_sync_accounts(id) ON DELETE CASCADE;


--
-- Name: zotero_craft_sync_history zotero_craft_sync_history_account_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_history
    ADD CONSTRAINT zotero_craft_sync_history_account_fkey FOREIGN KEY (account) REFERENCES public.zotero_craft_sync_accounts(id) ON DELETE CASCADE;


--
-- Name: zotero_craft_sync_papers zotero_craft_sync_papers_account_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_papers
    ADD CONSTRAINT zotero_craft_sync_papers_account_fkey FOREIGN KEY (account) REFERENCES public.zotero_craft_sync_accounts(id) ON DELETE CASCADE;


--
-- Name: zotero_craft_sync_relationships zotero_craft_sync_relationships_account_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_relationships
    ADD CONSTRAINT zotero_craft_sync_relationships_account_fkey FOREIGN KEY (account) REFERENCES public.zotero_craft_sync_accounts(id) ON DELETE CASCADE;


--
-- Name: zotero_craft_sync_works zotero_craft_sync_works_account_fkey; Type: FK CONSTRAINT; Schema: public; Owner: postgres
--

ALTER TABLE ONLY public.zotero_craft_sync_works
    ADD CONSTRAINT zotero_craft_sync_works_account_fkey FOREIGN KEY (account) REFERENCES public.zotero_craft_sync_accounts(id) ON DELETE CASCADE;


--
-- Name: zotero_craft_sync_accounts; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.zotero_craft_sync_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: zotero_craft_sync_accounts zotero_craft_sync_accounts_select_own; Type: POLICY; Schema: public; Owner: postgres
--

CREATE POLICY zotero_craft_sync_accounts_select_own ON public.zotero_craft_sync_accounts FOR SELECT TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));


--
-- Name: zotero_craft_sync_batches; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.zotero_craft_sync_batches ENABLE ROW LEVEL SECURITY;

--
-- Name: zotero_craft_sync_collections; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.zotero_craft_sync_collections ENABLE ROW LEVEL SECURITY;

--
-- Name: zotero_craft_sync_history; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.zotero_craft_sync_history ENABLE ROW LEVEL SECURITY;

--
-- Name: zotero_craft_sync_papers; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.zotero_craft_sync_papers ENABLE ROW LEVEL SECURITY;

--
-- Name: zotero_craft_sync_relationships; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.zotero_craft_sync_relationships ENABLE ROW LEVEL SECURITY;

--
-- Name: zotero_craft_sync_works; Type: ROW SECURITY; Schema: public; Owner: postgres
--

ALTER TABLE public.zotero_craft_sync_works ENABLE ROW LEVEL SECURITY;

--
-- Name: supabase_realtime; Type: PUBLICATION; Schema: -; Owner: postgres
--

CREATE PUBLICATION supabase_realtime WITH (publish = 'insert, update, delete, truncate');


ALTER PUBLICATION supabase_realtime OWNER TO postgres;

--
-- Name: supabase_realtime zotero_craft_sync_accounts; Type: PUBLICATION TABLE; Schema: public; Owner: postgres
--

ALTER PUBLICATION supabase_realtime ADD TABLE ONLY public.zotero_craft_sync_accounts;


--
-- Name: SCHEMA auth; Type: ACL; Schema: -; Owner: supabase_admin
--

GRANT USAGE ON SCHEMA auth TO postgres;
GRANT USAGE ON SCHEMA auth TO anon;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT USAGE ON SCHEMA auth TO service_role;


--
-- Name: SCHEMA extensions; Type: ACL; Schema: -; Owner: supabase_admin
--

GRANT ALL ON SCHEMA extensions TO postgres;
GRANT USAGE ON SCHEMA extensions TO anon;
GRANT USAGE ON SCHEMA extensions TO authenticated;
GRANT USAGE ON SCHEMA extensions TO service_role;


--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: pg_database_owner
--

GRANT ALL ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;


--
-- Name: TABLE zotero_craft_sync_accounts; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.zotero_craft_sync_accounts TO service_role;
GRANT SELECT ON TABLE public.zotero_craft_sync_accounts TO authenticated;


--
-- Name: FUNCTION zotero_craft_sync_account(p_document uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_account(p_document uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_account(p_document uuid) TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_canonical(p_value jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_canonical(p_value jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_canonical(p_value jsonb) TO service_role;


--
-- Name: TABLE zotero_craft_sync_works; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.zotero_craft_sync_works TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_facts(p_work public.zotero_craft_sync_works); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_facts(p_work public.zotero_craft_sync_works) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_facts(p_work public.zotero_craft_sync_works) TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_has_keys(p_value jsonb, p_required text[], p_optional text[]); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_has_keys(p_value jsonb, p_required text[], p_optional text[]) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_has_keys(p_value jsonb, p_required text[], p_optional text[]) TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_is_check(p_value jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_is_check(p_value jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_is_check(p_value jsonb) TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_is_coverage(p_value jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_is_coverage(p_value jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_is_coverage(p_value jsonb) TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_is_facts(p_value jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_is_facts(p_value jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_is_facts(p_value jsonb) TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_is_flag(p_value jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_is_flag(p_value jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_is_flag(p_value jsonb) TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_is_integer(p_value jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_is_integer(p_value jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_is_integer(p_value jsonb) TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_is_path(p_value jsonb, p_kind text); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_is_path(p_value jsonb, p_kind text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_is_path(p_value jsonb, p_kind text) TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_is_stamped(p_value jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_is_stamped(p_value jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_is_stamped(p_value jsonb) TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_is_time(p_value jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_is_time(p_value jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_is_time(p_value jsonb) TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_is_work(p_value jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_is_work(p_value jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_is_work(p_value jsonb) TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_join(); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_join() FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_join() TO service_role;
GRANT ALL ON FUNCTION public.zotero_craft_sync_join() TO authenticated;


--
-- Name: FUNCTION zotero_craft_sync_pull(p_document uuid, p_after bigint, p_limit integer); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_pull(p_document uuid, p_after bigint, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_pull(p_document uuid, p_after bigint, p_limit integer) TO service_role;
GRANT ALL ON FUNCTION public.zotero_craft_sync_pull(p_document uuid, p_after bigint, p_limit integer) TO authenticated;


--
-- Name: FUNCTION zotero_craft_sync_push(p_device uuid, p_document uuid, p_batch jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_push(p_device uuid, p_document uuid, p_batch jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_push(p_device uuid, p_document uuid, p_batch jsonb) TO service_role;
GRANT ALL ON FUNCTION public.zotero_craft_sync_push(p_device uuid, p_document uuid, p_batch jsonb) TO authenticated;


--
-- Name: FUNCTION zotero_craft_sync_stamped(p_name text, p_value jsonb, p_sequence bigint, p_writer uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_stamped(p_name text, p_value jsonb, p_sequence bigint, p_writer uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_stamped(p_name text, p_value jsonb, p_sequence bigint, p_writer uuid) TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_summary(p_document uuid); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_summary(p_document uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_summary(p_document uuid) TO service_role;
GRANT ALL ON FUNCTION public.zotero_craft_sync_summary(p_document uuid) TO authenticated;


--
-- Name: FUNCTION zotero_craft_sync_time_text(p_time timestamp with time zone); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_time_text(p_time timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_time_text(p_time timestamp with time zone) TO service_role;


--
-- Name: FUNCTION zotero_craft_sync_validate(p_batch jsonb); Type: ACL; Schema: public; Owner: postgres
--

REVOKE ALL ON FUNCTION public.zotero_craft_sync_validate(p_batch jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.zotero_craft_sync_validate(p_batch jsonb) TO service_role;


--
-- Name: TABLE users; Type: ACL; Schema: auth; Owner: supabase_admin
--

GRANT ALL ON TABLE auth.users TO postgres;


--
-- Name: SEQUENCE zotero_craft_sync_accounts_id_seq; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON SEQUENCE public.zotero_craft_sync_accounts_id_seq TO service_role;


--
-- Name: TABLE zotero_craft_sync_batches; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.zotero_craft_sync_batches TO service_role;


--
-- Name: SEQUENCE zotero_craft_sync_batches_id_seq; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON SEQUENCE public.zotero_craft_sync_batches_id_seq TO service_role;


--
-- Name: TABLE zotero_craft_sync_collections; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.zotero_craft_sync_collections TO service_role;


--
-- Name: TABLE zotero_craft_sync_history; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.zotero_craft_sync_history TO service_role;


--
-- Name: TABLE zotero_craft_sync_papers; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.zotero_craft_sync_papers TO service_role;


--
-- Name: SEQUENCE zotero_craft_sync_papers_id_seq; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON SEQUENCE public.zotero_craft_sync_papers_id_seq TO service_role;


--
-- Name: TABLE zotero_craft_sync_relationships; Type: ACL; Schema: public; Owner: postgres
--

GRANT ALL ON TABLE public.zotero_craft_sync_relationships TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: postgres
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;


--
-- PostgreSQL database dump complete
--


