-- Claude's estimate of a venue's price level, for venues Foursquare has no price
-- for (many rooftop and hotel bars). Written by scripts/tag-venues.mts; the app
-- uses price_band first and falls back to this.
--
-- plan_candidates also becomes strict on budget: the guest's level or one below,
-- never above (it used to allow one above).

alter table venues
  add column ai_price_band smallint check (ai_price_band between 1 and 4);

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
  where v.published
    and v.type = p_type
    and exists (select 1 from public.venue_hours h where h.venue_id = v.id and h.weekday = p_weekday)
    and (p.band is null or p.band between p_budget - 1 and p_budget)
    and (p_area_slugs is null or v.area_slug = any (p_area_slugs))
    and (p_radius_km is null or d.km <= p_radius_km)
  order by
    (case when v.verified then 2 else 0 end)
    + 3 * cardinality(array(select unnest(v.vibe_tags || v.auto_vibe_tags || v.ai_tags) intersect select unnest(p_vibes)))
    + (case when p_music is not null and p_music = any (v.music_tags || v.auto_music_tags || v.ai_music_tags) then 4 else 0 end)
    + (case when p_cuisine is not null
             and (coalesce(v.cuisine, '') ~* p_cuisine or array_to_string(v.fsq_categories, ' ') ~* p_cuisine)
           then 6 else 0 end)
    + (case when p.band = p_budget then 3 when p.band is null then -3 else 0 end)
    + coalesce(v.rating, 6) / 2
    - d.km desc,
    v.name
  limit p_limit;
$$;
