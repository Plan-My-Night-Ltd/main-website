import { encodeAnswers, type Answers } from "@/lib/plan/answers";
import { searchKey } from "@/lib/plan/describe";
import { serviceSupabase } from "@/lib/supabase/service";

/**
 * The guest's saved night follows a change made in the chat rather than a second copy
 * appearing in My nights (D-48). If they'd already saved a night with the new answers,
 * that one stays and the old row goes. Server only.
 */
export async function moveSavedNight(userId: string, from: Answers, to: Answers): Promise<void> {
  const db = serviceSupabase();
  const fromKey = searchKey(from);
  const toKey = searchKey(to);
  if (!db || !userId || fromKey === toKey) return;
  const { data: existing } = await db.from("saved_plans").select("id").eq("user_id", userId).eq("search_key", toKey).maybeSingle();
  if (existing) {
    await db.from("saved_plans").delete().eq("user_id", userId).eq("search_key", fromKey);
    return;
  }
  const { error } = await db
    .from("saved_plans")
    .update({
      search_key: toKey,
      plan_key: encodeAnswers(to),
      answers: to,
      night_date: to.date,
      area: to.area,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId)
    .eq("search_key", fromKey);
  if (error) console.error("[plan] couldn't move the saved night", error.message);
}
