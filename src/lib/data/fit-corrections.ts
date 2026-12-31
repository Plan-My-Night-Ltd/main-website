import type { VenueFit } from "@/lib/plan/fit";

// What people found out about real venues, over Claude's scores (LEARNINGS.md, Venue
// corrections). By slug. These always win, including after venues are scored again.
export const fitCorrections: Record<string, Partial<VenueFit>> = {
  "bar-remo": { chilled: 0, buzzy: 2 }, // loud and busy on Regent St
  "the-social": { rnb_hiphop: 1 }, // R&B nights not confirmed
  "the-coburg-bar": { bookings: "walk-in" },
  "the-williams-ale-and-cider-house": { chain: true, hidden: 0 },
  "the-porterhouse": { live_music: 1 }, // not on most nights
  // Drag, cabaret or burlesque, not live music (checked 31 Dec with the DJ vibe, L-025).
  "the-black-cap": { live_music: 1 },
  "the-box-soho": { live_music: 1 },
  "the-divine": { live_music: 1 },
  "two-brewers": { live_music: 1 },
};

// Places most guests can't walk into or book (members' clubs, hotel guests' lounges), or
// that a night-out plan shouldn't send them to unasked. Found in Claude's evidence, checked by eye.
export const notForGuests = new Set([
  "century-club",
  "flyfishers-club",
  "george",
  "hammersmith-club",
  "harrys-bar",
  "kyubi",
  "marriott-grosvenor-square-m-club-lounge",
  "marriott-park-lane-executive-lounge",
  "members-bar",
  "naval-and-military-club",
  "raf-club",
  "socialista-lounge",
  "south-kensington-club",
  "the-caledonian-club",
  "the-lansdowne-club",
  "the-scotch-malt-whisky-society",
  "18-cheryl-cole-street", // no sign that it exists
  "teds-place", // cruising bars, like Vault 139
  "vault-139",
  "23-paul-street", // strip clubs, listed as night clubs (L-021)
  "metropolis",
  "rhino-at-the-windmill-soho-london",
  "sophisticats-euston",
  "stringfellows",
]);
