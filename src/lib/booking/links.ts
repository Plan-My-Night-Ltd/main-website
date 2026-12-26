import type { BookingPlatform } from "@/lib/booking/platforms";
import { clock } from "@/lib/format";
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

/** Booking page if known, else the venue's website, else Google Maps. */
export function bookingTarget(venue: Venue): BookingTarget {
  const tickets = venue.type === "club";
  const platform = venue.bookingPlatform;

  if (venue.bookingUrl) {
    const label = tickets ? "Get tickets" : venue.type === "restaurant" ? "Check availability" : "Book a table";
    return { href: venue.bookingUrl, label, kind: "book", platform };
  }
  if (venue.websiteUrl) {
    // Usually a homepage, so it isn't called a booking link.
    const label = tickets ? "Tickets on their website" : "Visit their website";
    return { href: venue.websiteUrl, label, kind: "website" };
  }
  return {
    href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${venue.name}, ${venue.address || "London"}`)}`,
    label: "Find on Google Maps",
    kind: "maps",
  };
}

/**
 * How a stop on the plan is booked (spec 13.4), or null for a walk-in: a venue with no
 * booking link, which counts as sorted straight away. A club with only a website still
 * sells tickets there; a restaurant that says it takes bookings is booked on its website.
 *   card    the button on the stop card: "Book a table" or "Get tickets"
 *   sheet   the main button in the venue pop-up: "Check availability" or "Tickets on their website"
 */
export function stopBooking(venue: Venue, night?: BookingNight): (BookingTarget & { card: string; sheet: string }) | null {
  const club = venue.type === "club";
  const href =
    venue.bookingUrl ?? (club || (venue.type === "restaurant" && venue.acceptsReservations === true) ? venue.websiteUrl : undefined);
  if (!href) return null;
  return {
    href: venue.bookingUrl ? prefilled(venue.bookingUrl, venue.bookingPlatform, night) : href,
    label: club ? "Get tickets" : "Book a table",
    card: club ? "Get tickets" : "Book a table",
    sheet: club ? "Tickets on their website" : "Check availability",
    kind: venue.bookingUrl ? "book" : "website",
    platform: venue.bookingUrl ? venue.bookingPlatform : undefined,
  };
}

/** "Book ahead", "Walk-ins only", or nothing when we don't know. */
export function bookingFact(venue: Venue): string | undefined {
  if (venue.type === "club") return venue.bookingUrl ? "Book ahead" : venue.verified ? "Walk-ins only" : undefined;
  if (venue.acceptsReservations === false) return "Walk-ins only";
  if (venue.bookingUrl || venue.acceptsReservations) return "Book ahead";
  return venue.verified ? "Walk-ins only" : undefined;
}

/** Google's usual busyness (0 to 100) at a time on the night, or undefined if Google has none. */
export function usualBusyness(venue: Venue, weekday: number, minutes: number): number | undefined {
  const day = (weekday + Math.floor(minutes / 1440)) % 7; // after midnight counts as the next day
  const hour = Math.floor((minutes % 1440) / 60);
  const value = venue.popularTimes?.[day]?.[hour];
  return typeof value === "number" ? value : undefined;
}
