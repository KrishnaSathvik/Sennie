-- Roll back the app and the worker first. Nothing waiting in the queue is lost.
drop function if exists public.hold_job(bigint, integer, integer);
drop function if exists public.jobs_ready();
drop function if exists public.recover_runs();
drop index if exists public.analysis_runs_unfinished;
drop function if exists public.finish_job(bigint, integer);
create function public.finish_job(p_id bigint)
returns boolean language sql security definer set search_path = '' as $$ select pgmq.delete('media', p_id); $$;
create or replace function public.queue_run(p_run uuid)
returns void language sql security definer set search_path = '' as $$
  select pgmq.send('media', jsonb_build_object('run', p_run));
$$;
revoke execute on function public.finish_job(bigint), public.queue_run(uuid) from public, anon, authenticated;
grant execute on function public.finish_job(bigint), public.queue_run(uuid) to service_role;
