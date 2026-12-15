-- Which recordings, videos and photos from earlier in a talk a reply looked at once more.
alter table public.turns add column looked uuid[] not null default '{}';
