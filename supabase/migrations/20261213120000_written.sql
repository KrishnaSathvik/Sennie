-- What goes on the screen beside a spoken reply: steps, and numbers that were really measured.
alter table public.turns add column written jsonb;
-- How many words of the reply were played before they cut in. Null when they heard all of it.
alter table public.turns add column heard_words integer check (heard_words >= 0);
