-- Fixes from the audit of December 14, 2026 (docs/FINAL-AUDIT.md). Only adds columns and a table, and changes functions:
-- nothing that is kept is changed or removed. Undo: supabase/rollback.

-- Spending (F4) and cancelling (F9) ----------------------------------------
-- What a claim is for. 'none' is only a mark: this message was cancelled before it arrived, so it must never start.
alter table public.turn_claims add column work text not null default 'talk' check (work in ('talk', 'make', 'look-back', 'none'));

-- Whether this much more may be held back on that day. Only right while holding the lock below.
create function public.fits_day(p_day date, p_user uuid, p_network text, p_more bigint, p_limits jsonb)
returns boolean language sql stable security invoker set search_path = '' as $$
  select (select coalesce(sum(micro_usd), 0) from public.daily_usage where day = p_day) + p_more <= (p_limits -> 'app' ->> 'micro_usd')::bigint
    and (select coalesce(sum(micro_usd), 0) from public.daily_usage where day = p_day and user_id = p_user) + p_more <= (p_limits -> 'person' ->> 'micro_usd')::bigint
    and (select coalesce(sum(micro_usd), 0) from public.network_usage where day = p_day and network = p_network) + p_more <= (p_limits -> 'network' ->> 'micro_usd')::bigint
$$;

create or replace function public.has_room(p_user uuid, p_network text, p_need bigint, p_limits jsonb)
returns boolean language sql stable security invoker set search_path = '' as $$
  select public.fits_day((now() at time zone 'utc')::date, p_user, p_network, p_need, p_limits)
$$;

-- 'go' to do the work, 'wait' when another request is already doing it, 'busy' when too much is going on right now,
-- 'limit' when out for the day, 'cancelled' when they took it back.
-- p_limits: {"person": {"turns", "micro_usd"}, "network": {...}, "app": {...}, "at_once": {"person", "app"}}
drop function public.claim_turn(uuid, uuid, text, bigint, jsonb);
create function public.claim_turn(p_turn uuid, p_user uuid, p_network text, p_reserve bigint, p_limits jsonb, p_work text default 'talk')
returns text language plpgsql security invoker set search_path = '' as $$
declare
  v_day date := (now() at time zone 'utc')::date;
  -- The server stops any request at 300 seconds, so an older claim was abandoned.
  v_alive timestamptz := now() - interval '310 seconds';
  v_claim public.turn_claims;
  v_again boolean;
  v_turns integer;
  v_open bigint;
begin
  -- One claim at a time, so requests sent together cannot slip past a limit.
  perform pg_advisory_xact_lock(hashtext('lilt.claim_turn'));
  select * into v_claim from public.turn_claims where turn_id = p_turn for update;
  v_again := found;
  if v_again then
    if v_claim.user_id <> p_user then raise exception 'turn belongs to someone else'; end if;
    if v_claim.cancelled then return 'cancelled'; end if;
    if v_claim.claimed_at > v_alive then return 'wait'; end if;
  elsif exists (select 1 from public.turns where id = p_turn and user_id = p_user) and p_work = 'talk' then return 'wait';
  end if;

  v_turns := case when v_again then 0 else 1 end;
  if (select coalesce(sum(turns), 0) from public.daily_usage where day = v_day) + v_turns > (p_limits -> 'app' ->> 'turns')::bigint
    or (select coalesce(sum(turns), 0) from public.daily_usage where day = v_day and user_id = p_user) + v_turns > (p_limits -> 'person' ->> 'turns')::bigint
    or (select coalesce(sum(turns), 0) from public.network_usage where day = v_day and network = p_network) + v_turns > (p_limits -> 'network' ->> 'turns')::bigint
    then return 'limit'; end if;
  -- Before the money: what the others hold back now is mostly given back in a moment.
  if (select count(*) from public.turn_claims where work <> 'none' and claimed_at > v_alive) >= coalesce((p_limits -> 'at_once' ->> 'app')::integer, 1000000)
    or (select count(*) from public.turn_claims where work = p_work and user_id = p_user and claimed_at > v_alive) >= coalesce((p_limits -> 'at_once' ->> 'person')::integer, 1000000)
    then return 'busy'; end if;
  if not public.fits_day(v_day, p_user, p_network, p_reserve, p_limits) then
    -- Something of theirs is still running, and it would fit once that gives back what it holds: worth waiting for.
    v_open := (select coalesce(sum(reserved), 0) from public.turn_claims where user_id = p_user and claimed_at > v_alive);
    return case when v_open > 0 and public.fits_day(v_day, p_user, p_network, p_reserve - v_open, p_limits) then 'busy' else 'limit' end;
  end if;

  insert into public.daily_usage as u (user_id, day, turns, micro_usd) values (p_user, v_day, 1, p_reserve)
    on conflict (user_id, day) do update set turns = u.turns + v_turns, micro_usd = u.micro_usd + p_reserve;
  insert into public.network_usage as n (day, network, turns, micro_usd) values (v_day, p_network, 1, p_reserve)
    on conflict (day, network) do update set turns = n.turns + v_turns, micro_usd = n.micro_usd + p_reserve;
  delete from public.network_usage where day < v_day - 1;
  -- An abandoned try may have cost anything up to what it held back, so that stays counted and this try holds its own.
  insert into public.turn_claims (turn_id, user_id, day, network, reserved, work) values (p_turn, p_user, v_day, p_network, p_reserve, p_work)
    on conflict (turn_id) do update set claimed_at = now(), day = v_day, network = p_network, reserved = p_reserve;
  return 'go';
