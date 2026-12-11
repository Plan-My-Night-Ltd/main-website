-- Two more things to count on the plan page: "View the whole route" taps, and use of
-- the chat (opened, and messages sent), to see whether guests find it.
alter table plan_events drop constraint plan_events_kind_check;
alter table plan_events
  add constraint plan_events_kind_check check (
    kind in (
      'share', 'shared_open', 'join_tap', 'signup_from_share', 'calendar_add', 'form_step',
      'card_shown', 'card_tap', 'route_open', 'chat_open', 'chat_send'
    )
  );
