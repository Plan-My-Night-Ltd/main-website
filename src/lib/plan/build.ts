import { usualBusyness } from "@/lib/booking/links";
import { nightMinutes, priceLine, toMinutes, weekdayOf } from "@/lib/format";
import {
  activeStops,
  asksDj,
  asksPub,
  cuisineLabel,
  cuisinePattern,
  impliedTags,
  isExtra,
  maxHopKm,
  nightOrder,
  slotLabel,
  slotStop,
  vibeOptions,
  wantedMusic,
  wantedTags,
  type Answers,
  type Energy,
  type ExtraStop,
  type Slot,
  type Stop,
} from "@/lib/plan/answers";
import { labelsIn, shownArea } from "@/lib/data/areas";
import { isHighStreetChain } from "@/lib/plan/chains";
import { askedOf, fitPoints } from "@/lib/plan/fit";
import { guestIntro, guestReason } from "@/lib/plan/reasons";
import type { Area, Venue, VenueType } from "@/lib/types";

// The matching engine: hard filters, tag scoring, then itinerary timing. Runs on the
// shortlist from planCandidates() in venues.ts. For signed-in guests, Claude chooses
// from shortlist() below (src/lib/ai/curate.ts) and buildPlan() checks its picks: a
// pick that's closed at that time or too far from the last stop is passed over.

export const stopVenueType: Record<Stop, VenueType> = {
  dinner: "restaurant",
  drinks: "bar",
  club: "club",
};

// ---------- What kind of venue each drinks or late stop is (spec 3 and 7.2) ----------
// Energy sets the type of venue and budget its level. We never ask for a late bar or a club:
//              Band 1                     Band 2                        Bands 3 and 4
//   Chilled    relaxed cocktail/wine bar  nicer cocktail bar            hotel or rooftop cocktail bar
//   Pub        pub                        better pub or gastropub       premium pub, or one open late
//   Buzzy      lively bar                 busy independent bar          lively rooftop, or a bar with a DJ
//   Dancing    late DJ bar, not a club    late DJ bars and clubs        club (groups of four or more)
// The late stop of a full night always follows the Dancing row. The drinks before it
// follow the guest's energy, or the Buzzy row when their energy is Dancing (pre-drinks).
// Dinner's level follows the budget band alone.

export type StopCell = {
  energy: Energy;
  tier: 1 | 2 | 3;
  types: VenueType[]; // the venue types this stop may be
  label: string; // e.g. "a late DJ bar", for the eval and notes
  fits: (venue: Venue, closes: number) => boolean;
};

const pubCategory = /\bpub\b|gastropub|beer|ale house|tavern/i;
const cats = (v: Venue) => (v.categories ?? []).join(" | ");
const isPub = (v: Venue) => pubCategory.test(cats(v));
const isCocktailBar = (v: Venue) => /cocktail|wine|lounge|speakeasy|champagne|whisk|gin bar|hotel bar/i.test(cats(v));
const isHotelBar = (v: Venue) => /hotel bar/i.test(cats(v));
const isLively = (v: Venue) =>
  v.ai?.energy ? v.ai.energy !== "chilled" : v.vibeTags.some((t) => t === "buzzy" || t === "dancing" || t === "rowdy");
/** Somewhere you can hear each other. A cocktail bar can be as loud as any other, so the score decides (L-025). */
const isRelaxed = (v: Venue) => !v.fit || v.fit.chilled >= 2;
const hasDj = (v: Venue) =>
  v.ai?.energy === "dancing" ||
  v.vibeTags.includes("dancing") ||
  v.musicTags.some((m) => m !== "live-jazz") ||
  /night ?club|dance|disco/i.test(cats(v));
const lateNight = (closes: number) => closes >= 1440 + 60; // open past 1am

/** The spec 7.2 cell for a drinks or late stop, or null for dinner. */
export function stopCell(stop: Stop, answers: Answers): StopCell | null {
  if (stop === "dinner") return null;
  const energy: Energy =
    stop === "club" ? "dancing" : asksPub(answers) ? "pub" : answers.energy === "dancing" && answers.stops.includes("club") ? "buzzy" : answers.energy;
  const tier = answers.budget <= 1 ? 1 : answers.budget === 2 ? 2 : 3;
  const bar: VenueType[] = ["bar"];
  if (stop === "drinks" && asksDj(answers)) return { energy, tier, types: bar, label: "a bar with a DJ", fits: (v) => hasDj(v) && !isPub(v) };
  if (energy === "chilled") {
    return tier < 3
      ? { energy, tier, types: bar, label: "a relaxed cocktail or wine bar", fits: (v) => isCocktailBar(v) && isRelaxed(v) && !isPub(v) && !v.vibeTags.includes("rowdy") && v.ai?.energy !== "dancing" }
      : { energy, tier, types: bar, label: "a hotel or rooftop cocktail bar", fits: (v) => isRelaxed(v) && (isHotelBar(v) || Boolean(v.rooftop)) && !isPub(v) };
  }
  if (energy === "pub") return { energy, tier, types: bar, label: tier === 1 ? "a proper pub" : "a good pub", fits: (v) => isPub(v) };
  if (energy === "buzzy") {
    if (tier === 1) return { energy, tier, types: bar, label: "a lively bar", fits: (v) => isLively(v) && !isPub(v) };
    if (tier === 2) return { energy, tier, types: bar, label: "a busy independent bar", fits: (v) => isLively(v) && !isPub(v) && !v.ai?.chain };
    return { energy, tier, types: bar, label: "a lively rooftop or a bar with a DJ", fits: (v) => isLively(v) && !isPub(v) && (Boolean(v.rooftop) || hasDj(v)) };
  }
  const lateDj = (v: Venue, closes: number) => v.type === "bar" && hasDj(v) && lateNight(closes);
  if (tier === 1) return { energy, tier, types: bar, label: "a late DJ bar", fits: lateDj };
  if (tier === 2 || answers.partySize < 4)
    return { energy, tier, types: ["bar", "club"], label: "a late DJ bar or a club", fits: (v, closes) => v.type === "club" || lateDj(v, closes) };
  return { energy, tier, types: ["club"], label: "a club", fits: (v) => v.type === "club" };
}

/** The venue types to fetch for a stop: its cell's, plus the usual type as a fallback. */
export function stopTypes(stop: Stop, answers: Answers): VenueType[] {
  return [...new Set([...(stopCell(stop, answers)?.types ?? []), stopVenueType[stop]])];
}

// How long each stop lasts (spec 7.3; docs/recommendations/LEARNINGS.md L-006):
//   Dinner: 1.5 hours for two, 2 hours for three to five, 2.5 hours for six or more.
//   Drinks before dancing: 1.5 to 2 hours, ending so the group reaches the late stop
//   around 11pm. The bar must be open for at least 1.5 hours after arrival. Drinks that
//   start at 11pm or later last an hour, so there's still a night left at the club (D-53).
//   Drinks as the last stop: no end time ("until late").
//   Dancing: until it closes.
export function dinnerMinutes(partySize: number): number {
  return partySize <= 2 ? 90 : partySize <= 5 ? 120 : 150;
}
const drinksBeforeDancing = { min: 90, max: 120 };
const lateStopAround = toMinutes("23:00");
const leastDrinks = (arrive: number) => (arrive >= lateStopAround ? 60 : drinksBeforeDancing.min);

// A stop the guest added (L-019) is a short one unless they say otherwise.
const extraMinutes = 60;
const beforeDinner = 60; // drinks first, then dinner
const beforeMore = 150; // dancing with somewhere to go afterwards
/** Between somewhere of ours and the guest's own place: we don't know where that is. */
const ownPlaceGap = 15;

/** What the guest changed about one stop: a length they gave, or a stop they added. */
export type StayOptions = { stay?: number; extra?: boolean };

const stayOf = (answers: Answers, slot: Slot): StayOptions => ({ stay: answers.stays?.[slot], extra: isExtra(slot) });

function minOpenAfterArrival(stop: Stop, partySize: number, arrive: number, next?: Stop, { stay, extra }: StayOptions = {}): number {
  if (stay) return Math.min(stay, 60);
  if (extra && stop !== "club") return 45;
  if (stop === "dinner") return dinnerMinutes(partySize);
  if (stop === "drinks") return next ? leastDrinks(arrive) : 60;
  return 90;
}

