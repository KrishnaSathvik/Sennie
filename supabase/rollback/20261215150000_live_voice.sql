-- Undoes 20261215150000_live_voice.sql. Nothing that is kept is changed.
begin;
drop function public.save_said(uuid, jsonb);
delete from supabase_migrations.schema_migrations where version = '20261215150000';
commit;
