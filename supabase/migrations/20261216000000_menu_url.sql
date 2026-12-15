-- The venue pop-up's Menu button (spec 13.4, deliverable D-43). Filled by the monthly
-- import (scripts/import-venues.mts) from Foursquare's `menu` field, which comes with
-- the same Premium call as Instagram, so it costs nothing extra. Taps on it are counted
-- like the other buttons.

alter table venues add column if not exists menu_url text;

alter table outbound_clicks drop constraint if exists outbound_clicks_kind_check;
alter table outbound_clicks
  add constraint outbound_clicks_kind_check check (kind in ('book', 'website', 'maps', 'instagram', 'menu'));
