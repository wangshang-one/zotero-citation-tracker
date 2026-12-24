-- Candidate server tables for the size measurement only; not the production
-- schema. Short integer keys replace the user UUID, the item path and the device
-- UUID, which are stored once each.
create table accounts(
  id integer primary key, user_id uuid not null unique, revision bigint not null);
create table devices(
  account integer not null references accounts, id smallint not null,
  device_id uuid not null, primary key (account, id), unique (account, device_id));
create table batches(
  id bigserial primary key, account integer not null, device smallint not null,
  operation uuid not null, applied_at timestamptz not null default now(),
  unique (account, operation));
create table papers(
  revision bigint not null, seed bigint, last_checked timestamptz,
  account integer not null, id integer not null, monitored_seq integer not null,
  monitored_dev smallint not null, monitored boolean not null,
  path text not null, coverage jsonb,
  primary key (account, id), unique (account, path));
create index papers_revision on papers(account, revision);
-- Widest columns first, so that no row carries alignment padding.
create table citations(
  work bigint not null, revision bigint not null, first_seen timestamptz not null,
  account integer not null, paper integer not null, batch integer not null,
  seq integer not null, dev smallint not null,
  read boolean not null, rejected boolean not null default false,
  primary key (account, paper, work));
create index citations_revision on citations(account, revision);
create table history(
  work bigint, old_first_seen timestamptz, batch integer not null,
  paper integer not null, old_seq integer, account integer not null,
  old_dev smallint, old_read boolean);
create index history_batch on history(account, batch);

-- The same citation with the identifiers spelled out in every row.
create table citations_plain(
  user_id uuid not null, paper_path text not null, work_id text not null,
  first_seen timestamptz not null, read boolean not null, seq bigint not null,
  device_id uuid not null, revision bigint not null,
  origin_batch bigint not null, rejected boolean not null default false,
  primary key (user_id, paper_path, work_id));
create index citations_plain_revision on citations_plain(user_id, revision);

-- Read state per citing work (the user's decision of 2026-12-20): the relationship
-- keeps only its own facts; the work carries the read mark and what the version
-- rule compares. 74 % as many works as relationships, as in the user's library.
create table relationships(
  work bigint not null, revision bigint not null, first_seen timestamptz not null,
  account integer not null, paper integer not null, batch integer not null,
  seq integer not null, dev smallint not null,
  alert boolean not null, listed boolean not null,
  primary key (account, paper, work));
create index relationships_revision on relationships(account, revision);
create table works(
  work bigint not null, revision bigint not null, title_author_hash bigint,
  source bigint, account integer not null, published date, facts_seq integer,
  mark_seq integer, facts_dev smallint, mark_dev smallint, mark_read boolean,
  primary key (account, work));
create index works_revision on works(account, revision);
-- The same with the texts a list shows, at their measured mean length.
create table works_text(like works, title text, first_author text, doi text,
  primary key (account, work));
create index works_text_revision on works_text(account, revision);

insert into accounts values (1, gen_random_uuid(), 0);
insert into devices select 1, i, gen_random_uuid() from generate_series(1, 3) i;

-- One pushed batch: [[paper, work, first_seen ms, read, seq, dev], ...].
-- p_skip leaves rows alone that the merge does not change.
create function apply(p_rows jsonb, p_skip boolean) returns integer
language plpgsql as $$
declare v_revision bigint; v_batch bigint; v_count integer;
begin
  select revision into v_revision from accounts where id = 1 for update;
  insert into batches(account, device, operation)
    values (1, 1, gen_random_uuid()) returning id into v_batch;
  create temp table if not exists input(
    paper integer, work bigint, first_seen timestamptz, read boolean,
    seq integer, dev smallint, n integer) on commit delete rows;
  truncate input;
  insert into input
    select (e->>0)::integer, (e->>1)::bigint,
      to_timestamp((e->>2)::bigint / 1000.0), (e->>3)::integer = 1,
      (e->>4)::integer, (e->>5)::smallint, n
    from jsonb_array_elements(p_rows) with ordinality as t(e, n);
  insert into history
    select c.work, c.first_seen, v_batch, c.paper, c.seq, 1, c.dev, c.read
    from input i join citations c
      on c.account = 1 and c.paper = i.paper and c.work = i.work
    where (i.seq, i.dev, i.read) > (c.seq, c.dev, c.read)
      or i.first_seen < c.first_seen;
  insert into citations as c(
      account, paper, work, first_seen, read, seq, dev, batch, revision)
    select 1, paper, work, first_seen, read, seq, dev, v_batch, v_revision + n
    from input
  on conflict (account, paper, work) do update set
    first_seen = least(c.first_seen, excluded.first_seen),
    read = case when (excluded.seq, excluded.dev, excluded.read) > (c.seq, c.dev, c.read)
      then excluded.read else c.read end,
    dev = case when (excluded.seq, excluded.dev, excluded.read) > (c.seq, c.dev, c.read)
      then excluded.dev else c.dev end,
    seq = greatest(c.seq, excluded.seq),
    revision = excluded.revision
  where not p_skip
    or (excluded.seq, excluded.dev, excluded.read) > (c.seq, c.dev, c.read)
    or excluded.first_seen < c.first_seen;
  get diagnostics v_count = row_count;
  update accounts set revision = v_revision + jsonb_array_length(p_rows) where id = 1;
  return v_count;
end $$;

-- Autovacuum is off while rows load and is applied by hand at its own default
-- threshold, because a simulated half year runs in minutes.
create function vacuum_due(p_table text) returns boolean language sql as $$
  select n_dead_tup > 50 + 0.2 * n_live_tup from pg_stat_user_tables
  where relname = p_table $$;
create view sizes as
  select c.relname as name, pg_relation_size(c.oid) as heap,
    pg_indexes_size(c.oid) as indexes, pg_total_relation_size(c.oid) as total
  from pg_class c where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace;
