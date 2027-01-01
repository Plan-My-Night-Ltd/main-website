import type { BookingPlatform } from "@/lib/booking/platforms";

// Booking pages a person has checked, by slug. These win over the saved link. Say where it
// came from. `npm run find:bookings` finds the rest.
export const bookingCorrections: Record<string, { url: string; platform?: BookingPlatform }> = {
  // OpenTable lists it at 23 Catherine Street under the id its own booking page uses (Varun, 1 Jan 2027).
  "opera-tavern": { url: "https://www.opentable.co.uk/restaurant/profile/164511", platform: "opentable" },
  // Books through DesignMyNight; its own reservations page is an email address and a phone
  // number. No OpenTable listing found (1 Jan 2027).
  "the-lucky-pig-cocktail-bar": { url: "https://www.designmynight.com/london/bars/fitzrovia/the-lucky-pig", platform: "designmynight" },
};
