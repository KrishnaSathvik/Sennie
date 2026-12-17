-- Sennie as a companion for anything shared: audio, video, images and text.
-- Same rule as before: row level security on, no policies, so only the server reads or writes.

create extension if not exists pgmq;

-- People -------------------------------------------------------------------
alter table public.users
  add column memory_enabled boolean not null default true,
  add column insights_enabled boolean not null default true;

create table public.consent_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  kind text not null check (kind in ('microphone', 'camera', 'terms', 'memory', 'insights')),
  granted boolean not null,
  created_at timestamptz not null default now()
);

-- Media --------------------------------------------------------------------
create table public.media_assets (
  id uuid primary key,
  user_id uuid not null references public.users (id) on delete cascade,
  turn_id uuid references public.turns (id) on delete cascade,
  kind text not null check (kind in ('audio', 'video', 'image')),
  path text not null unique,
  type text not null,
  bytes bigint not null default 0,
  seconds real not null default 0 check (seconds >= 0),
  original_sound boolean not null default false,
  -- Loudness from 0 to 1, at most 60 steps, for drawing the clip.
  peaks real[] not null default '{}',
  status text not null default 'pending' check (status in ('pending', 'ready')),
  created_at timestamptz not null default now()
);
create index media_turn on public.media_assets (turn_id);
create index media_user on public.media_assets (user_id, created_at desc);

alter table public.turns
  drop column clip_path,
  drop column clip_type,
  alter column seconds set default 0,
  add column request_text text not null default '',
  add column search tsvector generated always as
    (to_tsvector('simple', request_text || ' ' || transcript || ' ' || reply)) stored;
create index turns_search on public.turns using gin (search);

-- What people work on ------------------------------------------------------
create table public.projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now()
);
create unique index projects_name on public.projects (user_id, lower(name));

-- A piece, song or exercise. Only recordings of the same one are ever compared.
create table public.practice_targets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  kind text not null,
  name text not null,
  -- Set when the person says which recording is the version to match.
  reference_media_id uuid references public.media_assets (id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index practice_targets_name on public.practice_targets (user_id, kind, lower(name));

create table public.activities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  turn_id uuid not null references public.turns (id) on delete cascade,
  media_id uuid references public.media_assets (id) on delete cascade,
  kind text not null check (kind in (
    'personal_conversation', 'speaking_practice', 'interview_practice', 'language_learning', 'singing',
    'instrument_practice', 'music_creation', 'creative_project', 'physical_activity', 'cooking', 'learning',
    'sound_identification', 'visual_exploration', 'general_question', 'other')),
  title text not null default '',
  language text,
  start_ms integer,
  end_ms integer,
  project_id uuid references public.projects (id) on delete set null,
  target_id uuid references public.practice_targets (id) on delete set null,
  corrected boolean not null default false,
  excluded boolean not null default false,
  created_at timestamptz not null default now(),
  check (end_ms is null or end_ms > start_ms)
);
create index activities_turn on public.activities (turn_id);
create index activities_user on public.activities (user_id, kind, created_at desc);

-- Evidence -----------------------------------------------------------------
create table public.analysis_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  turn_id uuid not null references public.turns (id) on delete cascade,
  media_id uuid not null references public.media_assets (id) on delete cascade,
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  version text not null default '',
  attempts integer not null default 0,
  problem text,
  -- Waveform, pitch line and notes: one compact document, not a row per point.
  artifacts jsonb not null default '{}',
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (media_id)
);

create table public.measurements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  activity_id uuid not null references public.activities (id) on delete cascade,
  media_id uuid not null references public.media_assets (id) on delete cascade,
  metric text not null,
  value double precision not null,
  unit text not null,
  start_ms integer,
  end_ms integer,
  method text not null,
  method_version text not null,
  quality text not null check (quality in ('valid', 'estimated', 'unreliable')),
  reference_id uuid,
  created_at timestamptz not null default now(),
  unique (activity_id, metric)
);
create index measurements_user on public.measurements (user_id, metric, created_at desc);

