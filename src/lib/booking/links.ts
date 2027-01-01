import type { BookingPlatform } from "@/lib/booking/platforms";
import { clock, friendlyTime } from "@/lib/format";
import type { Answers, Slot } from "@/lib/plan/answers";
import type { Venue } from "@/lib/types";

// Where the booking button goes: the venue's own booking page, opened on the night's
// date, time and party size where the platform reads them from the link (D-07). Nothing
// is looked up for the guest (no scraping of booking platforms).

/** The night a booking is for. `arrive` is minutes from midnight on `date`; it can pass 1440. */
export type BookingNight = { date: string; arrive: number; partySize: number };

// What each platform's booking page reads from its address. SevenRooms and OpenTable
// were checked on real venues on 26 Dec 2026. The rest (ResDiary, TheFork,
// DesignMyNight, Google's own reserve links) open as they are.
const prefill: Partial<Record<BookingPlatform, { host: RegExp; params: (date: string, time: string, people: string) => Record<string, string> }>> = {
  sevenrooms: { host: /(^|\.)sevenrooms\.com$/, params: (date, time, people) => ({ date, party_size: people, start_time: time }) },
  opentable: { host: /(^|\.)opentable\.(co\.uk|com|ie)$/, params: (date, time, people) => ({ covers: people, dateTime: `${date}T${time}` }) },
  resy: { host: /(^|\.)resy\.com$/, params: (date, _time, people) => ({ date, seats: people }) },
};

