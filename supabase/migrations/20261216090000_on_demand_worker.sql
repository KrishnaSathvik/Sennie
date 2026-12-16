-- The worker can sleep until there is something to measure. Whoever queues a recording wakes it, and a check every
-- few minutes wakes it for whatever is left. The queue stays the same: what is in it survives the worker, the app and a deploy.

-- Only whoever read a job last may hold on to it or finish it. A worker that was too slow finds out here that another has it now.
create function public.hold_job(p_id bigint, p_read integer, p_seconds integer)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  update pgmq.q_media set vt = clock_timestamp() + make_interval(secs => p_seconds) where msg_id = p_id and read_ct = p_read;
  return found;
end $$;

drop function public.finish_job(bigint);
-- Without p_read it finishes the job whoever has it, as the worker from before this did.
create function public.finish_job(p_id bigint, p_read integer default null)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  delete from pgmq.q_media where msg_id = p_id and (p_read is null or read_ct = p_read);
  return found;
end $$;

-- How many jobs could be read right now. Those being worked on, or waiting for their next try, are not counted.
create function public.jobs_ready()
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::integer from pgmq.q_media where vt <= clock_timestamp();
$$;

-- One that nobody has begun is enough.
create or replace function public.queue_run(p_run uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('queue_run'));
  if exists (select 1 from pgmq.q_media where message ->> 'run' = p_run::text and read_ct = 0) then return; end if;
  perform pgmq.send('media', jsonb_build_object('run', p_run));
end $$;

-- A run that says it is waiting or running, with no job left to ever finish it, goes back in the queue.
create function public.recover_runs()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_run uuid;
  v_count integer := 0;
begin
  perform pg_advisory_xact_lock(hashtext('queue_run'));
  for v_run in
    select r.id from public.analysis_runs r
    where r.status in ('queued', 'running') and not exists (select 1 from pgmq.q_media q where q.message ->> 'run' = r.id::text)
    order by r.created_at limit 100
  loop
    perform pgmq.send('media', jsonb_build_object('run', v_run));
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;
create index analysis_runs_unfinished on public.analysis_runs (created_at) where status in ('queued', 'running');

revoke execute on function public.hold_job(bigint, integer, integer), public.finish_job(bigint, integer), public.jobs_ready(), public.queue_run(uuid), public.recover_runs() from public, anon, authenticated;
grant execute on function public.hold_job(bigint, integer, integer), public.finish_job(bigint, integer), public.jobs_ready(), public.queue_run(uuid), public.recover_runs() to service_role;
