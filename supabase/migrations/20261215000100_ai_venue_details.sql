-- What Claude's tagging judges about each venue beyond vibe tags, for the answers
-- in spec 7.5 (docs/recommendations/LEARNINGS.md, L-004). Written by
-- scripts/tag-venues.mts; a batch collected before this is applied can be collected
-- again for free with --batch to fill these in.
--
-- plan_candidates also stops adding the keyword tags (auto_vibe_tags,
-- auto_music_tags) once Claude has tagged a venue: Claude's tags replace them, so a
-- wrong keyword tag ("glamorous" on a pub) no longer survives. Hand tags still count,
-- and a hand tag written "-glamorous" blocks that tag (the app applies the block).

alter table venues
  add column ai_cuisine text,              -- one of the form's cuisine values, 'other', or null for bars
  add column ai_chain boolean,             -- one of several sites under one name, or a pub company's branded estate
  add column ai_solo_friendly boolean,     -- bar or counter seating someone on their own would be comfortable at
  add column ai_celebration boolean,       -- suits a birthday or a special occasion
  add column ai_energy text check (ai_energy in ('chilled', 'buzzy', 'dancing')),
  add column ai_max_group smallint check (ai_max_group between 1 and 100), -- largest group that can sit together
  add column ai_bookings text check (ai_bookings in ('bookable', 'walk-in', 'unknown'));

create or replace function plan_candidates(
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
  cross join lateral (select coalesce(v.price_band, v.ai_price_band) as band) p
  cross join lateral (
    select
      v.vibe_tags || case when v.ai_tagged_at is null then v.auto_vibe_tags else v.ai_tags end as vibes,
      v.music_tags || case when v.ai_tagged_at is null then v.auto_music_tags else v.ai_music_tags end as music
  ) t
  where v.published
    and v.type = p_type
    and exists (select 1 from public.venue_hours h where h.venue_id = v.id and h.weekday = p_weekday)
    and (p.band is null or p.band between p_budget - 1 and p_budget)
    and (p_area_slugs is null or v.area_slug = any (p_area_slugs))
    and (p_radius_km is null or d.km <= p_radius_km)
  order by
    (case when v.verified then 2 else 0 end)
    + 3 * cardinality(array(select unnest(t.vibes) intersect select unnest(p_vibes)))
    + (case when p_music is not null and p_music = any (t.music) then 4 else 0 end)
    + (case when p_cuisine is not null
             and (coalesce(v.cuisine, '') ~* p_cuisine
                  or replace(coalesce(v.ai_cuisine, ''), '-', ' ') ~* p_cuisine -- 'middle-eastern' vs 'middle eastern'
                  or array_to_string(v.fsq_categories, ' ') ~* p_cuisine)
           then 6 else 0 end)
    + (case when p.band = p_budget then 3 when p.band is null then -3 else 0 end)
    + coalesce(v.rating, 6) / 2
    - d.km desc,
    v.name
  limit p_limit;
$$;
