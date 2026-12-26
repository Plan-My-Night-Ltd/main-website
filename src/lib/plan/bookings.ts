import { decodeAnswers, type Answers, type Stop } from "@/lib/plan/answers";
import { searchKey } from "@/lib/plan/describe";

export type NightBooking = { venue_slug: string; night_date: string; stop: Stop | null; plan_key: string | null };

/**
 * The answers with the venues booked for this very night pinned to their stops, so a
 * booked stop never changes when the engine or Claude's picks do. A swap already in the
 * link wins.
 */
export function withBookings(answers: Answers, bookings: NightBooking[]): Answers {
  const key = searchKey(answers);
  const swaps: Partial<Record<Stop, string>> = {};
  for (const b of bookings) {
    if (!b.stop || !b.plan_key || b.night_date !== answers.date || !answers.stops.includes(b.stop)) continue;
    const from = decodeAnswers(b.plan_key);
    if (from && searchKey(from) === key) swaps[b.stop] = b.venue_slug;
  }
  return Object.keys(swaps).length ? { ...answers, swaps: { ...swaps, ...answers.swaps } } : answers;
}