/** When a stop ends, and whether it has no set end ("until late"). `next` is the stop after it, if any. */
export function stopEnd(
  stop: Stop,
  arrive: number,
  closes: number,
  next: Stop | undefined,
  partySize: number,
  { stay, extra }: StayOptions = {},
): { leave: number; untilLate?: boolean } {
  if (stay) return { leave: Math.min(arrive + stay, Math.max(closes, arrive + 15)) };
  if (extra && (stop === "dinner" || (stop === "drinks" && next))) return { leave: Math.min(arrive + extraMinutes, closes) };
  if (stop === "dinner") return { leave: arrive + dinnerMinutes(partySize) };
  if (stop === "drinks" && next && next !== "club") {
    // More to come before (or instead of) a club, which only happens in a night the guest reshaped.
    return { leave: Math.min(arrive + (next === "dinner" ? beforeDinner : leastDrinks(arrive)), closes) };
  }
  if (stop === "drinks" && next) {
    const target = Math.round((lateStopAround - arrive) / 15) * 15;
    const minutes = Math.min(closes - arrive, Math.max(leastDrinks(arrive), Math.min(drinksBeforeDancing.max, target)));
    return { leave: arrive + minutes };
  }
  if (stop === "drinks") return { leave: closes, untilLate: true };
  return { leave: next ? Math.min(closes, arrive + beforeMore) : closes };
}
const clubsFillFrom = toMinutes("22:30");
// "In the area" (L-002): within this distance of the neighbourhood's centre. When nothing
// fits there, a stop may come from up to wideAreaKm away, with a note saying so.
export const areaRadiusKm = 1.3;
export const wideAreaKm = 1.8;
const startsTried = 15; // first stops weighed up when the area is a whole part of town
const alternativesShown = 4; // swipe through the top pick and up to four more (spec 8.2)

export type Travel = {
  mode: "walk" | "tube" | "cab";
  minutes: number;
  km: number;
};

export type PlannedStop = {
  stop: Slot;
  label: string; // the heading: "Dinner", or what the guest's own stop is, e.g. "Pub"
  arrive: number; // minutes from midnight on the night; can pass 1440
  venue: Venue | null;
  leave?: number;
  untilLate?: boolean; // drinks as the last stop: shown as "until late", not a time
  closes?: number;
  reason?: string;
  travel?: Travel;
  alternatives: Venue[];
  // Something the guest asked for that this stop couldn't give, e.g. every rooftop
  // nearby costs more than their budget. `venue` is the nearest match, to swap to anyway.
  note?: { line: string; venue?: Venue };
};

/** The venues of these stops as swaps, so a link shows this exact night. A guest's own place is in `extras` already. */
export function pinnedVenues(stops: { stop: Slot; venue: Venue | null }[]): Partial<Record<Slot, string>> {
  return Object.fromEntries(stops.flatMap((s) => (s.venue && !s.venue.own ? [[s.stop, s.venue.slug]] : [])));
}

export type Plan = {
  answers: Answers;
  weekday: number;
  stops: PlannedStop[];
  intro?: string;
};

/** Claude's choices for a plan, from src/lib/ai/curate.ts. Every field is optional. */
export type Curated = {
  picks?: Partial<Record<Slot, string>>;
  alternatives?: Partial<Record<Slot, string[]>>;
  reasons?: Record<string, string>; // venue slug -> why it suits this night
  intro?: string;
};

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// Estimate until real routing is wired in: streets add ~30% over a straight line,
// walking at 4.8 km/h. Walkers walk up to 2 km; Tube users walk up to 1.2 km; by cab
// only next door (L-008: show the mode they chose).
export function estimateTravel(a: Venue, b: Venue, transport: Answers["transport"] = "tube"): Travel {
  const km = distanceKm(a, b);
  const walkLimit = transport === "walk" ? 2 : transport === "cab" ? 0.3 : 1.2;
  if (km <= walkLimit)
    return {
      mode: "walk",
      km,
      minutes: Math.max(2, Math.round(((km * 1.3) / 4.8) * 60)),
    };
  if (transport === "cab") return { mode: "cab", km, minutes: Math.round(6 + km * 3) };
  return { mode: "tube", km, minutes: Math.round(12 + km * 2.5) };
}

/** Travel to a stop, unless either end is the guest's own place: we don't know where that is. */
function legBetween(a: Venue | null, b: Venue, transport: Answers["transport"]): Travel | undefined {
  return a && !a.own && !b.own ? estimateTravel(a, b, transport) : undefined;
}
const gapAfter = (a: Venue | null, b: Venue) => (a && (a.own || b.own) ? ownPlaceGap : 0);

/** The guest's own place as a venue, so the rest of the plan can treat it like one. It borrows the position of the stop before. */
export function ownPlace(slot: Slot, extra: ExtraStop, near: { lat: number; lng: number; areaSlug?: string } | null): Venue {
  return {
    slug: `own-${slot}`,
    name: extra.place ?? extra.label,
    type: stopVenueType[extra.stop],
    areaSlug: near?.areaSlug ?? "",
    address: "",
    lat: near?.lat ?? 51.5123,
    lng: near?.lng ?? -0.131,
    vibeTags: [],
    musicTags: [],
    description: "",
    verified: false,
    source: "curated",
    own: true,
    hours: Array.from({ length: 7 }, (_, weekday) => ({ weekday, opens: "06:00", closes: "06:00" })),
  };
}

/**
 * How well a venue matches a few plain words ("pub", "late food, noodles"): 2 when it's
 * what the venue is (its name, categories or cuisine), 1 when it's only mentioned, 0
 * when it isn't. Commas separate alternatives.
 */
export function lookScore(v: Pick<Venue, "name" | "categories" | "tastes" | "cuisine" | "aiSummary" | "vibeTags" | "musicTags" | "description">, look: string): 0 | 1 | 2 {
  const phrases = look
    .toLowerCase()
    .split(/[,/]|\bor\b/)
    .map((p) => p.split(/[^\p{L}\p{N}&]+/u).filter((w) => w.length > 1 && !fillerWords.has(w)))
    .filter((p) => p.length > 0);
  const has = (text: string) =>
    phrases.some((words) => words.every((w) => new RegExp(`(^|[^\\p{L}])${w.replace(/(?<=..)s$/, "")}`, "iu").test(text)));
  if (has([v.name, ...(v.categories ?? []), v.cuisine ?? ""].join(" | "))) return 2;
  return has([...(v.tastes ?? []), ...v.vibeTags, ...v.musicTags, v.aiSummary ?? "", v.description].join(" | ")) ? 1 : 0;
}
const fillerWords = new Set(["a", "an", "the", "for", "with", "and", "somewhere", "place", "places", "good", "nice", "quick", "proper", "near", "nearby"]);

/** Closing time (minutes on the night) if the venue is open at `arrive` for at least `minStay`, else null. */
export function closingTimeIfOpen(venue: Venue, weekday: number, arrive: number, minStay: number): number | null {
  for (const p of venue.hours) {
    if (p.weekday !== weekday) continue;
    const opens = toMinutes(p.opens);
    let closes = toMinutes(p.closes);
    if (closes <= opens) closes += 1440;
    if (arrive >= opens && arrive + minStay <= closes) return closes;
  }
  return null;
}

const reallyInKm = 0.5; // near enough to a neighbourhood's centre to be in it, whatever its label says
const inAreaPoints = 10;

/** In this neighbourhood, not just near it. inChosenArea() is the wider net: how far a stop may be at all. */
function inNeighbourhood(venue: Venue, area: Area): boolean {
  return venue.areaSlug === area.slug || distanceKm(venue, area) <= reallyInKm;
}

export function inChosenArea(venue: Venue, answers: Answers, areas: Area[], radiusKm = areaRadiusKm): boolean {
  if (answers.area === "anywhere") return true;
  if (answers.area.startsWith("region:")) {
    const region = answers.area.slice("region:".length);
    return areas.find((a) => a.slug === venue.areaSlug)?.region === region;
  }
  // By distance, not by the area label: labels come from the nearest area centre, so a
  // Mayfair address can be labelled Carnaby (L-002).
  const centre = areas.find((a) => a.slug === answers.area);
  return centre ? distanceKm(venue, centre) <= radiusKm : venue.areaSlug === answers.area;
}

/** Which stop a Rooftop answer applies to (L-010): drinks when the night has them, else dinner. */
export function rooftopStop(answers: Answers): Stop | null {
  if (!answers.vibes.includes("rooftop")) return null;
  const stops = activeStops(answers);
  return stops.includes("drinks") ? "drinks" : stops.includes("dinner") ? "dinner" : null;
}

/** Which stop a Live music answer applies to (L-014): drinks when the night has them, else dinner. */
export function liveMusicStop(answers: Answers): Stop | null {
  if (!answers.vibes.includes("live-music")) return null;
  const stops = activeStops(answers);
  return stops.includes("drinks") ? "drinks" : stops.includes("dinner") ? "dinner" : null;
}

/** They asked for the drinks to be in a pub, or somewhere with a DJ (L-025). */
export const asksBar = (stop: Stop, answers: Answers): boolean => stop === "drinks" && (asksPub(answers) || asksDj(answers));

/** An LGBTQ+ venue (D-58): Foursquare's own category, or tagged by hand (venues.ts). */
export function isLgbtq(venue: Pick<Venue, "vibeTags">): boolean {
  return venue.vibeTags.includes("lgbtq");
}

/** Whether an LGBTQ+ answer applies to this stop: the drinks and the late stop, or dinner when that's the whole night. */
export function wantsLgbtq(answers: Answers, stop: Stop): boolean {
  return answers.vibes.includes("lgbtq") && (stop !== "dinner" || activeStops(answers).length === 1);
}

