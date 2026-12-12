"use server";

import { cachedCuration, curateNight, curationPending } from "@/lib/ai/curate";
import { decodeAnswers, type Stop } from "@/lib/plan/answers";
import { searchKey } from "@/lib/plan/describe";
import { isSharedLink, sharePath } from "@/lib/plan/share";
import { authConfigured } from "@/lib/supabase/env";
import { serverSupabase } from "@/lib/supabase/server";

// How long sign-in (or "Show my night") waits for Claude before moving on. If Claude
// is slower, the plan opens with the scored picks and swaps Claude's in when they land
// (CurationWatcher). Claude itself takes about 3 to 4.5 seconds.
const prepareWaitMs = 3500;

/**
 * Curates the night for a plan id the moment the person is signed in, so the plan
 * page opens with Claude's picks already stored. Does nothing for signed-out guests:
 * AI only ever runs for an account.
 */
export async function prepareNight(planKey: string): Promise<boolean> {
  const answers = decodeAnswers(planKey);
  if (!answers) return false;
  const supabase = await serverSupabase();
  const user = supabase ? (await supabase.auth.getUser()).data.user : null;
  if (!user) return false;
  return Boolean(await curateNight(user.id, answers, prepareWaitMs));
}

export type BookingInput = { venueSlug: string; nightDate: string; stop: Stop; partySize: number; planKey: string };

const stops: Stop[] = ["dinner", "drinks", "club"];

/**
 * Marks (or unmarks) a venue as booked for a night. Returns whether it worked.
 * Nothing is revalidated: that would re-render the plan page around the guest (spec
 * 12.2). My nights reads bookings fresh each time it opens.
 */
export async function setBooked(input: BookingInput, booked: boolean): Promise<boolean> {
  const supabase = await serverSupabase();
  if (!supabase) return false;
  const { data } = await supabase.auth.getUser();
  if (!data.user) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.nightDate) || !input.venueSlug || !stops.includes(input.stop)) return false;

  // Row level security limits both of these to the signed-in person's own bookings.
  const { error } = booked
    ? await supabase.from("bookings").upsert(
        {
          user_id: data.user.id,
          venue_slug: input.venueSlug,
          night_date: input.nightDate,
          stop: input.stop,
          party_size: Math.min(Math.max(Math.round(input.partySize) || 1, 1), 50),
          plan_key: input.planKey,
        },
        { onConflict: "user_id,venue_slug,night_date" },
      )
    : await supabase.from("bookings").delete().eq("venue_slug", input.venueSlug).eq("night_date", input.nightDate);

  return !error;
}

/**
 * "Confirm my night" (spec 12.6), or undo it with confirmed = false. The plan page
 * opens on the confirmed view while the plan in the address is the one confirmed.
 * Needs supabase/migrations/20261212000000_confirmed_nights.sql.
 */
export async function confirmNight(planKey: string, confirmed: boolean): Promise<boolean> {
  const answers = decodeAnswers(planKey);
  if (!answers) return false;
  const supabase = await serverSupabase();
  const user = supabase ? (await supabase.auth.getUser()).data.user : null;
  if (!supabase || !user) return false;
  const now = new Date().toISOString();
  // The same row SavePlan keeps (one per search), made here if it isn't there yet.
  const { error } = await supabase.from("saved_plans").upsert(
    {
      user_id: user.id,
      search_key: searchKey(answers),
      plan_key: planKey,
      answers,
      night_date: answers.date,
      area: answers.area,
      updated_at: now,
      confirmed_key: confirmed ? planKey : null,
      confirmed_at: confirmed ? now : null,
    },
    { onConflict: "user_id,search_key" },
  );
  if (error) console.error("[plan] confirm failed", error.message);
  return !error;
}

/** For the plan page while Claude is still choosing: "done" once its picks are stored. */
export async function curationStatus(planKey: string): Promise<"done" | "pending" | "none"> {
  const answers = decodeAnswers(planKey);
  if (!answers) return "none";
  const supabase = await serverSupabase();
  const user = supabase ? (await supabase.auth.getUser()).data.user : null;
  if (!user) return "none";
  if (await cachedCuration(user.id, answers)) return "done";
  return (await curationPending(user.id, answers)) ? "pending" : "none";
}

/**
 * The signed share link for a plan after the guest swiped to other venues. Only for
 * someone who can see the plan they swiped from (signed in, or on a valid shared link),
 * and only for the same search with different venues, so it can't sign any plan.
 */
export async function sharePathFor(planKey: string, fromKey: string, fromToken?: string): Promise<string | null> {
  const next = decodeAnswers(planKey);
  const from = decodeAnswers(fromKey);
  if (!next || !from || searchKey(next) !== searchKey(from)) return null;
  if (authConfigured && !isSharedLink(fromKey, fromToken)) {
    const supabase = await serverSupabase();
    const user = supabase ? (await supabase.auth.getUser()).data.user : null;
    if (!user) return null;
  }
  return sharePath(planKey);
}