/** A booking link with the night filled in, or unchanged when its page can't read one. */
export function prefilled(bookingUrl: string, platform: BookingPlatform | undefined, night: BookingNight | undefined): string {
  const rule = platform && prefill[platform];
  if (!rule || !night) return bookingUrl;
  try {
    const url = new URL(bookingUrl);
    if (!rule.host.test(url.hostname)) return bookingUrl; // e.g. Google's "Reserve a table" page
    const day = new Date(`${night.date}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() + Math.floor(night.arrive / 1440)); // after midnight is the next day
    const params = rule.params(day.toISOString().slice(0, 10), clock(night.arrive), String(night.partySize));
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return url.toString();
  } catch {
    return bookingUrl;
  }
}

export type BookingTarget = {
  href: string;
  label: string;
  kind: "book" | "website" | "maps";
  platform?: BookingPlatform;
};

const mapsSearch = (venue: Venue) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${venue.name}, ${venue.address || "London"}`)}`;

/** Booking page if known, else the venue's website, else Google Maps. */
export function bookingTarget(venue: Venue): BookingTarget {
  const tickets = venue.type === "club";
  const platform = venue.bookingPlatform;

  if (venue.bookingUrl) {
    const label = tickets ? "Check tickets" : "Check availability";
    return { href: venue.bookingUrl, label, kind: "book", platform };
  }
  if (venue.websiteUrl) {
    // Usually a homepage, so it isn't called a booking link.
    const label = tickets ? "Tickets on their website" : "Visit their website";
    return { href: venue.websiteUrl, label, kind: "website" };
  }
  return {
    href: mapsSearch(venue),
    label: "Find on Google Maps",
    kind: "maps",
  };
}

/**
 * What we know about booking somewhere (D-57). "walk-in" only when we know it takes no
 * bookings: Google says so, or Claude read it on their website and nothing says otherwise.
 * No link is not the same as no bookings, so everywhere else is "takes-bookings" or "unknown".
 */
export function bookingsAt(venue: Venue): "takes-bookings" | "walk-in" | "unknown" {
  if (venue.own) return "walk-in"; // the guest's own place: nothing for us to book
  const judged = venue.ai?.bookings;
  if (venue.acceptsReservations === false && (judged !== "bookable" || !venue.bookingUrl)) return "walk-in";
  if (venue.bookingUrl || venue.acceptsReservations || judged === "bookable") return "takes-bookings";
  if (judged === "walk-in" || (venue.verified && venue.type !== "club")) return "walk-in"; // a checked venue would have its link
  return "unknown";
}

/** A stop that needs no booking: a known walk-in, or one the guest says they'll walk in to. */
export function isWalkIn(venue: Venue, stop: Slot, answers: Pick<Answers, "walkIns">): boolean {
  return answers.walkIns?.[stop] === venue.slug || bookingsAt(venue) === "walk-in";
}

export type StopBooking = Omit<BookingTarget, "kind"> & {
  kind: BookingTarget["kind"] | "phone";
  card: string; // the button on the stop card
  sheet: string; // the main button in the venue pop-up, with the time they arrive
  sure: boolean; // false when we don't know whether they take bookings
};

/**
 * How a stop on the plan is booked (spec 13.4, D-57), or null for a known walk-in, which
 * counts as sorted straight away. With no booking link it's their website, then their
 * phone number, then their Google Maps listing, which has the number. A club's website
 * sells its tickets. The buttons say "check", never "book": we can't see what's free yet, so
 * nothing here promises a table.
 */
export function stopBooking(venue: Venue, night?: BookingNight): StopBooking | null {
  const known = bookingsAt(venue);
  if (known === "walk-in") return null;
  const club = venue.type === "club";
  const sure = known === "takes-bookings";
  // The pop-up shows the time nowhere else, so its button says it wherever it leads.
  const at = night ? ` for ${friendlyTime(clock(night.arrive))}` : "";
  const to = (href: string, kind: StopBooking["kind"], card: string, sheet = card): StopBooking => ({ href, kind, label: card, card, sheet, sure });
  if (venue.bookingUrl) {
    const href = prefilled(venue.bookingUrl, venue.bookingPlatform, night);
    return { ...to(href, "book", club ? "Check tickets" : "Check availability", club ? `Check tickets${at || " on their website"}` : `Check availability${at}`), platform: venue.bookingPlatform };
  }
  if (venue.websiteUrl) {
    if (club) return to(venue.websiteUrl, "website", "Check tickets", `Check tickets${at || " on their website"}`);
    return to(venue.websiteUrl, "website", "Check their website", `Check their website${at}`);
  }
  if (venue.phone) return to(`tel:${venue.phone.replace(/[^+\d]/g, "")}`, "phone", "Call to check", `Call to check${at}`);
  return to(mapsSearch(venue), "maps", sure ? "Find their number" : "Look them up");
}

/** "Book ahead", "Walk-ins only", or nothing when we don't know. */
export function bookingFact(venue: Venue): string | undefined {
  const known = bookingsAt(venue);
  return known === "walk-in" ? "Walk-ins only" : known === "takes-bookings" ? "Book ahead" : undefined;
}

const busyFrom = 70; // Google's busyness, out of 100
const eveningHours = Array.from({ length: 12 }, (_, i) => 17 + i); // 5pm to 4am

/**
 * A tip for a walk-in when Google has its usual busy times (D-55): "Busy after 10pm,
 * arrive early". About the busy spell they'd be there for; nothing when there isn't one.
 */
export function walkInTip(venue: Venue, weekday: number, arrive: number, leave: number): string | undefined {
  const busy = eveningHours.find((h) => (h + 1) * 60 > arrive && h * 60 < leave && (usualBusyness(venue, weekday, h * 60) ?? 0) >= busyFrom);
  if (busy === undefined) return undefined;
  return busy * 60 <= arrive ? `Usually busy at ${friendlyTime(clock(arrive))}, arrive early` : `Busy after ${friendlyTime(clock(busy * 60))}, arrive early`;
}

/** Google's usual busyness (0 to 100) at a time on the night, or undefined if Google has none. */
export function usualBusyness(venue: Venue, weekday: number, minutes: number): number | undefined {
  const day = (weekday + Math.floor(minutes / 1440)) % 7; // after midnight counts as the next day
  const hour = Math.floor((minutes % 1440) / 60);
  const value = venue.popularTimes?.[day]?.[hour];
  return typeof value === "number" ? value : undefined;
}