/** Known for live music. Never a promise for one night: we don't hold line-ups (L-005). */
export function hasLiveMusic(venue: Venue): boolean {
  return venue.vibeTags.includes("live-music") || venue.musicTags.includes("live-jazz");
}

/**
 * Which stop a music answer applies to (L-020): the club, or the drinks on a dancing night
 * without one. Live music they asked for comes first at the drinks (L-014).
 */
export function musicStop(answers: Answers): Stop | null {
  if (answers.music === "any") return null;
  const stops = activeStops(answers);
  if (stops.includes("club")) return "club";
  return stops.includes("drinks") && liveMusicStop(answers) !== "drinks" ? "drinks" : null;
}

/** Which stop Hidden gem and Aesthetic must hold at (L-020): drinks when the night has them, else dinner. */
export function roomStop(answers: Answers): Stop | null {
  if (!answers.vibes.includes("hidden") && !answers.vibes.includes("aesthetic")) return null;
  const stops = activeStops(answers);
  return stops.includes("drinks") ? "drinks" : stops.includes("dinner") ? "dinner" : null;
}

type RoomVibe = "hidden" | "aesthetic";
const roomVibes = (answers: Answers) => (["hidden", "aesthetic"] as const).filter((v) => answers.vibes.includes(v));

/** Whether a venue is known as a hidden gem, or for its looks: a score of 2 or 3, or the tag. */
export function hasRoomVibe(venue: Venue, vibe: RoomVibe): boolean {
  // Without the scores, the tags count a glamorous room as Aesthetic (answers.ts).
  return venue.vibeTags.includes(vibe) || (vibe === "aesthetic" && !venue.fit && venue.vibeTags.includes("glamorous"));
}

/** Known for the music they chose, most nights. Never a promise for one night (L-005). */
export function playsTheirMusic(venue: Venue, answers: Answers, stop: Stop): boolean {
  const music = musicStop(answers) === stop ? wantedMusic(answers, stop) : null;
  return music !== null && venue.musicTags.includes(music);
}

/**
 * A restaurant's main cuisine (L-001): hand-set, else Claude's judgement of the menu
 * (venues.ts only passes that on when nothing is hand-set), else its first Foursquare
 * category. Never a side category.
 */
export function mainCuisine(venue: Venue): string {
  const ai = venue.ai?.cuisine;
  if (ai && ai !== "other") return ai.replace(/-/g, " ");
  return venue.cuisine ?? venue.categories?.[0] ?? "";
}

// Booking signals only nudge the ranking. Nothing here says a table is free, so
// no venue is dropped for them.
const bigGroup = 6;
const busyPercent = 70;

type When = { weekday: number; arrive: number; tonight: boolean; centre?: Area };

function bookingScore(venue: Venue, stop: Stop, answers: Answers, when: When): number {
  if (stop === "club") return 0;
  let s = 0;
  const weekendPrime = (when.weekday === 4 || when.weekday === 5) && when.arrive >= toMinutes("19:00") && when.arrive <= toMinutes("21:00");
  // Big groups, work dos, celebrations and Friday or Saturday prime time need somewhere that takes bookings.
  const mustBook = answers.partySize >= bigGroup || answers.group === "celebration" || answers.group === "work";
  if (stop === "dinner" && (mustBook || weekendPrime)) {
    if (venue.acceptsReservations || venue.bookingUrl) s += 2;
    else if (venue.acceptsReservations === false && answers.partySize >= bigGroup) s -= 2;
  }
  // Tonight, a walk-in or a usually quiet hour is likelier to have room.
  if (when.tonight) {
    if (venue.acceptsReservations === false && answers.partySize < bigGroup) s += 1;
    const busy = usualBusyness(venue, when.weekday, when.arrive);
    if (busy !== undefined) s += busy < busyPercent ? 1 : -1;
  }
  return s;
}

function matchesCuisine(venue: Venue, pattern: string | null): boolean {
  return pattern ? new RegExp(pattern, "i").test(mainCuisine(venue)) : false;
}

/** Claude (or a tester) scored it 0 for who's coming or for the energy: near isn't enough to rescue it (L-023). */
function wrongForTheNight(venue: Venue, stop: Stop, answers: Answers): boolean {
  const fit = venue.fit;
  return Boolean(fit) && askedOf(stop, answers).some(([field]) => (field === answers.group || field === answers.energy) && fit![field] === 0);
}

const fastFood = /fast food/i;

/**
 * What Claude's tagging judged (spec 7.5; L-004): who it suits, its energy, how many it
 * seats and whether it takes bookings. Only for venues it has tagged.
 */
function judgementScore(venue: Venue, stop: Stop, answers: Answers): number {
  const j = venue.ai;
  if (!j) return 0;
  let s = 0;
  if (answers.group === "solo") s += j.solo ? 3 : j.solo === false ? -4 : 0;
  if (answers.group === "celebration" && j.celebration) s += 3;
  if (stop !== "club") {
    // Chilled means conversation level; Buzzy means a room with some noise.
    if (answers.energy === "chilled" || answers.group === "date") s += j.energy === "chilled" ? 2 : j.energy ? -3 : 0;
    else if (answers.energy === "buzzy") s += j.energy === "buzzy" ? 2 : j.energy === "chilled" ? -2 : 0;
  }
  if (j.maxGroup && answers.partySize > j.maxGroup) s -= 4;
  if (j.bookings === "walk-in" && answers.partySize >= bigGroup && stop !== "club") s -= 3;
  if (answers.vibes.includes("hidden") && j.chain && !isHighStreetChain(venue.name)) s -= 6;
  return s;
}

export function score(venue: Venue, stop: Stop, answers: Answers, prev: Venue | null, when: When): number {
  const wanted = wantedTags(answers);
  const implied = impliedTags(answers);
  let s = 0;
  const music = wantedMusic(answers, stop);
  if (venue.fit) {
    // Scored against each answer (L-015), so tags and music aren't counted again.
    s += fitPoints(venue.fit, stop, answers);
    if (answers.partySize > venue.fit.largest_group) s -= 4;
    if (venue.fit.bookings === "walk-in" && answers.partySize >= bigGroup && stop !== "club") s -= 3;
  } else {
    s += 3 * venue.vibeTags.filter((t) => wanted.includes(t)).length;
    s += 2 * venue.vibeTags.filter((t) => implied.includes(t)).length;
    s += judgementScore(venue, stop, answers);
  }
  if (music && !venue.fit) {
    if (venue.musicTags.includes(music)) s += 8;
    else if (stop === "club") s -= 6;
  }
  if (stop === "dinner") {
    const pattern = cuisinePattern(answers);
    if (pattern) s += matchesCuisine(venue, pattern) ? 6 : -3;
  }
  if (venue.priceBand === answers.budget) s += 3;
  else if (venue.priceBand === undefined) s -= 3; // could be anything; one at a known price comes first
  // Nearer the heart of the neighbourhood ranks higher (by distance; area labels can be wrong).
  if (when.centre) s += 3 - 3 * distanceKm(venue, when.centre);
  // Being in the neighbourhood they chose counts for as much as two of their other answers (L-023).
  if (when.centre && inNeighbourhood(venue, when.centre) && !wrongForTheNight(venue, stop, answers)) s += inAreaPoints;
  if (venue.verified) s += 2;
  // A high-street chain only when there's little better, or money's tight (L-014).
  if (isHighStreetChain(venue.name)) s -= answers.vibes.includes("hidden") ? 6 : answers.budget === 1 ? 1 : 4;
  if (venue.websiteGone) s -= 4; // it may have closed
  if (venue.rating !== undefined) s += 1.5 * (venue.rating - 7.5);
  if (prev) s -= (answers.transport === "walk" ? 3 : answers.transport === "tube" ? 1.5 : 0.5) * distanceKm(prev, venue);
  s += bookingScore(venue, stop, answers, when);
  return s;
}

function reasonFor(venue: Venue, stop: Stop, answers: Answers): string {
  const wanted = wantedTags(answers);
  const labels: Record<string, string> = {
    aesthetic: "beautiful room",
    glamorous: "glamorous",
    hidden: "hidden away",
    views: "views",
    "live-music": "live music",
    relaxed: "laid-back",
    buzzy: "buzzy",
    classic: "proper old-school pub",
    dancing: "a dance floor",
    lgbtq: "LGBTQ+",
  };
  const vibeLabels = venue.vibeTags
    .filter((t) => wanted.includes(t) && labels[t])
    .map((t) => labels[t] ?? vibeOptions.find((v) => v.value === t)?.label.toLowerCase());
  const parts: string[] = [];
  if (vibeLabels.length) parts.push(capitalise([...new Set(vibeLabels)].slice(0, 2).join(" and ")));
  const music = wantedMusic(answers, stop);
  if (music && music !== "live-jazz" && venue.musicTags.includes(music)) parts.push("plays what you asked for");
  if (stop === "dinner" && matchesCuisine(venue, cuisinePattern(answers)) && venue.cuisine)
    parts.push(`${venue.cuisine.toLowerCase()} as you asked`);
  if (venue.rating !== undefined && venue.rating >= 8.5) parts.push(`rated ${venue.rating.toFixed(1)} out of 10 on Foursquare`);
  // No times or walks here: the page already shows both, and the pop-up has the opening hours.
  // "Buzzy." on its own says less than the venue's own line.
  if (parts.length < 2) return venue.description;
  return capitalise(parts.join(", ")) + ".";
}