create table public.observations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  turn_id uuid not null references public.turns (id) on delete cascade,
  media_id uuid references public.media_assets (id) on delete cascade,
  description text not null,
  start_ms integer,
  end_ms integer,
  uncertainty text,
  created_at timestamptz not null default now()
);
create index observations_turn on public.observations (turn_id);

create table public.moments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  turn_id uuid not null references public.turns (id) on delete cascade,
  media_id uuid not null references public.media_assets (id) on delete cascade,
  start_ms integer not null default 0 check (start_ms >= 0),
  end_ms integer check (end_ms > start_ms),
  note text not null default '',
  created_at timestamptz not null default now()
);
create index moments_user on public.moments (user_id, created_at desc);

-- What Sennie keeps in mind ----------------------------------------------------
create table public.memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  kind text not null check (kind in ('person', 'ongoing_activity', 'preference', 'plan', 'fact')),
  content text not null,
  enabled boolean not null default true,
  edited boolean not null default false,
  -- Deleting the talk a memory came from deletes the memory too.
  source_turn_id uuid references public.turns (id) on delete cascade,
  created_at timestamptz not null default now(),
  mentioned_at timestamptz not null default now()
);
create index memories_user on public.memories (user_id, mentioned_at desc);

drop table public.memory;
-- Feelings are never scored. What was heard is kept as observations instead.
drop table public.tone_reads;
alter table public.turn_topics drop column effect;
alter table public.turns drop column memory_notes;

create table public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  content text not null,
  activity_kind text,
  status text not null default 'suggested' check (status in ('suggested', 'active', 'done')),
  source_turn_id uuid references public.turns (id) on delete cascade,
  created_at timestamptz not null default now(),
  done_at timestamptz
);
create index goals_user on public.goals (user_id, status);

-- The web ------------------------------------------------------------------
create table public.research_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  turn_id uuid not null references public.turns (id) on delete cascade,
  query text not null,
  credits integer not null default 0,
  created_at timestamptz not null default now()
);
create index research_runs_turn on public.research_runs (turn_id);

create table public.research_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  run_id uuid not null references public.research_runs (id) on delete cascade,
  url text not null,
  title text not null,
  publisher text not null default '',
  excerpt text,
  saved boolean not null default false,
  retrieved_at timestamptz not null default now()
);
create index research_sources_run on public.research_sources (run_id);

-- Upkeep -------------------------------------------------------------------
create table public.insight_snapshots (
  user_id uuid not null references public.users (id) on delete cascade,
  period text not null check (period in ('week', 'month', 'year')),
  starts date not null,
  -- Changes whenever the history behind it does, so a stale reflection is never shown.
  fingerprint text not null,
  reflection text not null,
  turn_ids uuid[] not null,
  created_at timestamptz not null default now(),
  primary key (user_id, period, starts)
);

create table public.feedback (
  turn_id uuid primary key references public.turns (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  helpful boolean not null,
  note text not null default '',
  created_at timestamptz not null default now()
);

create table public.usage_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.users (id) on delete cascade,
  turn_id uuid,
  service text not null,
  input_units integer not null default 0,
  output_units integer not null default 0,
  micro_usd bigint not null,
  created_at timestamptz not null default now()
);
create index usage_ledger_user on public.usage_ledger (user_id, created_at desc);

-- Limits count money as well as turns: a greeting and a long video do not cost the same.
alter table public.daily_usage add column micro_usd bigint not null default 0;
alter table public.network_usage add column micro_usd bigint not null default 0;
alter table public.turn_claims add column reserved bigint not null default 0, add column cancelled boolean not null default false;

drop function public.claim_turn(uuid, uuid, text, integer, integer, integer);
drop function public.end_turn(uuid, boolean);
drop function public.save_turn(jsonb, jsonb, jsonb);

