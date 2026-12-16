-- How long a live call was connected, and which messages belong to it. Patterns counts calls with it.
-- Nothing of the sound is kept. A private call saves no message, so it never gets a row. Undo: supabase/rollback.

create table public.calls (
  id uuid primary key,
  user_id uuid not null references public.users (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  -- The day it began, where they are.
  local_day date not null,
  -- From the moment the line was open until it closed, also while nobody talked.
  seconds real not null default 0 check (seconds >= 0),
  created_at timestamptz not null default now()
);
create index calls_user on public.calls (user_id, local_day);
create index calls_conversation on public.calls (conversation_id);
alter table public.calls enable row level security;
revoke all on public.calls from anon, authenticated;
grant all on public.calls to service_role;

alter table public.turns add column call_id uuid references public.calls (id) on delete set null;
create index turns_call on public.turns (call_id) where call_id is not null;

-- The call comes into being with the first message saved in it. Its length only ever grows, so a lost server leaves the last one known.
drop function public.save_said(uuid, jsonb);
create function public.save_said(p_call uuid, p jsonb, p_talk uuid, p_seconds real)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  v_turn uuid := (p -> 'turn' ->> 'id')::uuid;
  v_user uuid := (p -> 'turn' ->> 'user_id')::uuid;
  v_claim public.turn_claims;
  v_saved boolean;
begin
  select * into v_claim from public.turn_claims where turn_id = p_call and user_id = v_user and not cancelled for update;
  if not found then return false; end if;
  insert into public.turn_claims (turn_id, user_id, day, network, reserved, work) values (v_turn, v_user, v_claim.day, v_claim.network, 0, 'none');
  v_saved := public.save_turn(p);
  delete from public.turn_claims where turn_id = v_turn;
  if v_saved then
    insert into public.calls as c (id, user_id, conversation_id, local_day, seconds)
      values (p_talk, v_user, (p -> 'turn' ->> 'conversation_id')::uuid, (p -> 'turn' ->> 'local_day')::date, p_seconds)
      on conflict (id) do update set seconds = greatest(c.seconds, excluded.seconds) where c.user_id = v_user;
    update public.turns set call_id = p_talk where id = v_turn;
  end if;
  return v_saved;
end $$;

-- A call none of whose messages are left goes as well.
CREATE OR REPLACE FUNCTION public.tidy_user(p_user uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  delete from public.conversations c where user_id = p_user and not exists (select 1 from public.turns where conversation_id = c.id);
  delete from public.projects p where user_id = p_user and not exists (select 1 from public.activities where project_id = p.id);
  delete from public.practice_targets t where user_id = p_user and not exists (select 1 from public.activities where target_id = t.id);
  delete from public.calls c where user_id = p_user and not exists (select 1 from public.turns where call_id = c.id);
  delete from public.insight_snapshots where user_id = p_user;
$function$;

CREATE OR REPLACE FUNCTION public.merge_user(p_from uuid, p_to uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
    'feedback', 'usage_ledger', 'consent_records', 'creations', 'creation_tries', 'forgotten_notes', 'calls'] loop
    execute format('update public.%I set user_id = $1 where user_id = $2', v_table) using p_to, p_from;
  end loop;
  insert into public.daily_usage as u (user_id, day, turns, micro_usd)
    select p_to, day, turns, micro_usd from public.daily_usage where user_id = p_from
    on conflict (user_id, day) do update set turns = u.turns + excluded.turns, micro_usd = u.micro_usd + excluded.micro_usd;
end $function$;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
