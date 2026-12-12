import { aiConfigured, anthropic, dailyCap, underDailyCap } from "@/lib/ai/config";
import { runChat, type ChatEvent, type ChatTurn } from "@/lib/ai/chat";
import { decodeAnswers } from "@/lib/plan/answers";
import { serverSupabase } from "@/lib/supabase/server";

// The plan page's chat. Signed-in people only, capped per day (src/lib/ai/config.ts).
// Streams newline-delimited JSON events: text as it's written, status while tools
// run, and "plan" with the new plan id when the chat changes the night.

export const maxDuration = 60;

const maxMessageChars = 1000;
const maxHistory = 16;

export async function POST(request: Request) {
  const supabase = await serverSupabase();
  const user = supabase ? (await supabase.auth.getUser()).data.user : null;
  if (!supabase || !user) return Response.json({ error: "Sign in to chat about your night." }, { status: 401 });
  const client = anthropic();
  if (!client || !aiConfigured) return Response.json({ error: "The chat isn't switched on yet." }, { status: 503 });

  const body = (await request.json().catch(() => null)) as { planKey?: unknown; messages?: unknown } | null;
  const planKey = typeof body?.planKey === "string" ? body.planKey : "";
  const answers = decodeAnswers(planKey);
  const history = (Array.isArray(body?.messages) ? body.messages : [])
    .filter(
      (m): m is ChatTurn =>
        m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim() !== "",
    )
    .slice(-maxHistory)
    .map((m) => ({ role: m.role, content: m.content.slice(0, maxMessageChars) }));
  // The conversation has to start with the guest and end with their new message.
  while (history.length && history[0].role !== "user") history.shift();
  if (!answers || history.length === 0 || history[history.length - 1].role !== "user") {
    return Response.json({ error: "Nothing to answer." }, { status: 400 });
  }
  if (!(await underDailyCap(user.id, "chat"))) {
    return Response.json(
      { error: `You've reached today's limit of ${dailyCap.chat} messages. It resets over the next 24 hours.` },
      { status: 429 },
    );
  }

  // Stops they've booked: Claude keeps them, and the page asks before one is replaced.
  const { data: bookings } = await supabase
    .from("bookings")
    .select("venue_slug")
    .eq("night_date", answers.date)
    .returns<{ venue_slug: string }[]>();
  const booked = new Set((bookings ?? []).map((b) => b.venue_slug));

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: ChatEvent) => controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
      try {
        await runChat(client, user.id, planKey, answers, history, send, booked);
        send({ t: "done" });
      } catch (err) {
        console.error("[chat] failed", err);
        send({ t: "error", v: "Something went wrong on our side. Try again in a moment." });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
  });
}
