-- AI recommendations. Three parts:
--
-- 1. Venue tags written by Claude (scripts/tag-venues.mts) for what Foursquare
--    doesn't say outright: a bar on the 12th floor probably has views, a basement
--    speakeasy is a hidden gem, a supper club with a DJ is good for dancing.
--    They sit beside the hand-set and rule-inferred tags and never overwrite them.
-- 2. plan_curations: Claude's picks for one person's search, so each search is
--    curated once and every later visit (and the sign-up redirect) is instant.
-- 3. ai_usage: one row per AI call, for the daily per-person caps and to see spend.
--
-- Both tables are written server-side with the service role key only. No policies,
-- so the browser can't read or write them.

alter table venues
  add column ai_tags text[] not null default '{}',
  add column ai_music_tags text[] not null default '{}',
  add column ai_setting text check (ai_setting in ('rooftop', 'upper-floor', 'ground', 'basement', 'unknown')),
  add column ai_summary text,
  add column ai_tagged_at timestamptz;

create index venues_ai_untagged_idx on venues (id) where published and ai_tagged_at is null;

create table plan_curations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  search_key text not null,
  answers jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  -- { picks: {stop: slug}, alternatives: {stop: [slug]}, reasons: {slug: text}, intro, extra }
  result jsonb,
  model text,
  input_tokens integer,
  output_tokens integer,
  latency_ms integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, search_key)
);

create index plan_curations_recent_idx on plan_curations (created_at desc);
create index plan_curations_search_idx on plan_curations (search_key, updated_at desc) where status = 'done';

create table ai_usage (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('curate', 'chat')),
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  created_at timestamptz not null default now()
);

create index ai_usage_user_recent_idx on ai_usage (user_id, kind, created_at desc);

alter table plan_curations enable row level security;
alter table ai_usage enable row level security;

-- The shortlist now also scores Claude's tags and the cuisine asked for. Cuisine is
-- a strong boost rather than a filter, so a niche cuisine still returns a full list.
drop function plan_candidates(venue_type, int, int, text[], text, double precision, double precision, double precision, text[], int);

create function plan_candidates(
  p_type venue_type,
  p_weekday int,
  p_budget int,
  p_vibes text[] default '{}',
  p_music text default null,
  p_lat double precision default null,
  p_lng double precision default null,
  p_radius_km double precision default null,
  p_area_slugs text[] default null,
  p_limit int default 150,
  p_cuisine text default null -- a case-insensitive regex, e.g. 'japanese|sushi|ramen'
) returns setof venues
language sql stable
set search_path = ''
as $$
  select v.*
  from public.venues v
  cross join lateral (
    select case when p_lat is null then 0 else
      2 * 6371 * asin(sqrt(
        power(sin(radians(v.lat - p_lat) / 2), 2)
        + cos(radians(p_lat)) * cos(radians(v.lat)) * power(sin(radians(v.lng - p_lng) / 2), 2)
      )) end as km
  ) d
  where v.published
    and v.type = p_type
    and exists (select 1 from public.venue_hours h where h.venue_id = v.id and h.weekday = p_weekday)
    and (v.price_band is null or abs(v.price_band - p_budget) <= 1)
    and (p_area_slugs is null or v.area_slug = any (p_area_slugs))
    and (p_radius_km is null or d.km <= p_radius_km)
  order by
    (case when v.verified then 2 else 0 end)
    + 3 * cardinality(array(select unnest(v.vibe_tags || v.auto_vibe_tags || v.ai_tags) intersect select unnest(p_vibes)))
    + (case when p_music is not null and p_music = any (v.music_tags || v.auto_music_tags || v.ai_music_tags) then 4 else 0 end)
    + (case when p_cuisine is not null
             and (coalesce(v.cuisine, '') ~* p_cuisine or array_to_string(v.fsq_categories, ' ') ~* p_cuisine)
           then 6 else 0 end)
    + (case when v.price_band = p_budget then 3 else 0 end)
    + coalesce(v.rating, 6) / 2
    - d.km desc,
    v.name
  limit p_limit;
$$;
