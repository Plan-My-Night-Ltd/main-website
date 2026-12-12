-- "Confirm my night" (spec 12.6). The plan the guest confirmed, so the plan page opens
-- on the confirmed view. "Make changes" clears it. A different plan_key (a swap, or a
-- change through the chat) isn't the confirmed one, so that shows the normal plan.
-- Row level security already lets people update their own saved_plans rows.
alter table saved_plans
  add column confirmed_key text,
  add column confirmed_at timestamptz;
