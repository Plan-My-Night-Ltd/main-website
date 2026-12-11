-- The venue pop-up on the plan (spec 8.3) links to each venue's Instagram. Taps on it
-- are counted with the other outbound clicks, as their own kind.
alter table outbound_clicks drop constraint outbound_clicks_kind_check;
alter table outbound_clicks
  add constraint outbound_clicks_kind_check check (kind in ('book', 'website', 'maps', 'instagram'));
