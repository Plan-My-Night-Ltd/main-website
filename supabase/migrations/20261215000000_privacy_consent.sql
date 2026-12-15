-- Sign-up consent (UK GDPR accountability): when each person ticked "I'm 18 or over
-- and I've read the privacy policy". Email sign-ups send privacy_accepted in their
-- sign-up metadata and the trigger below stamps it; Google and Apple sign-ups are
-- stamped by /auth/callback when they come back with ?consent=1. Accounts made
-- before this migration stay null.
--
-- Deleting an account (the account page) deletes the auth user. Everything personal
-- goes with it: profiles, saved_plans, visits, bookings, favourites and
-- plan_curations cascade, and the app deletes the person's enquiries first.
-- outbound_clicks, plan_events and ai_usage keep their rows with user_id set to null,
-- so the counts stay but nothing links back to the person.

alter table profiles add column privacy_accepted_at timestamptz;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name, avatar_url, privacy_accepted_at)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    new.raw_user_meta_data ->> 'avatar_url',
    -- Stamped by the database, never parsed from what the browser sent.
    case when new.raw_user_meta_data ? 'privacy_accepted' then now() end
  );
  return new;
end;
$$;
