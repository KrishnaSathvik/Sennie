-- One row while a turn is being worked on, so a retry waits for it instead of paying for it twice.
create table public.turn_claims (
  turn_id uuid primary key,
  user_id uuid not null references public.users (id) on delete cascade,
  day date not null,
  network text not null,
  claimed_at timestamptz not null default now()
);

-- Counts turns per network, so new guest accounts do not each get a fresh allowance.
-- network is a keyed hash that changes every day. The address itself is never stored.
create table public.network_usage (
  day date not null,
  network text not null,
  turns integer not null default 0,
  primary key (day, network)
);

alter table public.turn_claims enable row level security;
alter table public.network_usage enable row level security;
revoke all on public.turn_claims, public.network_usage from anon, authenticated;
grant all on public.turn_claims, public.network_usage to service_role;

drop function public.take_turn(uuid, date, integer, integer);
drop function public.give_back_turn(uuid, date);

-- 'go' to do the work, 'wait' when another request is already doing it, 'limit' when out for the day.
create function public.claim_turn(
  p_turn uuid, p_user uuid, p_network text, p_limit integer, p_network_limit integer, p_app_limit integer
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  -- The server's day. A phone can claim to be in any time zone.
  v_day date := (now() at time zone 'utc')::date;
  v_claim public.turn_claims;
begin
  -- One claim at a time, so requests sent together cannot slip past a limit.
  perform pg_advisory_xact_lock(hashtext('lilt.claim_turn'));
  select * into v_claim from public.turn_claims where turn_id = p_turn;
  if found then
    if v_claim.user_id <> p_user then raise exception 'turn belongs to someone else'; end if;
    -- The server stops any request at 120 seconds, so an older claim was abandoned. Already counted.
    if v_claim.claimed_at > now() - interval '130 seconds' then return 'wait'; end if;
    update public.turn_claims set claimed_at = now() where turn_id = p_turn;
    return 'go';
  end if;
  -- Finished a moment ago: the caller will find it saved.
  if exists (select 1 from public.turns where id = p_turn and user_id = p_user) then return 'wait'; end if;
  if (select coalesce(sum(turns), 0) from public.daily_usage where day = v_day) >= p_app_limit
    or (select coalesce(sum(turns), 0) from public.daily_usage where day = v_day and user_id = p_user) >= p_limit
    or (select coalesce(sum(turns), 0) from public.network_usage where day = v_day and network = p_network) >= p_network_limit
  then return 'limit'; end if;
  insert into public.daily_usage as u (user_id, day, turns) values (p_user, v_day, 1)
    on conflict (user_id, day) do update set turns = u.turns + 1;
  insert into public.network_usage as n (day, network, turns) values (v_day, p_network, 1)
    on conflict (day, network) do update set turns = n.turns + 1;
  delete from public.network_usage where day < v_day - 1;
  insert into public.turn_claims (turn_id, user_id, day, network) values (p_turn, p_user, v_day, p_network);
  return 'go';
end $$;

-- Ends a claim. A turn that was not saved is not counted.
create function public.end_turn(p_turn uuid, p_saved boolean)
returns void language plpgsql security invoker set search_path = '' as $$
declare v_claim public.turn_claims;
begin
  delete from public.turn_claims where turn_id = p_turn returning * into v_claim;
  if not found or p_saved then return; end if;
  update public.daily_usage set turns = greatest(turns - 1, 0) where user_id = v_claim.user_id and day = v_claim.day;
  update public.network_usage set turns = greatest(turns - 1, 0) where network = v_claim.network and day = v_claim.day;
end $$;

revoke execute on function public.claim_turn(uuid, uuid, text, integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.end_turn(uuid, boolean) from public, anon, authenticated;
grant execute on function public.claim_turn(uuid, uuid, text, integer, integer, integer) to service_role;
grant execute on function public.end_turn(uuid, boolean) to service_role;
