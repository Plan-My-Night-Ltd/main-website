-- The venue's phone number, from Foursquare's `tel` field, for places that take bookings
-- but have no booking page or website (D-57). Filled by the monthly import; the app works
-- without it and sends people to the Google Maps listing instead.
alter table venues add column phone text;
