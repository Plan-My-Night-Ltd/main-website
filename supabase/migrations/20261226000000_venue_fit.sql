-- Claude's 0 to 3 score for each venue against every answer in the form
-- (scripts/score-venues.mts), on trial beside the live tags. Kept in its own table so
-- nothing the site reads changes: row level security is on with no policies, so only
-- the service role can see it. Load it with `npm run score:venues -- --save`.
create table venue_fit (
  venue_id uuid primary key references venues (id) on delete cascade,
  fit jsonb not null,
  model text not null,
  scored_at timestamptz not null default now()
);

alter table venue_fit enable row level security;
