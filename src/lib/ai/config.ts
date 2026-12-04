import Anthropic from "@anthropic-ai/sdk";
import { serviceSupabase } from "@/lib/supabase/service";

// Claude, server-side only. Nothing here runs for signed-out guests: every caller
// checks for a signed-in user first, and the daily caps below bound what one
// account can spend.
//
// Models (override with env vars without a code change):
// - Curation (picking the night's venues): Claude Haiku 5.5. It has to finish in a
//   couple of seconds during sign-up, and the job is choosing from ~50 described
//   venues, which Haiku does well at about a tenth of a penny a plan.
// - Chat: Claude Opus 5.5 at low effort. It reasons over the guest's request, calls
//   tools to search and rebuild the plan, and answers questions, where the strongest
//   model gives noticeably better answers. Set AI_CHAT_MODEL=claude-sonnet-5-5 to
//   halve chat cost if quality holds up.
// - Venue tagging (scripts/tag-venues.mts): Claude Opus 5.5 through the Batch API,
//   offline and at half price.

export const curateModel = process.env.AI_CURATE_MODEL || "claude-haiku-5-5";
export const chatModel = process.env.AI_CHAT_MODEL || "claude-opus-5-5";

// Per account, per rolling 24 hours.
export const dailyCap = { curate: 30, chat: 40 } as const;

export const aiConfigured = Boolean(process.env.ANTHROPIC_API_KEY);

let client: Anthropic | null = null;

/** Null when ANTHROPIC_API_KEY isn't set; callers then fall back to the scored plan. */
export function anthropic(): Anthropic | null {
  if (!aiConfigured) return null;
  // Retries would blow the couple-of-seconds budget; callers fall back instead.
  client ??= new Anthropic({ maxRetries: 1 });
  return client;
}

/** Models that take the server-side refusal fallback (Haiku has none). */
export function supportsFallbacks(model: string): boolean {
  return /^claude-(opus-5|sonnet-5-5|fable-5)/.test(model);
}

export async function underDailyCap(userId: string, kind: keyof typeof dailyCap): Promise<boolean> {
  const db = serviceSupabase();
  if (!db) return false;
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const { count, error } = await db
    .from("ai_usage")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("kind", kind)
    .gte("created_at", since);
  if (error) {
    console.error("[ai] usage check failed", error.message);
    return false;
  }
  return (count ?? 0) < dailyCap[kind];
}

export async function recordUsage(
  userId: string,
  kind: keyof typeof dailyCap,
  model: string,
  usage: { input_tokens?: number | null; output_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null },
): Promise<void> {
  const db = serviceSupabase();
  if (!db) return;
  const input = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
  const { error } = await db
    .from("ai_usage")
    .insert({ user_id: userId, kind, model, input_tokens: input, output_tokens: usage.output_tokens ?? 0 });
  if (error) console.error("[ai] usage record failed", error.message);
}
