-- Undoes 20261215090000_audit_fixes.sql. Put the earlier app and worker back first: the new ones need these columns.
-- What is lost: which notes were deleted, so one could be learned again, and marks for messages cancelled too early to find.
begin;
drop function public.claim_turn(uuid, uuid, text, bigint, jsonb, text);
drop function public.hold_more(uuid, bigint, jsonb);
create or replace FUNCTION public.cancel_turn(p_turn uuid, p_user uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  update public.turn_claims set cancelled = true where turn_id = p_turn and user_id = p_user;
  return found;
end $function$
;
create or replace FUNCTION public.claim_turn(p_turn uuid, p_user uuid, p_network text, p_reserve bigint, p_limits jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
end $function$
;
create or replace FUNCTION public.end_turn(p_turn uuid, p_saved boolean, p_spent bigint)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_claim public.turn_claims; v_turns integer := case when p_saved then 0 else 1 end;
begin
  delete from public.turn_claims where turn_id = p_turn returning * into v_claim;
  if not found then return; end if;
  update public.daily_usage set turns = greatest(turns - v_turns, 0), micro_usd = greatest(micro_usd - v_claim.reserved + p_spent, 0)
    where user_id = v_claim.user_id and day = v_claim.day;
  update public.network_usage set turns = greatest(turns - v_turns, 0), micro_usd = greatest(micro_usd - v_claim.reserved + p_spent, 0)
    where network = v_claim.network and day = v_claim.day;
end $function$
;
create or replace FUNCTION public.has_room(p_user uuid, p_network text, p_need bigint, p_limits jsonb)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select (select coalesce(sum(micro_usd), 0) from public.daily_usage where day = (now() at time zone 'utc')::date) + p_need <= (p_limits -> 'app' ->> 'micro_usd')::bigint
    and (select coalesce(sum(micro_usd), 0) from public.daily_usage where day = (now() at time zone 'utc')::date and user_id = p_user) + p_need <= (p_limits -> 'person' ->> 'micro_usd')::bigint
    and (select coalesce(sum(micro_usd), 0) from public.network_usage where day = (now() at time zone 'utc')::date and network = p_network) + p_need <= (p_limits -> 'network' ->> 'micro_usd')::bigint
$function$
;
create or replace FUNCTION public.merge_user(p_from uuid, p_to uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
    'feedback', 'usage_ledger', 'consent_records', 'creations', 'creation_tries'] loop
    execute format('update public.%I set user_id = $1 where user_id = $2', v_table) using p_to, p_from;
  end loop;
  insert into public.daily_usage as u (user_id, day, turns, micro_usd)
    select p_to, day, turns, micro_usd from public.daily_usage where user_id = p_from
    on conflict (user_id, day) do update set turns = u.turns + excluded.turns, micro_usd = u.micro_usd + excluded.micro_usd;
end $function$
;
drop function public.fits_day(date, uuid, text, bigint, jsonb);
delete from public.turn_claims where work = 'none';
alter table public.turn_claims drop column work;
alter table public.media_assets drop column checked;
drop table public.forgotten_notes;
alter table public.turns drop column let_be;
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;
delete from supabase_migrations.schema_migrations where version = '20261215090000';
commit;
