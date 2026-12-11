import { eventKinds, type EventKind } from "@/lib/events";
import { serverSupabase } from "@/lib/supabase/server";

// Logs a sharing, calendar or form event (lib/events.ts). The answer is always empty.
// Signed-in people are logged as themselves; row level security stops anyone logging
// an event as someone else. Only known kinds and short, known meta fields are kept.

const metaKeys = ["step", "provider", "card"] as const;

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return new Response(null, { status: 400 });
  }
  const kind = eventKinds.includes(body.kind as EventKind) ? (body.kind as EventKind) : null;
  // Accounts made from a share are recorded by the plan page itself, never from the browser.
  if (!kind || kind === "signup_from_share") return new Response(null, { status: 400 });

  const raw = body.meta && typeof body.meta === "object" ? (body.meta as Record<string, unknown>) : {};
  const meta = Object.fromEntries(
    metaKeys.flatMap((k) => (typeof raw[k] === "string" && /^[a-z-]{1,24}$/.test(raw[k] as string) ? [[k, raw[k]]] : [])),
  );
  const planKey = typeof body.planKey === "string" ? body.planKey.slice(0, 2000) : null;

  const supabase = await serverSupabase();
  if (!supabase) return new Response(null, { status: 204 });
  const user = (await supabase.auth.getUser()).data.user;
  await supabase.from("plan_events").insert({ kind, plan_key: planKey, meta, user_id: user?.id ?? null });
  return new Response(null, { status: 204 });
}