-- p_limits: {"person": {"turns", "micro_usd"}, "network": {...}, "app": {...}}
create function public.claim_turn(p_turn uuid, p_user uuid, p_network text, p_reserve bigint, p_limits jsonb)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  v_claim public.turn_claims;
  v_used record;
begin
  perform pg_advisory_xact_lock(hashtext('lilt.claim_turn'));
  select * into v_claim from public.turn_claims where turn_id = p_turn;
  if found then
    if v_claim.user_id <> p_user then raise exception 'turn belongs to someone else'; end if;
    if v_claim.claimed_at > now() - interval '310 seconds' then return 'wait'; end if;
    update public.turn_claims set claimed_at = now(), cancelled = false where turn_id = p_turn;
    return 'go';
  end if;
  if exists (select 1 from public.turns where id = p_turn and user_id = p_user) then return 'wait'; end if;
  for v_used in
    select 'app' as scope, coalesce(sum(turns), 0) as turns, coalesce(sum(micro_usd), 0) as micro_usd
      from public.daily_usage where day = v_day
    union all select 'person', coalesce(sum(turns), 0), coalesce(sum(micro_usd), 0)
      from public.daily_usage where day = v_day and user_id = p_user
    union all select 'network', coalesce(sum(turns), 0), coalesce(sum(micro_usd), 0)
      from public.network_usage where day = v_day and network = p_network
  loop
    if v_used.turns >= (p_limits -> v_used.scope ->> 'turns')::bigint
      or v_used.micro_usd + p_reserve > (p_limits -> v_used.scope ->> 'micro_usd')::bigint then return 'limit'; end if;
  end loop;
  insert into public.daily_usage as u (user_id, day, turns, micro_usd) values (p_user, v_day, 1, p_reserve)
    on conflict (user_id, day) do update set turns = u.turns + 1, micro_usd = u.micro_usd + p_reserve;
  insert into public.network_usage as n (day, network, turns, micro_usd) values (v_day, p_network, 1, p_reserve)
    on conflict (day, network) do update set turns = n.turns + 1, micro_usd = n.micro_usd + p_reserve;
  delete from public.network_usage where day < v_day - 1;
  insert into public.turn_claims (turn_id, user_id, day, network, reserved) values (p_turn, p_user, v_day, p_network, p_reserve);
  return 'go';
end $$;

-- Swaps the reservation for what was really spent. An unsaved turn is not counted, but its cost is.
create function public.end_turn(p_turn uuid, p_saved boolean, p_spent bigint)
returns void language plpgsql security invoker set search_path = '' as $$
declare v_claim public.turn_claims; v_turns integer := case when p_saved then 0 else 1 end;
begin
  delete from public.turn_claims where turn_id = p_turn returning * into v_claim;
  if not found then return; end if;
  update public.daily_usage set turns = greatest(turns - v_turns, 0), micro_usd = greatest(micro_usd - v_claim.reserved + p_spent, 0)
    where user_id = v_claim.user_id and day = v_claim.day;
  update public.network_usage set turns = greatest(turns - v_turns, 0), micro_usd = greatest(micro_usd - v_claim.reserved + p_spent, 0)
    where network = v_claim.network and day = v_claim.day;
end $$;

