-- Sharing, calendar and form tracking (spec 9, and the build checks in 4 and 6).
-- One row per event. Like outbound_clicks: anyone can log an event, but only as
-- themselves (signed-out visitors as nobody), and nobody reads them through the API;
-- admin_engagement() below does that for the Control Center.
--
--   share              "Share this plan" tapped
--   shared_open        a shared plan opened by someone who isn't signed in
--   join_tap           "Join this night" tapped
--   signup_from_share  an account made from a shared plan (one per person)
--   calendar_add       "Add to calendar" used (meta.provider: apple, google, outlook)
--   form_step          a form screen shown (meta.step: where, when, who, ...)
--   card_shown         the Upgrade or Save card shown (meta.card: upgrade, save)
--   card_tap           its button tapped
create table plan_events (
  id bigint generated always as identity primary key,
  user_id uuid default auth.uid() references auth.users (id) on delete set null,
  kind text not null check (
    kind in ('share', 'shared_open', 'join_tap', 'signup_from_share', 'calendar_add', 'form_step', 'card_shown', 'card_tap')
  ),
  plan_key text,
  meta jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index plan_events_created_idx on plan_events (created_at desc);
create index plan_events_kind_idx on plan_events (kind, created_at desc);
create unique index plan_events_one_share_signup on plan_events (user_id) where kind = 'signup_from_share';

alter table plan_events enable row level security;

create policy "Anyone logs their own events" on plan_events for insert
  with check (user_id is not distinct from (select auth.uid()));

-- Counts for the Control Center: each event in the period, and how far people get
-- through the form (screens shown, by screen).
create function public.admin_engagement(p_since timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  since timestamptz := coalesce(p_since, '-infinity'::timestamptz);
begin
  perform public.assert_admin();
  return jsonb_build_object(
    'events', coalesce((
      select jsonb_object_agg(kind, n) from (
        select kind, count(*) as n from public.plan_events where created_at >= since group by kind
      ) k
    ), '{}'::jsonb),
    'calendar', coalesce((
      select jsonb_object_agg(provider, n) from (
        select coalesce(meta->>'provider', 'other') as provider, count(*) as n
        from public.plan_events where kind = 'calendar_add' and created_at >= since group by 1
      ) c
    ), '{}'::jsonb),
    'form_steps', coalesce((
      select jsonb_object_agg(step, n) from (
        select meta->>'step' as step, count(*) as n
        from public.plan_events where kind = 'form_step' and created_at >= since and meta ? 'step' group by 1
      ) f
    ), '{}'::jsonb),
    'cards', coalesce((
      select jsonb_object_agg(kind || ':' || card, n) from (
        select kind, coalesce(meta->>'card', 'other') as card, count(*) as n
        from public.plan_events where kind in ('card_shown', 'card_tap') and created_at >= since group by 1, 2
      ) c
    ), '{}'::jsonb)
  );
end;
$$;

revoke execute on function public.admin_engagement(timestamptz) from public, anon, authenticated;
grant execute on function public.admin_engagement(timestamptz) to authenticated;
