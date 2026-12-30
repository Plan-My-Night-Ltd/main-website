"use server";

import { cachedCuration, curateNight, curationPending } from "@/lib/ai/curate";
import { decodeAnswers, type Stop } from "@/lib/plan/answers";
import { searchKey } from "@/lib/plan/describe";
import { startPassed } from "@/lib/plan/past";
import { moveSavedNight } from "@/lib/plan/saved";
import { isSharedLink, sharePath } from "@/lib/plan/share";
import { authConfigured } from "@/lib/supabase/env";
import { serverSupabase } from "@/lib/supabase/server";
import { serviceSupabase } from "@/lib/supabase/service";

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
  if (!answers || startPassed(answers)) return false; // the page asks for a new time instead (D-51)
  const supabase = await serverSupabase();
  const user = supabase ? (await supabase.auth.getUser()).data.user : null;
  if (!user) return false;
  return Boolean(await curateNight(user.id, answers, prepareWaitMs));
}

export type BookingInput = { venueSlug: string; nightDate: string; stop: Stop; partySize: number; planKey: string };

const stops: Stop[] = ["dinner", "drinks", "club"];

/**
 * Marks (or unmarks) a venue as booked for a night. Returns whether it worked. The plan
 * key carries the time it's booked for, so marking it again with a new key moves it (D-50).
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
  if (!booked) {
    const { error } = await supabase.from("bookings").delete().eq("venue_slug", input.venueSlug).eq("night_date", input.nightDate);
    return !error;
  }
  const details = {
    stop: input.stop,
    party_size: Math.min(Math.max(Math.round(input.partySize) || 1, 1), 50),
    plan_key: input.planKey,
  };
  const { error } = await supabase
    .from("bookings")
    .insert({ user_id: data.user.id, venue_slug: input.venueSlug, night_date: input.nightDate, ...details });
  if (error?.code !== "23505") return !error;
  // Already booked: people can add and delete bookings but not edit them, so the server
  // does it, for this person's own row only.
  const { error: moved } = (await serviceSupabase()
    ?.from("bookings")
    .update(details)
    .eq("user_id", data.user.id)
    .eq("venue_slug", input.venueSlug)
    .eq("night_date", input.nightDate)) ?? { error: true };
  return !moved;
}

/** The saved night follows a change from the chat that had to wait for the guest's OK, because it replaces a booking. */
export async function moveNight(fromKey: string, toKey: string): Promise<void> {
  const from = decodeAnswers(fromKey);
  const to = decodeAnswers(toKey);
  const supabase = await serverSupabase();
  const user = supabase ? (await supabase.auth.getUser()).data.user : null;
  if (from && to && user) await moveSavedNight(user.id, from, to);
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
  // A guest's own place is free text, so someone without an account can't sign a link with a new one.
  const sameExtras = JSON.stringify(next.extras) === JSON.stringify(from.extras);
  if (authConfigured && !(sameExtras && isSharedLink(fromKey, fromToken))) {
    const supabase = await serverSupabase();
    const user = supabase ? (await supabase.auth.getUser()).data.user : null;
    if (!user) return null;
  }
  return sharePath(planKey);
}
