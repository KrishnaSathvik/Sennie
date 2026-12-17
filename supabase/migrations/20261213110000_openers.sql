-- What Sennie might ask first next time.
alter table public.turns add column opener text;

-- After a delete: drop talks, projects and pieces nothing points at, and reflections written from what is gone.
create function public.tidy_user(p_user uuid)
returns void language sql security invoker set search_path = '' as $$
  delete from public.conversations c where user_id = p_user and not exists (select 1 from public.turns where conversation_id = c.id);
  delete from public.projects p where user_id = p_user and not exists (select 1 from public.activities where project_id = p.id);
  delete from public.practice_targets t where user_id = p_user and not exists (select 1 from public.activities where target_id = t.id);
  delete from public.insight_snapshots where user_id = p_user;
$$;
revoke execute on function public.tidy_user(uuid) from public, anon, authenticated;
grant execute on function public.tidy_user(uuid) to service_role;
