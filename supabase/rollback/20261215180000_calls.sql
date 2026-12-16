-- Undoes 20261215180000_calls.sql. How long calls were is lost. Nothing else that is kept is changed.
begin;
CREATE OR REPLACE FUNCTION public.tidy_user(p_user uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  delete from public.conversations c where user_id = p_user and not exists (select 1 from public.turns where conversation_id = c.id);
  delete from public.projects p where user_id = p_user and not exists (select 1 from public.activities where project_id = p.id);
  delete from public.practice_targets t where user_id = p_user and not exists (select 1 from public.activities where target_id = t.id);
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
    'feedback', 'usage_ledger', 'consent_records', 'creations', 'creation_tries', 'forgotten_notes'] loop
    execute format('update public.%I set user_id = $1 where user_id = $2', v_table) using p_to, p_from;
  end loop;
  insert into public.daily_usage as u (user_id, day, turns, micro_usd)
    select p_to, day, turns, micro_usd from public.daily_usage where user_id = p_from
    on conflict (user_id, day) do update set turns = u.turns + excluded.turns, micro_usd = u.micro_usd + excluded.micro_usd;
end $function$;
drop function public.save_said(uuid, jsonb, uuid, real);
create function public.save_said(p_call uuid, p jsonb)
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
  return v_saved;
end $$;
revoke execute on function public.save_said(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_said(uuid, jsonb) to service_role;
alter table public.turns drop column call_id;
drop table public.calls;
delete from supabase_migrations.schema_migrations where version = '20261215180000';
commit;
