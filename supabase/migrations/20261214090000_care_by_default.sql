-- Nothing is measured unless a number serves what someone was doing, and a talk about danger or something
-- painful or private stays a talk: not in Patterns, not remembered, not compared. Undo: supabase/rollback.
alter table public.turns
  -- What kind of danger, so that the right help is shown. Null for nearly every talk.
  add column danger text check (danger in ('self', 'abuse', 'others', 'medical')),
  -- Only when they said where they are, or their phone's time zone says so. For the right numbers.
  add column country text check (country ~ '^[A-Z]{2}$'),
  add column sensitive boolean not null default false;
alter table public.activities add column measure boolean not null default false;

-- What was kept before this rule.
update public.turns set danger = 'self', sensitive = true where crisis;
update public.activities a set excluded = true from public.turns t where t.id = a.turn_id and t.crisis;
update public.activities set measure = true
  where not excluded and kind in ('speaking_practice', 'interview_practice', 'language_learning', 'singing', 'instrument_practice', 'music_creation');
delete from public.measurements m using public.activities a where a.id = m.activity_id and not a.measure;
delete from public.analysis_runs r where not exists (select 1 from public.activities a where a.media_id = r.media_id and a.measure);

create or replace function public.save_turn(p jsonb)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  v_user uuid := (p -> 'turn' ->> 'user_id')::uuid;
  v_turn uuid := (p -> 'turn' ->> 'id')::uuid;
  v_conversation uuid := (p -> 'turn' ->> 'conversation_id')::uuid;
  v_item jsonb; v_run uuid; v_project uuid; v_target uuid; v_media uuid; v_analysis uuid;
  v_danger boolean := coalesce((p -> 'turn' ->> 'crisis')::boolean, false);
  v_shut boolean;
begin
  -- Holds the claim, so cancelling waits for this or this sees the cancel.
  perform 1 from public.turn_claims where turn_id = v_turn and user_id = v_user and not cancelled for update;
  if not found then return false; end if;

  insert into public.conversations (id, user_id) values (v_conversation, v_user) on conflict (id) do nothing;
  if not exists (select 1 from public.conversations where id = v_conversation and user_id = v_user) then
    raise exception 'conversation belongs to someone else';
  end if;
  -- What follows danger in the same talk is about it too, even when it no longer sounds like it.
  v_shut := v_danger or coalesce((p -> 'turn' ->> 'sensitive')::boolean, false)
    or exists (select 1 from public.turns where conversation_id = v_conversation and crisis);
  insert into public.turns (id, conversation_id, user_id, local_day, local_hour, seconds, request_text, transcript, reply, delivery, crisis, danger, country, sensitive)
    select id, conversation_id, user_id, local_day, local_hour, seconds, request_text, transcript, reply, delivery, v_danger, danger, country, v_shut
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
    insert into public.activities (user_id, turn_id, media_id, kind, label, title, language, start_ms, end_ms, project_id, target_id, excluded, measure)
      values (v_user, v_turn, v_media, v_item ->> 'kind', v_item ->> 'label', v_item ->> 'title', v_item ->> 'language',
        (v_item ->> 'start_ms')::integer, (v_item ->> 'end_ms')::integer, v_project, v_target, v_shut,
        not v_shut and coalesce((v_item ->> 'measure')::boolean, false));
  end loop;

  insert into public.observations (user_id, turn_id, media_id, description, start_ms, end_ms, uncertainty)
    select v_user, v_turn, o.media_id, o.description, o.start_ms, o.end_ms, o.uncertainty
    from jsonb_to_recordset(p -> 'observations') as o (media_id uuid, description text, start_ms integer, end_ms integer, uncertainty text);
  insert into public.turn_topics (turn_id, name)
    select v_turn, value from jsonb_array_elements_text(p -> 'topics') where not v_shut on conflict do nothing;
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

  -- Measuring happens afterwards, in the worker, and only where a number serves what they were doing.
  if not v_shut and (select insights_enabled from public.users where id = v_user) then
    for v_media in select id from public.media_assets m where m.turn_id = v_turn and m.kind in ('audio', 'video')
      and exists (select 1 from public.activities a where a.media_id = m.id and a.measure) loop
      insert into public.analysis_runs (user_id, turn_id, media_id) values (v_user, v_turn, v_media) returning id into v_analysis;
      perform pgmq.send('media', jsonb_build_object('run', v_analysis));
    end loop;
  end if;
  return true;
end $$;
