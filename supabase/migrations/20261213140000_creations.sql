-- Things Sennie makes inside a talk: music to play, quizzes, graphs, pictures, files.

-- What is still to be made for this turn, in Sennie's own words. Null once it is made, or when there is nothing to make.
alter table public.turns add column making text;

create table public.creations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  turn_id uuid not null references public.turns (id) on delete cascade,
  position smallint not null default 0,
  -- The first version of the same thing. Not a reference, so deleting the first talk leaves later versions alone.
  root uuid not null,
  version smallint not null default 1,
  block jsonb not null,
  -- How they left it: speed, ticked steps, answers. Never read as anything Sennie measured.
  state jsonb not null default '{}',
  path text unique,
  mime text,
  -- Made is created_at. These say whether it was ever touched, and whether they got to the end.
  used_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);
create index creations_turn on public.creations (turn_id);
create index creations_user on public.creations (user_id, created_at desc);

-- A recording they made of an exercise, held against its notes.
create table public.creation_tries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users (id) on delete cascade,
  creation_id uuid not null references public.creations (id) on delete cascade,
  turn_id uuid references public.turns (id) on delete cascade,
  -- Part of the notes that matched, 0 to 100.
  right_notes real not null check (right_notes between 0 and 100),
  timing_ms real,
  created_at timestamptz not null default now()
);
create index creation_tries_creation on public.creation_tries (creation_id);
create index creation_tries_user on public.creation_tries (user_id, created_at desc);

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
    'feedback', 'usage_ledger', 'consent_records', 'creations', 'creation_tries'] loop
    execute format('update public.%I set user_id = $1 where user_id = $2', v_table) using p_to, p_from;
  end loop;
  insert into public.daily_usage as u (user_id, day, turns, micro_usd)
    select p_to, day, turns, micro_usd from public.daily_usage where user_id = p_from
    on conflict (user_id, day) do update set turns = u.turns + excluded.turns, micro_usd = u.micro_usd + excluded.micro_usd;
end $$;

alter table public.creations enable row level security;
alter table public.creation_tries enable row level security;
revoke all on public.creations, public.creation_tries from anon, authenticated;
grant all on public.creations, public.creation_tries to service_role;
revoke execute on function public.merge_user(uuid, uuid) from public, anon, authenticated;
grant execute on function public.merge_user(uuid, uuid) to service_role;

-- Files Sennie makes live beside the recordings, in the same private bucket.
update storage.buckets set allowed_mime_types = array['audio/mp4', 'audio/webm', 'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/midi',
  'video/mp4', 'video/webm', 'video/quicktime', 'image/jpeg', 'image/png', 'image/webp',
  'application/pdf', 'text/csv', 'text/plain', 'text/markdown', 'text/calendar',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']
  where id = 'clips';