end $$;

-- Raises what a running piece of work holds back, before it makes a call that could cost more. False when that does not fit.
create function public.hold_more(p_turn uuid, p_total bigint, p_limits jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare v_claim public.turn_claims; v_more bigint;
begin
  perform pg_advisory_xact_lock(hashtext('lilt.claim_turn'));
  select * into v_claim from public.turn_claims where turn_id = p_turn for update;
  if not found then return false; end if;
  v_more := p_total - v_claim.reserved;
  if v_more <= 0 then return true; end if;
  if not public.fits_day(v_claim.day, v_claim.user_id, v_claim.network, v_more, p_limits) then return false; end if;
  update public.daily_usage set micro_usd = micro_usd + v_more where user_id = v_claim.user_id and day = v_claim.day;
  update public.network_usage set micro_usd = micro_usd + v_more where network = v_claim.network and day = v_claim.day;
  update public.turn_claims set reserved = p_total where turn_id = p_turn;
  return true;
end $$;

-- True when this message will not be kept. Also when it has not arrived yet: then a mark waits for it. False when it is already saved.
create or replace function public.cancel_turn(p_turn uuid, p_user uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('lilt.claim_turn'));
  -- Waits for a save that is under way. A claim outlives its save by a moment, so the saved turn is looked for after it.
  perform 1 from public.turn_claims where turn_id = p_turn for update;
  if exists (select 1 from public.turns where id = p_turn) then return false; end if;
  insert into public.users (id) values (p_user) on conflict (id) do nothing;
  insert into public.turn_claims as c (turn_id, user_id, day, network, cancelled, work)
    values (p_turn, p_user, (now() at time zone 'utc')::date, '', true, 'none')
    on conflict (turn_id) do update set cancelled = true where c.user_id = p_user;
  delete from public.turn_claims where work = 'none' and claimed_at < now() - interval '1 day';
  return exists (select 1 from public.turn_claims where turn_id = p_turn and user_id = p_user and cancelled);
end $$;

-- How long a recording is (F6) ----------------------------------------------
-- True once the length was measured from the file itself and not taken from the phone.
alter table public.media_assets add column checked boolean not null default false;

-- A deleted note stays deleted (F14) ----------------------------------------
-- Keyed hashes of the words of a deleted note, never the words: enough to see that a new note says the same.
create table public.forgotten_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  words text[] not null,
  created_at timestamptz not null default now()
);
create index forgotten_notes_user on public.forgotten_notes (user_id);
alter table public.forgotten_notes enable row level security;
revoke all on public.forgotten_notes from anon, authenticated;
grant all on public.forgotten_notes to service_role;
-- The talk a deleted note came from. It stays theirs to open and ask about, but is not brought up by itself.
alter table public.turns add column let_be boolean not null default false;

-- Signing in keeps what either side switched off (F15) -----------------------
create or replace function public.merge_user(p_from uuid, p_to uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare v_table text;
begin
  insert into public.users as u (id, time_zone, voice, memory_enabled, insights_enabled)
    select p_to, time_zone, voice, memory_enabled, insights_enabled from public.users where id = p_from
    on conflict (id) do update set memory_enabled = u.memory_enabled and excluded.memory_enabled, insights_enabled = u.insights_enabled and excluded.insights_enabled;
  -- The same note on both sides becomes one, and off when either was.
  update public.memories keep set enabled = false from public.memories old
    where keep.user_id = p_to and old.user_id = p_from and lower(keep.content) = lower(old.content) and not old.enabled;
  delete from public.memories old using public.memories keep
    where old.user_id = p_from and keep.user_id = p_to and lower(keep.content) = lower(old.content);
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
    'feedback', 'usage_ledger', 'consent_records', 'creations', 'creation_tries', 'forgotten_notes'] loop
    execute format('update public.%I set user_id = $1 where user_id = $2', v_table) using p_to, p_from;
  end loop;
  insert into public.daily_usage as u (user_id, day, turns, micro_usd)
    select p_to, day, turns, micro_usd from public.daily_usage where user_id = p_from
    on conflict (user_id, day) do update set turns = u.turns + excluded.turns, micro_usd = u.micro_usd + excluded.micro_usd;
end $$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
