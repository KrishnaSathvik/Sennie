-- What was said in a live call is kept message by message, while the call holds the one claim that pays for all of it.
-- Only adds a function. Undo: supabase/rollback.

-- Saves one message of a running call. save_turn only saves under a claim of the message itself, so it gets one for as long as
-- the save takes. That one holds no money and counts as no message.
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
