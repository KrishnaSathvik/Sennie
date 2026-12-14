-- A recording can finish uploading after its row is gone: let go of on the way, or the account deleted meanwhile.
-- The daily cleanup goes by rows, so without this it would never find such a file.
create function public.lost_files(p_before timestamptz)
returns table (path text) language sql stable security definer set search_path = '' as $$
  select o.name from storage.objects o
  where o.bucket_id = 'clips' and o.created_at < p_before
    and not exists (select 1 from public.media_assets m where m.path = o.name)
    and not exists (select 1 from public.creations c where c.path = o.name)
  limit 100;
$$;
revoke all on function public.lost_files(timestamptz) from public, anon, authenticated;
grant execute on function public.lost_files(timestamptz) to service_role;