-- Saves everything one turn produced, or nothing. Returns false if it was cancelled meanwhile.
create function public.save_turn(p jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  v_user uuid := (p -> 'turn' ->> 'user_id')::uuid;
  v_turn uuid := (p -> 'turn' ->> 'id')::uuid;
  v_conversation uuid := (p -> 'turn' ->> 'conversation_id')::uuid;
  v_item jsonb; v_run uuid; v_project uuid; v_target uuid; v_media uuid; v_analysis uuid;
begin
  -- Holds the claim, so cancelling waits for this or this sees the cancel.
  perform 1 from public.turn_claims where turn_id = v_turn and user_id = v_user and not cancelled for update;
  if not found then return false; end if;

  insert into public.conversations (id, user_id) values (v_conversation, v_user) on conflict (id) do nothing;
  if not exists (select 1 from public.conversations where id = v_conversation and user_id = v_user) then
    raise exception 'conversation belongs to someone else';
  end if;
  insert into public.turns (id, conversation_id, user_id, local_day, local_hour, seconds, request_text, transcript, reply, delivery, crisis)
    select id, conversation_id, user_id, local_day, local_hour, seconds, request_text, transcript, reply, delivery, crisis
    from jsonb_populate_record(null::public.turns, p -> 'turn');
  update public.media_assets set turn_id = v_turn
    where user_id = v_user and turn_id is null and id in (select value::uuid from jsonb_array_elements_text(p -> 'media'));

  for v_item in select * from jsonb_array_elements(p -> 'activities') loop
    v_project := null; v_target := null; v_media := (v_item ->> 'media_id')::uuid;
    if v_item ->> 'project' is not null then
      insert into public.projects (user_id, name) values (v_user, v_item ->> 'project') on conflict (user_id, lower(name)) do nothing;
      select id into v_project from public.projects where user_id = v_user and lower(name) = lower(v_item ->> 'project');
    end if;
    if v_item ->> 'target' is not null then
      insert into public.practice_targets (user_id, kind, name) values (v_user, v_item ->> 'kind', v_item ->> 'target')
        on conflict (user_id, kind, lower(name)) do nothing;
      select id into v_target from public.practice_targets
        where user_id = v_user and kind = v_item ->> 'kind' and lower(name) = lower(v_item ->> 'target');
    end if;
    insert into public.activities (user_id, turn_id, media_id, kind, title, language, start_ms, end_ms, project_id, target_id)
      values (v_user, v_turn, v_media, v_item ->> 'kind', v_item ->> 'title', v_item ->> 'language',
        (v_item ->> 'start_ms')::integer, (v_item ->> 'end_ms')::integer, v_project, v_target);
  end loop;

  insert into public.observations (user_id, turn_id, media_id, description, start_ms, end_ms, uncertainty)
    select v_user, v_turn, o.media_id, o.description, o.start_ms, o.end_ms, o.uncertainty
    from jsonb_to_recordset(p -> 'observations') as o (media_id uuid, description text, start_ms integer, end_ms integer, uncertainty text);
  insert into public.turn_topics (turn_id, name)
    select v_turn, value from jsonb_array_elements_text(p -> 'topics') on conflict do nothing;
  insert into public.memories (user_id, kind, content, source_turn_id)
    select v_user, m.kind, m.content, v_turn from jsonb_to_recordset(p -> 'memories') as m (kind text, content text)
    -- Also when the person turned that memory off: saying it again must not turn it back on.
    where not exists (select 1 from public.memories known where known.user_id = v_user and lower(known.content) = lower(m.content));
  update public.memories known set mentioned_at = now()
    from jsonb_to_recordset(p -> 'memories') as m (content text)
    where known.user_id = v_user and lower(known.content) = lower(m.content);
  insert into public.goals (user_id, content, activity_kind, source_turn_id)
    select v_user, g.content, g.activity_kind, v_turn from jsonb_to_recordset(p -> 'goals') as g (content text, activity_kind text)
    where not exists (select 1 from public.goals known where known.user_id = v_user and lower(known.content) = lower(g.content));

  for v_item in select * from jsonb_array_elements(p -> 'research') loop
    insert into public.research_runs (user_id, turn_id, query, credits)
      values (v_user, v_turn, v_item ->> 'query', (v_item ->> 'credits')::integer) returning id into v_run;
    insert into public.research_sources (user_id, run_id, url, title, publisher, excerpt)
      select v_user, v_run, s.url, s.title, s.publisher, s.excerpt
      from jsonb_to_recordset(v_item -> 'sources') as s (url text, title text, publisher text, excerpt text);
  end loop;

  -- Measuring happens afterwards, in the worker, so nobody waits for it.
  if (select insights_enabled from public.users where id = v_user) then
    for v_media in select id from public.media_assets where turn_id = v_turn and kind in ('audio', 'video') loop
      insert into public.analysis_runs (user_id, turn_id, media_id) values (v_user, v_turn, v_media) returning id into v_analysis;
      perform pgmq.send('media', jsonb_build_object('run', v_analysis));
    end loop;
  end if;
  return true;
end $$;

-- True when the turn was still being worked on and will not be saved.
create function public.cancel_turn(p_turn uuid, p_user uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  update public.turn_claims set cancelled = true where turn_id = p_turn and user_id = p_user;
  return found;
end $$;

-- The queue. Reading hides a job for p_hide seconds. If the worker dies, it comes back.
select pgmq.create('media');
create function public.read_jobs(p_hide integer, p_count integer)
returns table (msg_id bigint, read_ct integer, message jsonb) language sql security definer set search_path = '' as $$
  select msg_id, read_ct, message from pgmq.read('media', p_hide, p_count);
$$;
create function public.finish_job(p_id bigint)
returns boolean language sql security definer set search_path = '' as $$ select pgmq.delete('media', p_id); $$;
create function public.queue_run(p_run uuid)
returns void language sql security definer set search_path = '' as $$
  select pgmq.send('media', jsonb_build_object('run', p_run));
$$;
grant usage on schema pgmq to service_role;
grant all on all tables in schema pgmq to service_role;
grant usage on all sequences in schema pgmq to service_role;

create or replace function public.merge_user(p_from uuid, p_to uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare v_table text;
begin
  insert into public.users (id, time_zone, voice) select p_to, time_zone, voice from public.users where id = p_from
    on conflict (id) do nothing;
  -- The same project or piece on both sides becomes one.
  update public.activities a set project_id = keep.id from public.projects old join public.projects keep
    on keep.user_id = p_to and lower(keep.name) = lower(old.name) where old.user_id = p_from and a.project_id = old.id;
  delete from public.projects old using public.projects keep
    where old.user_id = p_from and keep.user_id = p_to and lower(keep.name) = lower(old.name);
  update public.activities a set target_id = keep.id from public.practice_targets old join public.practice_targets keep
    on keep.user_id = p_to and keep.kind = old.kind and lower(keep.name) = lower(old.name) where old.user_id = p_from and a.target_id = old.id;
  delete from public.practice_targets old using public.practice_targets keep
    where old.user_id = p_from and keep.user_id = p_to and keep.kind = old.kind and lower(keep.name) = lower(old.name);
  foreach v_table in array array['conversations', 'turns', 'media_assets', 'projects', 'practice_targets', 'activities',
    'analysis_runs', 'measurements', 'observations', 'moments', 'memories', 'goals', 'research_runs', 'research_sources',
    'feedback', 'usage_ledger', 'consent_records'] loop
    execute format('update public.%I set user_id = $1 where user_id = $2', v_table) using p_to, p_from;
  end loop;
  insert into public.daily_usage as u (user_id, day, turns, micro_usd)
    select p_to, day, turns, micro_usd from public.daily_usage where user_id = p_from
    on conflict (user_id, day) do update set turns = u.turns + excluded.turns, micro_usd = u.micro_usd + excluded.micro_usd;
end $$;

-- Locks on everything new --------------------------------------------------
do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;
revoke all on all tables in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
grant all on all tables in schema public to service_role;
grant usage on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

update storage.buckets set file_size_limit = 52428800,
  allowed_mime_types = array['audio/mp4', 'audio/webm', 'audio/mpeg', 'audio/wav', 'audio/ogg', 'video/mp4', 'video/webm', 'video/quicktime', 'image/jpeg', 'image/png', 'image/webp']
  where id = 'clips';
