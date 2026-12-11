-- Favourites (spec 8.6): a heart on each venue, on the plan's tiles and the venue
-- pop-up, saves it to the person's list. A saved list only for now: it doesn't change
-- future plans.
create table favourites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  venue_slug text not null references venues (slug) on update cascade on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, venue_slug)
);

create index favourites_user_recent_idx on favourites (user_id, created_at desc);

alter table favourites enable row level security;

create policy "People read their own favourites" on favourites for select using ((select auth.uid()) = user_id);
create policy "People add their own favourites" on favourites for insert with check ((select auth.uid()) = user_id);
create policy "People delete their own favourites" on favourites for delete using ((select auth.uid()) = user_id);
