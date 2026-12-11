// Sharing, calendar, route, chat and form events for the Control Center (see the plan_events
// migration). Browser side: sent with sendBeacon, so nobody waits on it.

export const eventKinds = [
  "share",
  "shared_open",
  "join_tap",
  "signup_from_share",
  "calendar_add",
  "form_step",
  "card_shown",
  "card_tap",
  "route_open",
  "chat_open",
  "chat_send",
] as const;

export type EventKind = (typeof eventKinds)[number];
export type EventMeta = { step?: string; provider?: string; card?: string };

/** Logs an event from the browser. Never throws, never waits. */
export function logEvent(kind: EventKind, planKey?: string, meta: EventMeta = {}): void {
  try {
    const body = new Blob([JSON.stringify({ kind, planKey, meta })], { type: "application/json" });
    if (!navigator.sendBeacon?.("/api/event", body)) {
      fetch("/api/event", { method: "POST", body, keepalive: true }).catch(() => {});
    }
  } catch {}
}
