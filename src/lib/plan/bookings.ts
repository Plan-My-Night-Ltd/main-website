import { decodeAnswers, type Answers, type Stop } from "@/lib/plan/answers";
import { searchKey } from "@/lib/plan/describe";

export type NightBooking = { venue_slug: string; night_date: string; stop: Stop | null; plan_key: string | null };

/**
 * The answers with the venues booked for this very night pinned to their stops, at the
 * times they're booked for, so a booked stop never changes when the engine or Claude's
 * picks do. A swap or a time already in the link wins.
 */
export function withBookings(answers: Answers, bookings: NightBooking[]): Answers {
  const key = searchKey(answers);
  const swaps: Partial<Record<Stop, string>> = {};
  const times: Partial<Record<Stop, string>> = {};
  for (const b of bookings) {
    if (!b.stop || !b.plan_key || b.night_date !== answers.date || !answers.stops.includes(b.stop)) continue;
    const from = decodeAnswers(b.plan_key);
    if (!from || searchKey(from) !== key) continue;
    swaps[b.stop] = b.venue_slug;
    const time = from.times?.[b.stop];
    // Not when the link has since swapped that stop to somewhere else.
    if (time && (answers.swaps?.[b.stop] ?? b.venue_slug) === b.venue_slug) times[b.stop] = time;
  }
  if (!Object.keys(swaps).length) return answers;
  const allTimes = { ...times, ...answers.times };
  return { ...answers, swaps: { ...swaps, ...answers.swaps }, ...(Object.keys(allTimes).length ? { times: allTimes } : {}) };
}
