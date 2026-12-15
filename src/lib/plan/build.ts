import { usualBusyness } from "@/lib/booking/links";
import { friendlyTime, clock, priceLine, toMinutes, weekdayOf } from "@/lib/format";
import {
  cuisineLabel,
  cuisinePattern,
  impliedTags,
  maxHopKm,
  stopOrder,
  vibeOptions,
  wantedMusic,
  wantedTags,
  type Answers,
  type Energy,
  type Stop,
} from "@/lib/plan/answers";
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
    stop === "club" ? "dancing" : answers.energy === "dancing" && answers.stops.includes("club") ? "buzzy" : answers.energy;
  const tier = answers.budget <= 1 ? 1 : answers.budget === 2 ? 2 : 3;
  const bar: VenueType[] = ["bar"];
  if (energy === "chilled") {
    return tier < 3
      ? { energy, tier, types: bar, label: "a relaxed cocktail or wine bar", fits: (v) => isCocktailBar(v) && !isPub(v) && !v.vibeTags.includes("rowdy") && v.ai?.energy !== "dancing" }
      : { energy, tier, types: bar, label: "a hotel or rooftop cocktail bar", fits: (v) => (isHotelBar(v) || Boolean(v.rooftop)) && !isPub(v) };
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
//   around 11pm. The bar must be open for at least 1.5 hours after arrival.
//   Drinks as the last stop: no end time ("until late").
//   Dancing: until it closes.
export function dinnerMinutes(partySize: number): number {
  return partySize <= 2 ? 90 : partySize <= 5 ? 120 : 150;
}
const drinksBeforeDancing = { min: 90, max: 120 };
const lateStopAround = toMinutes("23:00");

function minOpenAfterArrival(stop: Stop, partySize: number, next?: Stop): number {
  if (stop === "dinner") return dinnerMinutes(partySize);
  if (stop === "drinks") return next ? drinksBeforeDancing.min : 60;
  return 90;
}

/** When a stop ends, and whether it has no set end ("until late"). `next` is the stop after it, if any. */
export function stopEnd(
  stop: Stop,
  arrive: number,
  closes: number,
  next: Stop | undefined,
  partySize: number,
): { leave: number; untilLate?: boolean } {
  if (stop === "dinner") return { leave: arrive + dinnerMinutes(partySize) };
  if (stop === "drinks" && next) {
    const target = Math.round((lateStopAround - arrive) / 15) * 15;
    const minutes = Math.min(closes - arrive, Math.max(drinksBeforeDancing.min, Math.min(drinksBeforeDancing.max, target)));
    return { leave: arrive + minutes };
  }
  if (stop === "drinks") return { leave: closes, untilLate: true };
  return { leave: closes };
}
const clubsFillFrom = toMinutes("22:30");
// "In the area" (L-002): within this distance of the neighbourhood's centre. When nothing
// fits there, a stop may come from up to wideAreaKm away, with a note saying so.
export const areaRadiusKm = 1.3;
export const wideAreaKm = 1.8;
const alternativesShown = 4; // swipe through the top pick and up to four more (spec 8.2)

export type Travel = {
  mode: "walk" | "tube" | "cab";
  minutes: number;
  km: number;
};

export type PlannedStop = {
  stop: Stop;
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

export type Plan = {
  answers: Answers;
  weekday: number;
  stops: PlannedStop[];
  intro?: string;
};

/** Claude's choices for a plan, from src/lib/ai/curate.ts. Every field is optional. */
export type Curated = {
  picks?: Partial<Record<Stop, string>>;
  alternatives?: Partial<Record<Stop, string[]>>;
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
  return answers.stops.includes("drinks") ? "drinks" : answers.stops.includes("dinner") ? "dinner" : null;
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

type When = { weekday: number; arrive: number; tonight: boolean; centre?: { lat: number; lng: number } };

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
  if (answers.vibes.includes("hidden") && j.chain) s -= 6;
  return s;
}

export function score(venue: Venue, stop: Stop, answers: Answers, prev: Venue | null, when: When): number {
  const wanted = wantedTags(answers);
  const implied = impliedTags(answers);
  let s = 0;
  s += 3 * venue.vibeTags.filter((t) => wanted.includes(t)).length;
  s += 2 * venue.vibeTags.filter((t) => implied.includes(t)).length;
  s += judgementScore(venue, stop, answers);
  const music = wantedMusic(answers, stop);
  if (music) {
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
  if (venue.verified) s += 2;
  if (venue.rating !== undefined) s += 1.5 * (venue.rating - 7.5);
  if (prev) s -= (answers.transport === "walk" ? 3 : answers.transport === "tube" ? 1.5 : 0.5) * distanceKm(prev, venue);
  s += bookingScore(venue, stop, answers, when);
  return s;
}

function reasonFor(venue: Venue, stop: Stop, answers: Answers, closes: number, travel?: Travel): string {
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
  };
  const vibeLabels = venue.vibeTags
    .filter((t) => wanted.includes(t) && labels[t])
    .map((t) => labels[t] ?? vibeOptions.find((v) => v.value === t)?.label.toLowerCase());
  const parts: string[] = [];
  if (vibeLabels.length) parts.push(capitalise([...new Set(vibeLabels)].slice(0, 2).join(" and ")));
  const music = wantedMusic(answers, stop);
  if (music && venue.musicTags.includes(music)) parts.push("plays what you asked for");
  if (stop === "dinner" && matchesCuisine(venue, cuisinePattern(answers)) && venue.cuisine)
    parts.push(`${venue.cuisine.toLowerCase()} as you asked`);
  if (venue.rating !== undefined && venue.rating >= 8.5) parts.push(`rated ${venue.rating.toFixed(1)} out of 10 on Foursquare`);
  if (travel) parts.push(travelPhrase(travel));
  parts.push(`open until ${friendlyTime(clock(closes))}`);
  return capitalise(parts.join(", ")) + ".";
}

function travelPhrase(t: Travel): string {
  if (t.mode === "walk") return `${t.minutes} minutes' walk from your last stop`;
  return t.mode === "cab" ? "a short cab from your last stop" : "a short hop on the Tube from your last stop";
}

// Arrivals land on the quarter hour (9.45pm, not 9.40pm), so the plan reads cleanly.
function roundUpToQuarter(minutes: number): number {
  return Math.ceil(minutes / 15) * 15;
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
): Ranked[] {
  const hop = maxHopKm[answers.transport];
  const order = stopOrder.filter((s) => answers.stops.includes(s));
  const minStay = minOpenAfterArrival(stop, answers.partySize, order[order.indexOf(stop) + 1]);
  const pattern = stop === "dinner" ? cuisinePattern(answers) : null;
  const centre = areas.find((a) => a.slug === answers.area);
  const cell = stopCell(stop, answers);
  const types = stopTypes(stop, answers);

  const rank = (wide: boolean): Ranked[] => {
    let ranked = venues
      .filter((v) => v.slug === keep || types.includes(v.type))
      // Fast food isn't dinner out, even when its main category is a cuisine (a Taco Bell).
      .filter((v) => stop !== "dinner" || v.slug === keep || !(v.categories ?? []).some((c) => fastFood.test(c)))
      // The guest's own swap (`keep`) stays whatever its price, place or setting.
      .filter((v) => v.slug === keep || anyPrice || withinBudget(v, answers))
      // Every stop in the chosen area, each leg within reach (L-002).
      .filter(
        (v) =>
          v.slug === keep ||
          (inChosenArea(v, answers, areas, wide ? wideAreaKm : areaRadiusKm) && (!prev || distanceKm(prev, v) <= (wide ? hop * 1.5 : hop))),
      )
      .map((v) => {
        const travel: Travel | undefined = prev ? estimateTravel(prev, v, answers.transport) : undefined;
        const arrive = roundUpToQuarter(earliest + (travel?.minutes ?? 0));
        const closes = closingTimeIfOpen(v, weekday, arrive, minStay);
        const s = closes === null ? 0 : score(v, stop, answers, prev, { weekday, arrive, tonight, centre }) + (cell?.fits(v, closes) ? 5 : 0);
        return { v, travel, arrive, closes, s };
      })
      .filter((c): c is Ranked => c.closes !== null)
      .sort((a, b) => b.s - a.s || a.v.name.localeCompare(b.v.name));
    // Cuisine is a must (L-001): only restaurants whose main cuisine was asked for, when any fits.
    if (pattern) {
      const fits = ranked.filter((c) => c.v.slug === keep || matchesCuisine(c.v, pattern));
      if (fits.some((c) => c.v.slug !== keep)) ranked = fits;
    }
    // Rooftop means a rooftop at its one stop (L-010): only rooftops, when any fits.
    if (rooftopStop(answers) === stop) {
      const roofs = ranked.filter((c) => c.v.rooftop || c.v.slug === keep);
      if (roofs.some((c) => c.v.rooftop)) ranked = roofs;
    }
    // The kind of venue energy and budget call for (spec 7.2), after a rooftop they asked for. Only that kind when
    // there's enough of it for a pick and two alternatives; otherwise that kind first, then the rest (a club when no
    // late DJ bar is open), so a swap is always on offer.
    if (cell) {
      const fit = (c: Ranked) => c.v.slug === keep || cell.fits(c.v, c.closes);
      const fits = ranked.filter(fit);
      const typed = ranked.filter((c) => c.v.slug === keep || cell.types.includes(c.v.type));
      const pool = typed.filter((c) => c.v.slug !== keep).length >= 3 ? typed : ranked;
      ranked = fits.filter((c) => c.v.slug !== keep).length >= 3 ? fits : [...fits, ...pool.filter((c) => !fit(c))];
    }
    // Budget is the level chosen (L-007): one below only when nothing at the level fits.
    if (!anyPrice && ranked.some((c) => c.v.priceBand === answers.budget)) {
      ranked = ranked.filter((c) => c.v.slug === keep || c.v.priceBand === undefined || c.v.priceBand >= answers.budget);
    }
    return ranked;
  };

  // Nothing (or not the cuisine asked for) right in the area: look a little wider, unless
  // they're walking, when the night stays put. buildPlan() says so in a note either way.
  const complete = (list: Ranked[]) => list.some((c) => c.v.slug !== keep && (!pattern || matchesCuisine(c.v, pattern)));
  const strict = rank(false);
  if (complete(strict) || (answers.transport === "walk" && strict.length > 0)) return strict;
  const wide = rank(true);
  return complete(wide) || strict.length === 0 ? wide : strict;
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
function cuisineNote(stop: Stop, answers: Answers, venue: Venue): PlannedStop["note"] {
  const pattern = stop === "dinner" ? cuisinePattern(answers) : null;
  if (!pattern || matchesCuisine(venue, pattern)) return undefined;
  return {
    line: `We couldn't find ${cuisineLabel(answers).toLowerCase().replace(/, ([^,]*)$/, " or $1")} near here that's open then and in your budget, so this is the best fit instead.`,
  };
}

/** The pick is just outside the chosen neighbourhood, because nothing fitted inside it (L-002). */
function areaNote(answers: Answers, areas: Area[], venue: Venue): PlannedStop["note"] {
  const area = areas.find((a) => a.slug === answers.area);
  if (!area || inChosenArea(venue, answers, areas)) return undefined;
  return { line: `Nothing that fits was open right in ${area.name} then, so this one is just outside.` };
}

export type TimedStop = {
  stop: Stop;
  arrive: number;
  leave: number;
  untilLate?: boolean;
  closes: number;
  travel?: Travel;
  fits: boolean; // false when this venue isn't open long enough at this time
};

/**
 * The night's times for a chosen venue at each stop, by the same rules as buildPlan():
 * travel from the last stop, arrival on the quarter hour, spec 7.3 stays. Runs in the
 * browser too, so swiping to another venue updates the times straight away. A stop
 * with no venue keeps its slot but doesn't move the clock, as in buildPlan().
 */
export function retime(answers: Answers, chosen: { stop: Stop; venue: Venue | null }[], weekday: number): (TimedStop | null)[] {
  let prev: Venue | null = null;
  const start = toMinutes(answers.start);
  let clockNow = start;
  const out: (TimedStop | null)[] = [];
  for (const [i, { stop, venue }] of chosen.entries()) {
    if (!venue) {
      out.push(null);
      continue;
    }
    const earliest = stop === "club" ? Math.max(clockNow, clubsFillFrom) : clockNow;
    const travel = prev ? estimateTravel(prev, venue, answers.transport) : undefined;
    // A booking moved to another time (spec 13.6) sets this stop's arrival; the stop
    // before ends in time to get there, and the rest of the night follows.
    const booked = answers.times?.[stop];
    let arrive = roundUpToQuarter(earliest + (travel?.minutes ?? 0));
    if (booked) {
      const at = toMinutes(booked);
      arrive = at < start - 120 ? at + 1440 : at;
      const before = out.findLast((t): t is TimedStop => t !== null);
      if (before && !before.untilLate) before.leave = Math.max(before.arrive + 30, Math.min(before.leave, arrive - (travel?.minutes ?? 0)));
    }
    const next = chosen[i + 1]?.stop;
    const minStay = minOpenAfterArrival(stop, answers.partySize, next);
    const open = closingTimeIfOpen(venue, weekday, arrive, minStay);
    const closes = open ?? arrive + minStay;
    const end = stopEnd(stop, arrive, closes, next, answers.partySize);
    prev = venue;
    clockNow = end.leave;
    out.push({ stop, arrive, ...end, closes, travel, fits: open !== null });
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
  const start = stop === "club" ? Math.max(earliest, clubsFillFrom) : earliest;
  return rankForStop(stop, answers, venues, areas, prev, start, weekdayOf(answers.date), answers.date === today).map((c) => ({
    venue: c.v,
    arrive: c.arrive,
    closes: c.closes,
    score: c.s,
  }));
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
  let prev: Venue | null = null;
  let clockNow = toMinutes(answers.start);

  const order = stopOrder.filter((s) => answers.stops.includes(s));
  for (const [i, stop] of order.entries()) {
    const earliest = stop === "club" ? Math.max(clockNow, clubsFillFrom) : clockNow;
    const ranked = rankForStop(stop, answers, venues, areas, prev, earliest, weekday, tonight, answers.swaps?.[stop]);

    const bySlug = (slug?: string) => (slug ? ranked.find((c) => c.v.slug === slug) : undefined);
    const pick = bySlug(answers.swaps?.[stop]) ?? bySlug(curated?.picks?.[stop]) ?? ranked[0];

    if (!pick) {
      stops.push({ stop, arrive: earliest, venue: null, alternatives: [] });
      continue;
    }

    const { leave, untilLate } = stopEnd(stop, pick.arrive, pick.closes, order[i + 1], answers.partySize);
    const aiReason = curated?.reasons?.[pick.v.slug];
    const aiAlternatives = (curated?.alternatives?.[stop] ?? []).map(bySlug).filter((c): c is Ranked => Boolean(c) && c !== pick);
    const alternatives = [...new Set([...aiAlternatives, ...ranked.filter((c) => c !== pick)])].slice(0, alternativesShown);
    stops.push({
      stop,
      arrive: pick.arrive,
      venue: pick.v,
      leave,
      untilLate,
      closes: pick.closes,
      travel: pick.travel,
      reason: aiReason
        ? `${aiReason.replace(/\s*$/, "")} Open until ${friendlyTime(clock(pick.closes))}.`
        : reasonFor(pick.v, stop, answers, pick.closes, pick.travel),
      alternatives: alternatives.map((c) => c.v),
      note:
        cuisineNote(stop, answers, pick.v) ??
        rooftopNote(stop, answers, venues, areas, prev, earliest, weekday, tonight, ranked) ??
        areaNote(answers, areas, pick.v),
    });
    prev = pick.v;
    clockNow = leave;
  }

  return { answers, weekday, stops, intro: curated?.intro };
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
 * The best `top` by score, plus `explore` drawn at random from the next `pool`, so
 * Claude sees some less obvious places and every guest doesn't get the same night.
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
    // No previous stop, so this is everything in the chosen area; buildPlan() later
    // passes over a pick that turns out too far from the stop before.
    const ranked = rankForStop(stop, answers, venues, areas, null, planned.arrive, weekday, answers.date === today);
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
