import type { BookingPlatform } from "@/lib/booking/platforms";
import type { Venue } from "@/lib/types";

// Where the booking button goes: the venue's own booking page as it is. Nothing is
// filled in and nothing is looked up for the guest (no scraping of booking platforms);
// they pick the time and table on the platform itself.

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
