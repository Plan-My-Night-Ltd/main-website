import type { VenueFit } from "@/lib/plan/fit";
import type { BookingPlatform } from "@/lib/booking/platforms";

// App-side shapes. These mirror the Supabase tables in
// supabase/migrations/20261102000000_initial_schema.sql (camelCased).

export type VenueType = "restaurant" | "bar" | "club";
export type Region = "central" | "east" | "west" | "south" | "north";

export type Area = {
  slug: string;
  name: string;
  region: Region;
  lat: number;
  lng: number;
  blurb?: string;
};

export type OpeningPeriod = {
  weekday: number; // 0 = Monday
  opens: string; // "HH:MM"
  closes: string; // "HH:MM"; earlier than opens means after midnight
};

// Imported venues only have what Foursquare knows; the optional fields marked
// "checked" are filled in when a venue is checked by hand (`verified`).
/** What Claude's tagging judged about a venue (scripts/tag-venues.mts, spec 7.5). */
export type VenueJudgement = {
  cuisine?: string; // one of the form's cuisine values, or "other"
  chain?: boolean;
  solo?: boolean; // comfortable on your own: bar or counter seating
  celebration?: boolean;
  energy?: "chilled" | "buzzy" | "dancing";
  maxGroup?: number; // the largest group that can sit together
  bookings?: "bookable" | "walk-in" | "unknown";
};

export type Venue = {
  slug: string;
  name: string;
  type: VenueType;
  areaSlug: string;
  address: string;
  lat: number;
  lng: number;
  nearestTube?: string;
  priceBand?: 1 | 2 | 3 | 4;
  priceEstimated?: boolean; // priceBand is Claude's estimate; Foursquare has no price
  pricePerHeadGbp?: number; // checked
  vibeTags: string[]; // hand-set, rule-inferred and Claude's tags together
  musicTags: string[];
  categories?: string[]; // Foursquare's, most specific first
  tastes?: string[]; // Foursquare's "tastes", e.g. "cocktails", "rooftop", "cozy"
  aiSetting?: "rooftop" | "upper-floor" | "ground" | "basement"; // from Claude's tagging, when it could tell
  aiSummary?: string; // one line from Claude's tagging, used until someone writes a description
  rooftop?: boolean; // real evidence of a rooftop or high floor (see rooftopEvidence in venues.ts)
  cuisine?: string;
  dressCode?: string; // checked
  doorPolicy?: string; // checked
  bookingUrl?: string; // checked, or from Google Maps: a direct booking or tickets page
  bookingPlatform?: BookingPlatform; // from Google Maps or the venue's website
  acceptsReservations?: boolean; // from Google Maps; undefined when unknown
  popularTimes?: (number | null)[][]; // Google's usual busyness: [weekday 0 = Monday][hour] = 0 to 100
  websiteUrl?: string; // from Foursquare
  phone?: string; // from Foursquare, for places with no link to book on
  instagramHandle?: string; // without the @; from Foursquare's social media, or set by hand
  menuUrl?: string; // from Foursquare's menu field
  websiteGone?: boolean; // its website is a dead link (data/dead-links.ts): it may have closed
  fit?: VenueFit; // Claude's 0 to 3 scores against each answer, unless VENUE_SCORES=off (plan/fit.ts)
  ai?: VenueJudgement; // Claude's tagging (spec 7.5), once it has run on this venue
  description: string;
  rating?: number; // Foursquare, 0 to 10
  verified: boolean;
  source: "curated" | "foursquare";
  own?: boolean; // not one of our venues: the guest's own place, added by name in the chat
  hours: OpeningPeriod[];
};
