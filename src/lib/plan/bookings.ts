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

/**
 * How one saved night stands: the venues booked and how many of its stops they cover, then
 * the stops that are sorted (booked, a walk-in or their own place), in the night's order.
 */
export type NightStatus = {
  booked: string[];
  stopsBooked: number;
  sorted: { slug?: string; own?: string }[];
  stops: number;
  allSet: boolean;
};

/**
 * The bookings that belong to each saved night (by id). Two nights can fall on the same
 * date, so a booking goes with the night it was made on. One that matches no saved night
 * (an older booking, or a night changed since) shows on every night that date, but never
 * counts towards "All set". `walkIn` says whether a venue is one you just turn up to.
 */
export function nightStatuses(
  nights: { id: string; night_date: string; answers: Answers }[],
  bookings: NightBooking[],
  walkIn: (slug: string) => boolean = () => false,
): Map<string, NightStatus> {
  const matched = new Set<NightBooking>();
  const own = new Map<string, NightStatus>();
  for (const night of nights) {
    const mine = bookings.filter((b) => withBookings(night.answers, [b]) !== night.answers);
    mine.forEach((b) => matched.add(b));
    const answers = withBookings(night.answers, mine);
    const slugs = new Set(mine.map((b) => b.venue_slug));
    const slots = nightOrder(answers);
    const isBooked = (slot: Slot) => slugs.has(answers.swaps?.[slot] ?? "");
    const sorted = slots.filter((slot) => {
      const slug = answers.swaps?.[slot];
      if (isExtra(slot) && answers.extras?.[slot]?.place) return true; // their own place: nothing to book
      return isBooked(slot) || Boolean(slug && (answers.walkIns?.[slot] === slug || walkIn(slug)));
    });
    const stopsBooked = slots.filter(isBooked).length;
    own.set(night.id, {
      booked: [...slugs],
      stopsBooked,
      sorted: sorted.map((slot) => {
        const own = isExtra(slot) ? answers.extras?.[slot]?.place : undefined;
        return own ? { own } : { slug: answers.swaps?.[slot] };
      }),
      stops: slots.length,
      allSet: stopsBooked > 0 && sorted.length === slots.length,
    });
  }
  for (const night of nights) {
    const loose = bookings.filter((b) => b.night_date === night.night_date && !matched.has(b)).map((b) => b.venue_slug);
    const status = own.get(night.id)!;
    own.set(night.id, { ...status, booked: [...new Set([...status.booked, ...loose])] });
  }
  return own;
}
