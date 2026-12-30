import { decodeAnswers, isExtra, nightOrder, type Answers, type Slot, type Stop } from "@/lib/plan/answers";
import { searchKey } from "@/lib/plan/describe";

export type NightBooking = { venue_slug: string; night_date: string; stop: Stop | null; plan_key: string | null };

/**
 * The answers with the venues booked for this very night pinned to their stops, at the
 * times they're booked for, so a booked stop never changes when the engine or Claude's
 * picks do. A swap or a time already in the link wins.
 */
export function withBookings(answers: Answers, bookings: NightBooking[]): Answers {
  const key = searchKey(answers);
  const swaps: Partial<Record<Slot, string>> = {};
  const times: Partial<Record<Slot, string>> = {};
  for (const b of bookings) {
    if (!b.stop || !b.plan_key || b.night_date !== answers.date) continue;
    const from = decodeAnswers(b.plan_key);
    if (!from || searchKey(from) !== key) continue;
    // A booking is stored under the sort of stop it is; the plan it was made on says which one.
    const slot = (Object.entries(from.swaps ?? {}).find(([, slug]) => slug === b.venue_slug)?.[0] as Slot | undefined) ?? b.stop;
    if (!nightOrder(answers).includes(slot)) continue;
    // A stop they added is only this booking's while it's still the same place.
    if (isExtra(slot) && answers.swaps?.[slot] !== b.venue_slug) continue;
    swaps[slot] = b.venue_slug;
    const time = from.times?.[slot];
    // Not when the link has since swapped that stop to somewhere else.
    if (time && (answers.swaps?.[slot] ?? b.venue_slug) === b.venue_slug) times[slot] = time;
  }
  if (!Object.keys(swaps).length) return answers;
  const allTimes = { ...times, ...answers.times };
  return { ...answers, swaps: { ...swaps, ...answers.swaps }, ...(Object.keys(allTimes).length ? { times: allTimes } : {}) };
}