// People book tables for the hour or the half hour, so that's when each stop starts (L-025). When
// they'd get there within ten minutes of one, the stop before ends that bit sooner. Otherwise it's
// the next one, and the stop before runs on (settle), so the night has no gap in it.
const trimAtMost = 10;
function arriveAt(stop: Stop, from: number, travelMinutes: number, first: boolean): number {
  const there = Math.max(from + travelMinutes, stop === "club" ? clubsFillFrom : 0);
  if (first) return Math.ceil(there / 15) * 15; // the start they chose
  const before = Math.floor(there / 30) * 30;
  return there - before <= trimAtMost ? before : before + 30;
}

/** When the stop before ends, now the next one's start is known: in time to get there, and not long before. */
function settle(before: { leave: number; closes: number }, arrive: number, gapMinutes: number): number {
  const latest = arrive - gapMinutes;
  if (latest < before.leave) return latest;
  return Math.max(before.leave, Math.min(before.closes, Math.floor(latest / 15) * 15));
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

type Ranked = {
  v: Venue;
  travel: Travel | undefined;
  arrive: number;
  closes: number;
  s: number;
  // Doesn't have the music, hidden gem or looks they asked for, when somewhere here does
  // (L-020). Kept so there's something to swap to, but never the pick.
  spare?: boolean;
};

function rankForStop(
  stop: Stop,
  answers: Answers,
  venues: Venue[],
  areas: Area[],
  prev: Venue | null,
  earliest: number,
  weekday: number,
  tonight: boolean,
  keep?: string,
  anyPrice = false,
  at?: number, // the arrival time, when the guest moved this booking (spec 13.6)
): Ranked[] {
  const hop = maxHopKm[answers.transport];
  const order = nightOrder(answers);
  const nextSlot = order[order.indexOf(stop) + 1];
  const nextStop = nextSlot && slotStop(answers, nextSlot);
  const stay = stayOf(answers, stop);
  // The guest has gone somewhere outside the area (a pick of their own, or the area changed
  // part-way through the night), so nothing in it is within the usual hop: any leg will do.
  const fromAfar = prev !== null && !inChosenArea(prev, answers, areas, wideAreaKm);
  const pattern = stop === "dinner" ? cuisinePattern(answers) : null;
  const centre = areas.find((a) => a.slug === answers.area);
  const cell = stopCell(stop, answers);
  const asksLive = liveMusicStop(answers) === stop;
  const asksLgbtq = wantsLgbtq(answers, stop);
  const types = stopTypes(stop, answers);

  const rank = (wide: boolean): Ranked[] => {
    let ranked = venues
      .filter((v) => v.slug === keep || types.includes(v.type))
      // Fast food isn't dinner out, even when its main category is a cuisine (a Taco Bell).
      .filter((v) => stop !== "dinner" || v.slug === keep || !(v.categories ?? []).some((c) => fastFood.test(c)))
      // The guest's own swap (`keep`) stays whatever its price, place or setting.
      // There are few LGBTQ+ venues, so one they asked for may also cost less than their budget.
      .filter((v) => v.slug === keep || anyPrice || withinBudget(v, answers) || (asksLgbtq && isLgbtq(v) && v.priceBand! <= answers.budget))
      // LGBTQ+ venues are suggested when they're asked for, not by default (D-58).
      .filter((v) => v.slug === keep || asksLgbtq || !isLgbtq(v))
      // Every stop in the chosen area, each leg within reach (L-002).
      .filter(
        (v) =>
          v.slug === keep ||
          (inChosenArea(v, answers, areas, wide ? wideAreaKm : areaRadiusKm) && (!prev || fromAfar || distanceKm(prev, v) <= (wide ? hop * 1.5 : hop))),
      )
      .map((v) => {
        const travel = legBetween(prev, v, answers.transport);
        const arrive = at ?? arriveAt(stop, earliest, travel?.minutes ?? 0, prev === null);
        const minStay = minOpenAfterArrival(stop, answers.partySize, arrive, nextStop, stay);
        // A booking they've moved stays, even at a time our hours say is tight.
        const closes = closingTimeIfOpen(v, weekday, arrive, minStay) ?? (at !== undefined && v.slug === keep ? arrive + minStay : null);
        const s = closes === null ? 0 : score(v, stop, answers, prev, { weekday, arrive, tonight, centre }) + (cell?.fits(v, closes) && !(v.fit && asksLive) ? 5 : 0);
        return { v, travel, arrive, closes, s };
      })
      .filter((c): c is Ranked => c.closes !== null)
      .sort((a, b) => b.s - a.s || a.v.name.localeCompare(b.v.name));
    // Cuisine is a must (L-001): only restaurants whose main cuisine was asked for, when any fits.
    if (pattern) {
      const fits = ranked.filter((c) => c.v.slug === keep || matchesCuisine(c.v, pattern));
      if (fits.some((c) => c.v.slug !== keep)) ranked = fits;
    }
    // LGBTQ+ means an LGBTQ+ venue (D-58), when any fits.
    if (asksLgbtq) {
      const lgbtq = ranked.filter((c) => c.v.slug === keep || isLgbtq(c.v));
      if (lgbtq.some((c) => isLgbtq(c.v))) ranked = lgbtq;
    }
    // Rooftop means a rooftop at its one stop (L-010): only rooftops, when any fits.
    if (rooftopStop(answers) === stop) {
      const roofs = ranked.filter((c) => c.v.rooftop || c.v.slug === keep);
      if (roofs.some((c) => c.v.rooftop)) ranked = roofs;
    }
    // Live music means somewhere known for it at its one stop (L-014), when any fits.
    if (liveMusicStop(answers) === stop) {
      const live = ranked.filter((c) => c.v.slug === keep || hasLiveMusic(c.v));
      if (live.some((c) => hasLiveMusic(c.v))) ranked = live;
    }
    // Then the music they chose, at the stop where they'll dance, and a hidden gem or a beautiful
    // room at its one stop (L-020), when any fits. The rest are spare: only for filling up the swaps.
    const spares: Ranked[] = [];
    const must = (has: (c: Ranked) => boolean) => {
      if (!ranked.some(has)) return;
      spares.push(...ranked.filter((c) => c.v.slug !== keep && !has(c)).map((c) => ({ ...c, spare: true })));
      ranked = ranked.filter((c) => c.v.slug === keep || has(c));
    };
    if (musicStop(answers) === stop) must((c) => playsTheirMusic(c.v, answers, stop));
    // A pub or a DJ they asked for by name (L-025), when any fits.
    if (cell && asksBar(stop, answers)) must((c) => cell.fits(c.v, c.closes));
    if (roomStop(answers) === stop) {
      // They asked for a pub, or somewhere to dance, by name: a hidden gem has to be one too.
      const named = cell && (asksPub(answers) || asksDj(answers) || cell.energy === "dancing") ? cell : null;
      const right = (c: Ranked) => !named || named.fits(c.v, c.closes);
      const anyRight = ranked.some(right);
      for (const vibe of roomVibes(answers)) must((c) => hasRoomVibe(c.v, vibe) && (!anyRight || right(c)));
    }
    const shape = (list: Ranked[]): Ranked[] => {
      // The kind of venue energy and budget call for (spec 7.2), after a rooftop they asked for. Only that kind when
      // there's enough of it for a pick and two alternatives; otherwise that kind first, then the rest (a club when no
      // late DJ bar is open), so a swap is always on offer.
      // With the 0 to 3 scores, live music they asked for comes before the kind of bar (L-015).
      if (cell && !(asksLive && list.some((c) => c.v.fit && hasLiveMusic(c.v)))) {
        const fit = (c: Ranked) => c.v.slug === keep || cell.fits(c.v, c.closes);
        const fits = list.filter(fit);
        const typed = list.filter((c) => c.v.slug === keep || cell.types.includes(c.v.type));
        const pool = typed.filter((c) => c.v.slug !== keep).length >= 3 ? typed : list;
        list = fits.filter((c) => c.v.slug !== keep).length >= 3 ? fits : [...fits, ...pool.filter((c) => !fit(c))];
      }
      // Budget is the level chosen (L-007): one below only when nothing at the level fits.
      // A high-street chain doesn't count: one priced at £££ would push out every good ££ bar (L-022).
      if (!anyPrice && list.some((c) => c.v.priceBand === answers.budget && (answers.budget === 1 || !isHighStreetChain(c.v.name)))) {
        list = list.filter((c) => c.v.slug === keep || c.v.priceBand === undefined || c.v.priceBand >= answers.budget);
      }
      return list;
    };
    ranked = shape(ranked);
    if (spares.length && ranked.filter((c) => c.v.slug !== keep).length < 3) ranked = [...ranked, ...shape(spares)];
    return ranked;
  };

  // Nothing (or not the cuisine asked for) right in the area: look a little wider, unless
  // they're walking, when the night stays put. buildPlan() says so in a note either way.
  const wantsLive = liveMusicStop(answers) === stop;
  const complete = (list: Ranked[]) =>
    list.some(
      (c) =>
        c.v.slug !== keep &&
        (!pattern || matchesCuisine(c.v, pattern)) &&
        (!wantsLive || hasLiveMusic(c.v)) &&
        (!asksLgbtq || isLgbtq(c.v)) &&
        (musicStop(answers) !== stop || playsTheirMusic(c.v, answers, stop)) &&
        (!cell || !asksBar(stop, answers) || cell.fits(c.v, c.closes)),
    );
  const strict = rank(false);
  if (complete(strict) || (answers.transport === "walk" && strict.length > 0)) return strict;
  const wide = rank(true);
  return complete(wide) || strict.length === 0 ? wide : strict;
}

/** Words that ask for an LGBTQ+ venue, which are never suggested unasked (D-58). */
export const lgbtqWords = /\b(gay|lgbt\w*|queer|lesbian)\b/i;
const extraReachKm = 1.2; // a stop slotted into the night is close to the one before it

/**
 * Venues for a stop the guest added (L-019): the sort of place they said, open then, near
 * the stop before. The form's budget, energy and vibe were about the rest of the night, so
 * they only nudge the order here: a £ pub between two smart bars is what was asked for.
 */
function rankExtra(
  slot: Slot,
  extra: ExtraStop,
  answers: Answers,
  venues: Venue[],
  areas: Area[],
  prev: Venue | null,
  earliest: number,
  weekday: number,
  keep?: string,
  at?: number,
): Ranked[] {
  const order = nightOrder(answers);
  const nextSlot = order[order.indexOf(slot) + 1];
  const next = nextSlot && slotStop(answers, nextSlot);
  const near = prev ?? venues.find((v) => v.slug === keep) ?? areas.find((a) => a.slug === answers.area);
  const asksLgbtq = answers.vibes.includes("lgbtq") || lgbtqWords.test(extra.look ?? "");
  const types: VenueType[] = extra.stop === "club" ? ["club", "bar"] : [stopVenueType[extra.stop]];
  const ranked = venues
    .filter(
      (v) =>
        v.slug === keep ||
        (types.includes(v.type) && (!near || distanceKm(near, v) <= extraReachKm) && (asksLgbtq || !isLgbtq(v))),
    )
    .map((v) => {
      const travel = legBetween(prev, v, answers.transport);
      const arrive = at ?? arriveAt(extra.stop, earliest, travel?.minutes ?? 0, prev === null);
      const minStay = minOpenAfterArrival(extra.stop, answers.partySize, arrive, next, stayOf(answers, slot));
      const closes = closingTimeIfOpen(v, weekday, arrive, minStay) ?? (at !== undefined && v.slug === keep ? arrive + minStay : null);
      const s =
        1.5 * ((v.rating ?? 6.5) - 7.5) -
        3 * (near ? distanceKm(near, v) : 0) +
        (extra.look ? 4 * lookScore(v, extra.look) : 0) +
        (v.priceBand !== undefined && v.priceBand <= answers.budget ? 1 : 0) +
        (extra.stop === "club" && v.type === "club" ? 3 : 0) -
        (isHighStreetChain(v.name) ? 3 : 0) -
        (v.websiteGone ? 4 : 0);
      return { v, travel, arrive, closes, s };
    })
    .filter((c): c is Ranked => c.closes !== null)
    .sort((a, b) => b.s - a.s || a.v.name.localeCompare(b.v.name));
  const match = extra.look ? ranked.filter((c) => c.v.slug === keep || lookScore(c.v, extra.look!) > 0) : ranked;
  return match.length ? match : ranked;
}

/**
 * When the guest asked for a rooftop and none fits this stop within budget: the
 * cheapest rooftop that would fit at any price, and a line saying so. Prices come from
 * our data, never made up.
 */
function rooftopNote(
  stop: Stop,
  answers: Answers,
  venues: Venue[],
  areas: Area[],
  prev: Venue | null,
  earliest: number,
  weekday: number,
  tonight: boolean,
  ranked: Ranked[],
): PlannedStop["note"] {
  if (rooftopStop(answers) !== stop || ranked.some((c) => c.v.rooftop)) return undefined;
  const noun = stop === "dinner" ? "restaurant" : "bar";
  // LGBTQ+ came first, so a rooftop that isn't one was passed over whatever it costs.
  if (ranked.some((c) => isLgbtq(c.v)) && wantsLgbtq(answers, stop)) return { line: "We couldn't find an LGBTQ+ bar with a rooftop near here, so this is the best fit without one." };
  const cheapest = rankForStop(stop, answers, venues, areas, prev, earliest, weekday, tonight, undefined, true)
    .filter((c) => c.v.rooftop && c.v.priceBand !== undefined)
    .sort((a, b) => a.v.priceBand! - b.v.priceBand! || b.s - a.s)[0]?.v;
  if (!cheapest) return { line: `We don't have a rooftop ${noun} near here yet, so this is the best fit without one.` };
  const price = priceLine(cheapest)!.replace(/^./, (c) => c.toLowerCase());
  return {
    line: `No rooftop ${noun} near here fits your budget: the closest in price is ${cheapest.name}, at ${price}. Here's the best fit within your budget instead.`,
    venue: cheapest,
  };
}

/** Dinner isn't a cuisine they asked for, because none fits (L-001): say so, never pretend. */
// Each note below says nothing was found, so it's only shown when that's true: a guest who
// asked the chat for somewhere else instead isn't told we couldn't find it.
function cuisineNote(stop: Stop, answers: Answers, venue: Venue, ranked: Ranked[]): PlannedStop["note"] {
  const pattern = stop === "dinner" ? cuisinePattern(answers) : null;
  if (!pattern || matchesCuisine(venue, pattern) || ranked.some((c) => matchesCuisine(c.v, pattern))) return undefined;
  return {
    line: `We couldn't find ${cuisineLabel(answers).toLowerCase().replace(/, ([^,]*)$/, " or $1")} near here that's open then and in your budget, so this is the best fit instead.`,
  };
}

/** They asked for live music and nowhere known for it fits this stop (L-014): say so, never pretend. */
function liveMusicNote(stop: Stop, answers: Answers, venue: Venue, ranked: Ranked[]): PlannedStop["note"] {
  if (liveMusicStop(answers) !== stop || hasLiveMusic(venue) || ranked.some((c) => hasLiveMusic(c.v))) return undefined;
  const noun = stop === "dinner" ? "a restaurant" : "a bar";
  return { line: `We couldn't find ${noun} known for live music near here that fits your night, so this is the best fit without it.` };
}

/** They asked for LGBTQ+ and nowhere fits this stop (D-58): say so, never pretend. */
function lgbtqNote(stop: Stop, answers: Answers, venue: Venue, ranked: Ranked[]): PlannedStop["note"] {
  if (!wantsLgbtq(answers, stop) || isLgbtq(venue) || ranked.some((c) => isLgbtq(c.v))) return undefined;
  const noun = stop === "dinner" ? "restaurant" : stop === "club" ? "club" : "bar";
  return { line: `We couldn't find an LGBTQ+ ${noun} near here that fits your night, so this is the best fit instead. Soho has the most to choose from.` };
}

/** What the pick does have, when it can't also be what they asked for. Null when it's just the best fit. */
function gotInstead(stop: Stop, answers: Answers, venue: Venue): string | null {
  if (rooftopStop(answers) === stop && venue.rooftop) return stop === "dinner" ? "a rooftop restaurant" : "a rooftop bar";
  if (liveMusicStop(answers) === stop && hasLiveMusic(venue)) return "somewhere known for live music";
  if (wantsLgbtq(answers, stop) && isLgbtq(venue)) return stop === "club" ? "an LGBTQ+ club" : stop === "dinner" ? "an LGBTQ+ restaurant" : "an LGBTQ+ bar";
  return null;
}

/** They chose a kind of music and nowhere known for it fits this stop (L-020): say so, never pretend. */
function musicNote(stop: Stop, answers: Answers, venue: Venue, ranked: Ranked[]): PlannedStop["note"] {
  const plays = (v: Venue) => playsTheirMusic(v, answers, stop);
  if (musicStop(answers) !== stop || plays(venue) || ranked.some((c) => !c.spare && plays(c.v))) return undefined;
  const music = musicLabel[answers.music];
  const got = gotInstead(stop, answers, venue);
  if (got) return { line: `We couldn't find ${got} near here that's also known for ${music}, so this is the best fit without it.` };
  return { line: `We couldn't find ${stop === "club" ? "a club" : "a bar"} near here known for ${music} that fits your night, so this is the best fit instead.` };
}
const musicLabel: Record<Answers["music"], string> = {
  "chart-party": "chart and party music",
  "rnb-hiphop": "R&B and hip-hop",
  "house-electronic": "house and electronic music",
  any: "music",
};

/** They asked for a pub or a DJ, and nowhere like that fits (L-025): say so, never pretend. */
function barNote(stop: Stop, answers: Answers, venue: Venue, closes: number, ranked: Ranked[]): PlannedStop["note"] {
  const cell = asksBar(stop, answers) ? stopCell(stop, answers) : null;
  if (!cell || cell.fits(venue, closes) || ranked.some((c) => !c.spare && cell.fits(c.v, c.closes))) return undefined;
  const what = asksPub(answers) ? "a pub" : "a bar with a DJ";
  const got = gotInstead(stop, answers, venue);
  if (got) return { line: `We couldn't find ${got} near here that's also ${what}, so this is the best fit without it.` };
  return { line: `We couldn't find ${what} near here that fits your night, so this is the best fit instead.` };
}

/** They asked for a hidden gem or somewhere beautiful, and no stop of the night is one (L-020): say so, never pretend. */
function roomNote(stop: Stop, answers: Answers, venue: Venue, ranked: Ranked[], before: Venue[]): PlannedStop["note"] {
  if (roomStop(answers) !== stop) return undefined;
  // On a pub night a hidden cocktail bar isn't the hidden gem they asked for (see rankForStop).
  const cell = stopCell(stop, answers);
  const named = cell && (asksPub(answers) || asksDj(answers) || cell.energy === "dancing") && ranked.some((c) => cell.fits(c.v, c.closes)) ? cell : null;
  const offered = ranked.filter((c) => !c.spare && (!named || named.fits(c.v, c.closes))).map((c) => c.v);
  const has = (vibe: RoomVibe) => [venue, ...before, ...offered].some((v) => hasRoomVibe(v, vibe));
  const missing = roomVibes(answers).filter((vibe) => !has(vibe));
  if (missing.length === 0) return undefined;
  const got =
    gotInstead(stop, answers, venue) ??
    (hasRoomVibe(venue, "hidden") && missing[0] === "aesthetic" ? "a hidden gem" : null) ??
    (hasRoomVibe(venue, "aesthetic") && missing[0] === "hidden" && answers.vibes.includes("aesthetic") ? "anywhere especially beautiful" : null) ??
    (stop !== "drinks" ? null : asksPub(answers) ? "a pub" : asksDj(answers) ? "a bar with a DJ" : null);
  const also = missing.map((v) => (v === "hidden" ? "a hidden gem" : "especially beautiful")).join(" or ");
  if (got) return { line: `We couldn't find ${got} near here that's also ${also}, so this is the best fit without it.` };
  // Names the stop: a beautiful restaurant nearby doesn't make "we couldn't find a bar" untrue.
  const what = missing.map((v) => (v === "hidden" ? "a hidden gem" : "especially beautiful")).join(" or ");
  return { line: `We couldn't find a ${stop === "dinner" ? "restaurant" : "bar"} near here that's ${what} and fits your night, so this is the best fit instead.` };
}

/** The pick is just outside the chosen neighbourhood, because nothing fitted inside it (L-002). */
function areaNote(answers: Answers, areas: Area[], venue: Venue, ranked: Ranked[]): PlannedStop["note"] {
  const area = areas.find((a) => a.slug === answers.area);
  if (!area || inChosenArea(venue, answers, areas) || ranked.some((c) => !c.spare && inChosenArea(c.v, answers, areas))) return undefined;
  return { line: `Nothing that fits was open right in ${area.name} then, so this one is just outside.` };
}

/** The stop before ends in time to get to a booking that was moved. */
function leaveInTime(before: { arrive: number; leave: number }, arrive: number, travelMinutes: number): number {
  return Math.max(before.arrive + 30, Math.min(before.leave, arrive - travelMinutes));
}

/** The least time a stop needs before a booking at the next one, or the two clash. */
const shortestStay = (stop: Slot) => (stop === "dinner" ? 60 : 30);

/** The earliest a stop can be booked for, given the stop before it. */
export function earliestAfter(before: Pick<TimedStop, "stop" | "arrive">, travelMinutes: number): number {
  return before.arrive + shortestStay(before.stop) + travelMinutes;
}

export type TimedStop = {
  stop: Slot;
  arrive: number;
  leave: number;
  untilLate?: boolean;
  closes: number;
  travel?: Travel;
  fits: boolean; // false when this venue isn't open long enough at this time
  clash?: boolean; // booked for a time that leaves too little at the stop before (D-50)
};

/**
 * The night's times for a chosen venue at each stop, by the same rules as buildPlan():
 * travel from the last stop, arrival on the hour or half hour, spec 7.3 stays. Runs in the
 * browser too, so swiping to another venue updates the times straight away. A stop
 * with no venue keeps its slot but doesn't move the clock, as in buildPlan().
 */
export function retime(answers: Answers, chosen: { stop: Slot; venue: Venue | null }[], weekday: number): (TimedStop | null)[] {
  let prev: Venue | null = null;
  let clockNow = nightMinutes(answers.start);
  const out: (TimedStop | null)[] = [];
  for (const [i, { stop, venue }] of chosen.entries()) {
    if (!venue) {
      out.push(null);
      continue;
    }
    const kind = slotStop(answers, stop);
    const gap = gapAfter(prev, venue);
    const travel = legBetween(prev, venue, answers.transport);
    // A booking moved to another time (spec 13.6) sets this stop's arrival; the stop
    // before ends in time to get there, and the rest of the night follows.
    const booked = answers.times?.[stop];
    let arrive = arriveAt(kind, clockNow + gap, travel?.minutes ?? 0, prev === null);
    let clash = false;
    const before = out.findLast((t): t is TimedStop => t !== null);
    if (!booked && before && !before.untilLate) before.leave = settle(before, arrive, gap + (travel?.minutes ?? 0));
    if (booked) {
      arrive = nightMinutes(booked);
      if (before) clash = arrive < earliestAfter(before, travel?.minutes ?? 0);
      if (before && !before.untilLate) before.leave = leaveInTime(before, arrive, travel?.minutes ?? 0);
    }
    const nextSlot = chosen[i + 1]?.stop;
    const next = nextSlot && slotStop(answers, nextSlot);
    const minStay = minOpenAfterArrival(kind, answers.partySize, arrive, next, stayOf(answers, stop));
    const open = closingTimeIfOpen(venue, weekday, arrive, minStay);
    const closes = open ?? arrive + minStay;
    const end = stopEnd(kind, arrive, closes, next, answers.partySize, stayOf(answers, stop));
    prev = venue;
    clockNow = end.leave;
    out.push({ stop, arrive, ...end, closes, travel, fits: open !== null, ...(clash ? { clash } : {}) });
  }
  return out;
}

/**
 * In the guest's budget: the band they chose or the one below, never above. A venue
 * with no known price is allowed but ranked down (see score).
 */
export function withinBudget(v: Venue, answers: Answers): boolean {
  return v.priceBand === undefined || (v.priceBand <= answers.budget && v.priceBand >= answers.budget - 1);
}

/**
 * Venues that fit one stop when coming from `prev` (or from the start, if null) and
 * free from `earliest`: open long enough, within reach, scored best first. What the
 * chat searches, so anything it offers will actually fit the plan.
 */
export function fitsAfter(
  stop: Stop,
  answers: Answers,
  venues: Venue[],
  areas: Area[],
  prev: Venue | null,
  earliest: number,
  today?: string,
): ShortlistEntry[] {
  return rankForStop(stop, answers, venues, areas, prev, earliest, weekdayOf(answers.date), answers.date === today).map((c) => ({
    venue: c.v,
    arrive: c.arrive,
    closes: c.closes,
    score: c.s,
  }));
}

/**
 * The first stop when the guest chose a whole part of town ("Central London"), not one
 * neighbourhood: of the best matches, the one with the best night around it (L-014).
 * Taking the top dinner alone can strand the night somewhere with no bar or club within
 * reach that has what they asked for.
 */
function bestStart(
  ranked: Ranked[],
  order: Stop[],
  answers: Answers,
  venues: Venue[],
  areas: Area[],
  weekday: number,
  tonight: boolean,
): Ranked | undefined {
  let best: { c: Ranked; total: number } | undefined;
  for (const c of ranked.filter((c) => !c.spare).slice(0, startsTried)) {
    let total = c.s;
    let prev = c.v;
    let clockNow = stopEnd(order[0], c.arrive, c.closes, order[1], answers.partySize).leave;
    for (const [i, stop] of order.entries()) {
      if (i === 0) continue;
      const next = rankForStop(stop, answers, venues, areas, prev, clockNow, weekday, tonight, answers.swaps?.[stop]);
      const top = next.find((n) => n.v.slug === answers.swaps?.[stop]) ?? next[0];
      if (!top) {
        total -= 20;
        continue;
      }
      total += top.s + Math.min(next.length - 1, 2); // and somewhere to swap to
      if (liveMusicStop(answers) === stop && !hasLiveMusic(top.v)) total -= 10;
      if (rooftopStop(answers) === stop && !top.v.rooftop) total -= 10;
      if (musicStop(answers) === stop && !playsTheirMusic(top.v, answers, stop)) total -= 10;
      if (wantsLgbtq(answers, stop) && !isLgbtq(top.v)) total -= 10;
      prev = top.v;
      clockNow = stopEnd(stop, top.arrive, top.closes, order[i + 1], answers.partySize).leave;
    }
    if (!best || total > best.total) best = { c, total };
  }
  return best?.c;
}

// How far below the best match a venue can score and still count as fitting about as well
// (L-022). Variety is only ever a choice between these.
const aboutAsGood = 5;

/**
 * The venues worth choosing between: no high-street chain while there's anywhere else (unless
 * money's tight), nothing clearly weaker than the best, and of those, the ones in the
 * neighbourhood they chose when there are any (L-023).
 */
function worthPicking(ranked: Ranked[], answers: Answers, areas: Area[]): Ranked[] {
  // The first is the best of the right kind (shape() in rankForStop), so measure from it, not the top score.
  const closeToFirst = (list: Ranked[]) => list.filter((c) => c.s >= list[0].s - aboutAsGood);
  const close = closeToFirst(withoutChains(ranked.filter((c) => !c.spare), answers));
  const area = areas.find((a) => a.slug === answers.area);
  const local = area ? close.filter((c) => inNeighbourhood(c.v, area)) : [];
  return local.length ? closeToFirst(local) : close;
}

function withoutChains(ranked: Ranked[], answers: Answers): Ranked[] {
  const others = answers.budget === 1 ? [] : ranked.filter((c) => !isHighStreetChain(c.v.name));
  return others.length ? others : ranked;
}

const looksAhead = 10; // picks weighed up at a stop, so a later stop can be what they asked for

/** What a later stop can be asked to be, the ones asked for by name first (L-020, L-022). */
type Ask = "lgbtq" | "rooftop" | "live" | "bar" | "music" | "room";
const asks: Record<Ask, { stop: (a: Answers) => Stop | null; has: (v: Venue, a: Answers, stop: Stop) => boolean }> = {
  lgbtq: { stop: (a) => activeStops(a).findLast((s) => wantsLgbtq(a, s)) ?? null, has: isLgbtq },
  rooftop: { stop: rooftopStop, has: (v) => Boolean(v.rooftop) },
  live: { stop: liveMusicStop, has: hasLiveMusic },
  bar: { stop: (a) => (activeStops(a).includes("drinks") && asksBar("drinks", a) ? "drinks" : null), has: (v, a, stop) => stopCell(stop, a)?.fits(v, 0) ?? false },
  music: { stop: musicStop, has: playsTheirMusic },
  room: { stop: roomStop, has: (v, a) => roomVibes(a).some((vibe) => hasRoomVibe(v, vibe)) },
};

/**
 * The night picks each stop in turn, so the best dinner or bar can be too far from the only
 * club that plays their music, or the only LGBTQ+ bar in the area (L-020, L-022). This keeps
 * the pick when the later stops can still be what they asked for, and otherwise takes the
 * best one from which they can.
 */
function pickLookingAhead(
  first: Ranked,
  ranked: Ranked[],
  i: number,
  before: Venue[],
  answers: Answers,
  venues: Venue[],
  areas: Area[],
  weekday: number,
  tonight: boolean,
): Ranked {
  const order = activeStops(answers);
  const later = order.slice(i + 1);
  // Only what a venue around here could be: if none is, every pick is the same.
  const ahead = (Object.keys(asks) as Ask[]).filter((ask) => {
    const stop = asks[ask].stop(answers);
    return (
      stop !== null &&
      later.includes(stop) &&
      venues.some((v) => stopTypes(stop, answers).includes(v.type) && asks[ask].has(v, answers, stop) && inChosenArea(v, answers, areas, wideAreaKm))
    );
  });
  const missed: Record<Ask, (stop: Stop, n: Ranked, next: Ranked[], been: Venue[]) => boolean> = {
    lgbtq: (stop, n, next) => Boolean(lgbtqNote(stop, answers, n.v, next)),
    rooftop: (stop, n) => rooftopStop(answers) === stop && !n.v.rooftop,
    live: (stop, n, next) => Boolean(liveMusicNote(stop, answers, n.v, next)),
    bar: (stop, n, next) => Boolean(barNote(stop, answers, n.v, n.closes, next)),
    music: (stop, n, next) => Boolean(musicNote(stop, answers, n.v, next)),
    room: (stop, n, next, been) => Boolean(roomNote(stop, answers, n.v, next, been)),
  };
  const leadsOn = (c: Ranked, at: number, seen: Venue[], needs: Ask[]): boolean => {
    const stop = order[at + 1];
    if (!stop) return true;
    const { leave } = stopEnd(order[at], c.arrive, c.closes, stop, answers.partySize, stayOf(answers, order[at]));
    const moved = answers.times?.[stop];
    const next = rankForStop(stop, answers, venues, areas, c.v, leave, weekday, tonight, answers.swaps?.[stop], false, moved ? nightMinutes(moved) : undefined);
    const swapped = next.find((n) => n.v.slug === answers.swaps?.[stop]);
    const been = [...seen, c.v];
    return (swapped ? [swapped] : next.filter((n) => !n.spare).slice(0, looksAhead)).some(
      (n) => !needs.some((ask) => missed[ask](stop, n, next, been)) && leadsOn(n, at + 1, been, needs),
    );
  };
  // Everything they asked for if one night can have it, otherwise as much as it can, in order.
  const wanted = [...ahead.map((_, k) => ahead.slice(0, ahead.length - k)), ...ahead.slice(1).map((ask) => [ask])];
  const choices = [first, ...withoutChains(ranked.filter((c) => c !== first && !c.spare), answers).slice(0, looksAhead)];
  for (const needs of wanted) {
    const found = choices.find((c) => leadsOn(c, i, before, needs));
    if (found) return found;
  }
  return first;
}

/** What a line about these venues may say: the guest's area and the venues' own, and live music only if it's there. */
function factsFor(answers: Answers, areas: Area[], venues: Venue[]) {
  return {
    areas,
    allowedAreas: [answers.area, ...venues.map((v) => v.areaSlug)].flatMap((slug) => labelsIn(shownArea(slug))),
    liveMusic: venues.some(hasLiveMusic),
    rooftop: venues.some((v) => v.rooftop),
    hidden: venues.some((v) => hasRoomVibe(v, "hidden")),
  };
}

/** Where a venue really is, for the line that sums up the night: the chosen neighbourhood when it's in it, else its own area. */
export function realArea(venue: Venue, answers: Answers, areas: Area[]): string {
  const centre = areas.find((a) => a.slug === answers.area);
  return centre && inNeighbourhood(venue, centre) ? shownArea(centre.slug) : venue.areaSlug;
}

/** What the line that sums up the night may say about its stops, in order (L-022). */
function nightFacts(answers: Answers, areas: Area[], stops: PlannedStop[]) {
  const venues = stops.map((s) => s.venue!);
  const outside = areas.some((a) => a.slug === answers.area) && venues.some((v) => realArea(v, answers, areas) !== shownArea(answers.area));
  const facts = factsFor(answers, areas, venues);
  return {
    ...facts,
    // "In Brixton" isn't true of a night with dinner in Clapham.
    allowedAreas: outside ? facts.allowedAreas.filter((slug) => shownArea(slug) !== shownArea(answers.area)) : facts.allowedAreas,
    rooftopDinner: stops.some((s) => slotStop(answers, s.stop) === "dinner" && s.venue!.rooftop),
    weekday: weekdayOf(answers.date),
  };
}

/** Claude's line on why a venue suits the night, checked before anyone reads it (reasons.ts). */
export function reasonShown(text: string | undefined, answers: Answers, areas: Area[], venue: Venue): string | undefined {
  return guestReason(text, factsFor(answers, areas, [venue]));
}

/**
 * The swaps to offer at each stop (L-014): within reach of the stops either side, and of
 * the pick itself when they're walking or chose a whole part of town, so a swap never
 * moves the night across London. High-street chains go last unless money's tight.
 */
function swapsFor(picks: { ranked: Ranked[]; pick: Ranked; preferred: Ranked[] }[], i: number, answers: Answers, areas: Area[]): Venue[] {
  const { ranked, pick, preferred } = picks[i];
  const reach = maxHopKm[answers.transport];
  const oneArea = areas.some((a) => a.slug === answers.area);
  const anchors = [picks[i - 1]?.pick.v, picks[i + 1]?.pick.v, answers.transport === "walk" || !oneArea ? pick.v : undefined];
  const near = (v: Venue) => anchors.every((a) => !a || distanceKm(a, v) <= Math.max(reach, distanceKm(a, pick.v)));
  const list = [...new Set([...preferred, ...ranked])].filter((c) => c !== pick && near(c.v)).map((c) => c.v);
  const ordered = answers.budget === 1 ? list : [...list.filter((v) => !isHighStreetChain(v.name)), ...list.filter((v) => isHighStreetChain(v.name))];
  return ordered.slice(0, alternativesShown);
}

/**
 * `today` (YYYY-MM-DD in London) turns on the "tonight" signals; leave it out to ignore them.
 * `curated` is Claude's choice: its picks win over the scored order when they fit (the
 * guest's own swaps win over both), and its reasons replace the generated ones.
 */
export function buildPlan(answers: Answers, venues: Venue[], areas: Area[], today?: string, curated?: Curated): Plan {
  const weekday = weekdayOf(answers.date);
  const tonight = answers.date === today;
  const stops: PlannedStop[] = [];
  const picks: { ranked: Ranked[]; pick: Ranked; preferred: Ranked[] }[] = [];
  let prev: Venue | null = null;
  let clockNow = nightMinutes(answers.start);

  const order = nightOrder(answers);
  // In a night the guest has reshaped, no venue turns up twice.
  const taken = (stop: Slot) =>
    answers.order ? new Set([...order.filter((s) => s !== stop).map((s) => answers.swaps?.[s]), ...stops.map((s) => s.venue?.slug)]) : null;
  for (const [i, stop] of order.entries()) {
    const kind = slotStop(answers, stop);
    const extra = isExtra(stop) ? answers.extras?.[stop] : undefined;
    const next = order[i + 1] && slotStop(answers, order[i + 1]);
    const label = slotLabel(answers, stop);
    const gap = prev && (prev.own || extra?.place) ? ownPlaceGap : 0;
    const earliest = clockNow + gap;
    /** The stop before ends to fit this one's start: a booking they moved, or the hour or half hour we chose. */
    const fitBefore = (arrive: number, travelMinutes: number) => {
      const before = stops.findLast((s) => s.venue && s.leave !== undefined);
      if (!before || before.untilLate) return;
      before.leave =
        at === undefined
          ? settle({ leave: before.leave!, closes: before.closes! }, arrive, gap + travelMinutes)
          : leaveInTime({ arrive: before.arrive, leave: before.leave! }, arrive, travelMinutes);
    };
    const moved = answers.times?.[stop];
    const at = moved ? nightMinutes(moved) : undefined;
    if (extra?.place) {
      const centre = areas.find((a) => a.slug === answers.area);
      const own = ownPlace(stop, extra, prev ?? (centre ? { ...centre, areaSlug: centre.slug } : null));
      const arrive = at ?? arriveAt(kind, earliest, 0, prev === null);
      const closes = closingTimeIfOpen(own, weekday, arrive, 15) ?? arrive + extraMinutes;
      const { leave, untilLate } = stopEnd(kind, arrive, closes, next, answers.partySize, stayOf(answers, stop));
      fitBefore(arrive, 0);
      picks.push({ ranked: [], pick: { v: own, travel: undefined, arrive, closes, s: 0 }, preferred: [] });
      stops.push({ stop, label, arrive, venue: own, leave, untilLate, closes, alternatives: [] });
      prev = own;
      clockNow = leave;
      continue;
    }
    const keep = answers.swaps?.[stop];
    const used = taken(stop);
    const pool = used ? venues.filter((v) => v.slug === keep || !used.has(v.slug)) : venues;
    const ranked = isExtra(stop)
      ? rankExtra(stop, extra ?? { stop: kind, label }, answers, pool, areas, prev, earliest, weekday, keep, at)
      : rankForStop(stop, answers, pool, areas, prev, earliest, weekday, tonight, keep, false, at);

    const bySlug = (slug?: string) => (slug ? ranked.find((c) => c.v.slug === slug) : undefined);
    const asPick = (c: Ranked | undefined) => (c?.spare ? undefined : c); // the guest can swap to a spare; we don't choose one (L-020)
    const wholePartOfTown = i === 0 && !answers.order && order.length > 1 && !areas.some((a) => a.slug === answers.area);
    const swapped = bySlug(answers.swaps?.[stop]);
    const best =
      swapped ??
      asPick(bySlug(curated?.picks?.[stop])) ??
      (wholePartOfTown ? bestStart(ranked, activeStops(answers), answers, venues, areas, weekday, tonight) : undefined) ??
      (isExtra(stop) ? undefined : worthPicking(ranked, answers, areas)[0]) ??
      ranked[0];
    const pick =
      best && !swapped && !answers.order
        ? pickLookingAhead(best, ranked, i, stops.flatMap((s) => (s.venue ? [s.venue] : [])), answers, venues, areas, weekday, tonight)
        : best;

    if (!pick) {
      stops.push({ stop, label, arrive: arriveAt(kind, earliest, 0, prev === null), venue: null, alternatives: [] });
      continue;
    }

    const { leave, untilLate } = stopEnd(kind, pick.arrive, pick.closes, next, answers.partySize, stayOf(answers, stop));
    fitBefore(pick.arrive, pick.travel?.minutes ?? 0);
    const aiReason = reasonShown(curated?.reasons?.[pick.v.slug], answers, areas, pick.v);
    picks.push({ ranked, pick, preferred: (curated?.alternatives?.[stop] ?? []).map(bySlug).filter((c): c is Ranked => Boolean(c)) });
    stops.push({
      stop,
      label,
      arrive: pick.arrive,
      venue: pick.v,
      leave,
      untilLate,
      closes: pick.closes,
      travel: pick.travel,
      reason: aiReason ?? reasonFor(pick.v, kind, answers),
      alternatives: [], // filled in below, once the stops either side are known
      // A stop they added themselves is where they asked for: nothing to explain.
      note: isExtra(stop)
        ? undefined
        : (cuisineNote(stop, answers, pick.v, ranked) ??
          lgbtqNote(stop, answers, pick.v, ranked) ??
          rooftopNote(stop, answers, venues, areas, prev, earliest, weekday, tonight, ranked) ??
          liveMusicNote(stop, answers, pick.v, ranked) ??
          musicNote(stop, answers, pick.v, ranked) ??
          barNote(stop, answers, pick.v, pick.closes, ranked) ??
          roomNote(stop, answers, pick.v, ranked, stops.flatMap((s) => (s.venue && s.stop !== "club" ? [s.venue] : []))) ??
          areaNote(answers, areas, pick.v, ranked)),
    });
    prev = pick.v;
    clockNow = leave;
  }

  const filled = stops.filter((s) => s.venue);
  for (const [i, s] of filled.entries()) s.alternatives = swapsFor(picks, i, answers, areas);

  // Claude's summary describes the venues it picked: gone once any of them has changed.
  const asPicked = !answers.order && filled.every((s) => !curated?.picks?.[s.stop] || curated.picks[s.stop] === s.venue!.slug);
  const intro = asPicked ? guestIntro(curated?.intro, nightFacts(answers, areas, filled)) : undefined;
  return { answers, weekday, stops, intro };
}

// ---------- The shortlist Claude chooses from ----------

export type ShortlistEntry = {
  venue: Venue;
  arrive: number;
  closes: number;
  score: number;
};

/** A small, seeded random number generator, so the same guest and search get the same sample. */
function seeded(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/**
 * For each stop: venues open when the guest would arrive, in the area, within budget.
 * Only ones that fit about as well as the best (L-022). The best `top` by score, plus
 * `explore` drawn at random from the next `pool`, so Claude sees some less obvious places
 * and every guest doesn't get the same night.
 * Timing comes from the plan the scored order would make.
 */
export function shortlist(
  answers: Answers,
  venues: Venue[],
  areas: Area[],
  seed: string,
  opts: { top?: number; explore?: number; pool?: number; today?: string } = {},
): Map<Stop, ShortlistEntry[]> {
  const { top = 10, explore = 8, pool = 40, today } = opts;
  const base = buildPlan(answers, venues, areas, today);
  const weekday = base.weekday;
  const rand = seeded(seed);
  const out = new Map<Stop, ShortlistEntry[]>();

  for (const planned of base.stops) {
    const stop = planned.stop;
    if (isExtra(stop)) continue; // the guest's own, chosen in the chat
    // No previous stop, so this is everything in the chosen area; buildPlan() later
    // passes over a pick that turns out too far from the stop before.
    // Walking around a whole part of town, it's everything a short walk from the scored
    // night's stop, so Claude can't pick dinner in Victoria and a bar in Soho (L-014).
    const around = answers.transport === "walk" && !areas.some((a) => a.slug === answers.area) ? planned.venue : null;
    const all = rankForStop(stop, answers, venues, areas, around, planned.arrive, weekday, answers.date === today, undefined, false, planned.arrive);
    const ranked = worthPicking(all, answers, areas);
    const head = ranked.slice(0, top);
    const rest = ranked.slice(top, top + pool);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    out.set(
      stop,
      [...head, ...rest.slice(0, explore)].map((c) => ({
        venue: c.v,
        arrive: c.arrive,
        closes: c.closes,
        score: c.s,
      })),
    );
  }
  return out;
}
