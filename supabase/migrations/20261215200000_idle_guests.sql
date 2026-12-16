-- People without an account who have not been here since p_before, longest away first. The daily cleanup deletes them.
-- Opening Sennie renews the session, so a visit counts even when nothing is sent. Anyone with an email or phone is never listed.
create function public.idle_guests(p_before timestamptz, p_user uuid default null)
returns table (id uuid) language sql stable security definer set search_path = '' as $$
  select g.id from (
    select u.id, greatest(
      u.created_at, u.last_sign_in_at,
      (select max(greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'utc')) from auth.sessions s where s.user_id = u.id),
      (select max(t.created_at) from public.turns t where t.user_id = u.id)
    ) as seen
    from auth.users u
    where u.is_anonymous and coalesce(u.email, '') = '' and coalesce(u.phone, '') = '' and u.created_at < p_before and (p_user is null or u.id = p_user)
  ) g
  where g.seen < p_before order by g.seen limit 200;
$$;
revoke all on function public.idle_guests(timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.idle_guests(timestamptz, uuid) to service_role;
