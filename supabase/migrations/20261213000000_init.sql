-- Sennie. Every table is private to the server: row level security is on and there
-- are no policies, so a browser holding a user's token can read nothing directly.

create table public.users (
  id uuid primary key references auth.users (id) on delete cascade,
  time_zone text not null default 'UTC',
  voice text not null default 'calm' check (voice in ('calm', 'playful', 'neutral')),
  created_at timestamptz not null default now()
);

create table public.conversations (
  id uuid primary key,
  user_id uuid not null references public.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index conversations_user on public.conversations (user_id, created_at desc);

create table public.turns (
  id uuid primary key,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id uuid not null references public.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  -- The person's own calendar day and hour when they spoke, so travel never moves a talk.
  local_day date not null,
  local_hour smallint not null check (local_hour between 0 and 23),
  clip_path text not null,
  clip_type text not null,
  seconds real not null check (seconds >= 0),
  transcript text not null,
  reply text not null,
  delivery text not null,
  crisis boolean not null default false,
  memory_notes text[] not null default '{}'
);
create index turns_user on public.turns (user_id, created_at desc);
create index turns_conversation on public.turns (conversation_id, created_at);

create table public.tone_reads (
  turn_id uuid primary key references public.turns (id) on delete cascade,
  lightness smallint not null check (lightness between 0 and 4),
  energy smallint not null check (energy between 0 and 4),
  pace text not null,
  signals text[] not null default '{}',
  shift_at_seconds real,
  shift_note text,
  mismatch_quote text,
  mismatch_note text,
  mismatch_at_seconds real
);

create table public.turn_topics (
  turn_id uuid not null references public.turns (id) on delete cascade,
  name text not null,
  effect text not null check (effect in ('lifts', 'weighs', 'neutral')),
  primary key (turn_id, name)
);

create table public.memory (
  user_id uuid primary key references public.users (id) on delete cascade,
  summary text not null default '',
  updated_at timestamptz not null default '-infinity'
);

create table public.daily_usage (
  user_id uuid not null references public.users (id) on delete cascade,
  day date not null,
  turns integer not null default 0,
  primary key (user_id, day)
);

alter table public.users enable row level security;
alter table public.conversations enable row level security;
alter table public.turns enable row level security;
alter table public.tone_reads enable row level security;
alter table public.turn_topics enable row level security;
alter table public.memory enable row level security;
alter table public.daily_usage enable row level security;

-- Takes one of today's turns. False when the person, or the whole app, is out for the day.
create function public.take_turn(p_user uuid, p_day date, p_limit integer, p_app_limit integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if (select coalesce(sum(turns), 0) from public.daily_usage where day = p_day) >= p_app_limit then
    return false;
  end if;
  insert into public.daily_usage as u (user_id, day, turns) values (p_user, p_day, 1)
  on conflict (user_id, day) do update set turns = u.turns + 1 where u.turns < p_limit;
  return found;
end $$;

create function public.give_back_turn(p_user uuid, p_day date)
returns void language sql security invoker set search_path = '' as $$
  update public.daily_usage set turns = greatest(turns - 1, 0) where user_id = p_user and day = p_day;
$$;

-- One transaction, so a turn is never saved without its tone read.
create function public.save_turn(p_turn jsonb, p_tone jsonb, p_topics jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare v_user uuid := (p_turn->>'user_id')::uuid; v_conversation uuid := (p_turn->>'conversation_id')::uuid;
begin
  insert into public.conversations (id, user_id) values (v_conversation, v_user) on conflict (id) do nothing;
  if not exists (select 1 from public.conversations where id = v_conversation and user_id = v_user) then
    raise exception 'conversation belongs to someone else';
  end if;
  insert into public.turns
    (id, conversation_id, user_id, local_day, local_hour, clip_path, clip_type, seconds, transcript, reply, delivery, crisis, memory_notes)
  select id, conversation_id, user_id, local_day, local_hour, clip_path, clip_type, seconds, transcript, reply, delivery, crisis, memory_notes
  from jsonb_populate_record(null::public.turns, p_turn);
  insert into public.tone_reads select * from jsonb_populate_record(null::public.tone_reads, p_tone);
  insert into public.turn_topics select * from jsonb_populate_recordset(null::public.turn_topics, p_topics)
  on conflict do nothing;
end $$;

-- Signing in to an account that already exists: bring this phone's talks along.
create function public.merge_user(p_from uuid, p_to uuid)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.users (id, time_zone, voice) select p_to, time_zone, voice from public.users where id = p_from
  on conflict (id) do nothing;
  update public.conversations set user_id = p_to where user_id = p_from;
  update public.turns set user_id = p_to where user_id = p_from;
  insert into public.daily_usage as u (user_id, day, turns)
    select p_to, day, turns from public.daily_usage where user_id = p_from
    on conflict (user_id, day) do update set turns = u.turns + excluded.turns;
  -- Both summaries are partly stale now. Reset the date so the next rewrite reads every note again.
  update public.memory set updated_at = '-infinity' where user_id = p_to;
end $$;

revoke all on all tables in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
grant all on all tables in schema public to service_role;
grant execute on all functions in schema public to service_role;

insert into storage.buckets (id, name, public, file_size_limit) values ('clips', 'clips', false, 5242880);
