import { usualBusyness } from "@/lib/booking/links";
import { friendlyTime, clock, nightMinutes, priceLine, toMinutes, weekdayOf } from "@/lib/format";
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
import { isHighStreetChain } from "@/lib/plan/chains";
import { fitPoints } from "@/lib/plan/fit";
import { holidayOn } from "@/lib/plan/holidays";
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

function minOpenAfterArrival(stop: Stop, partySize: number, arrive: number, next?: Stop): number {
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
): { leave: number; untilLate?: boolean } {
  if (stop === "dinner") return { leave: arrive + dinnerMinutes(partySize) };
  if (stop === "drinks" && next) {
    const target = Math.round((lateStopAround - arrive) / 15) * 15;
    const minutes = Math.min(closes - arrive, Math.max(leastDrinks(arrive), Math.min(drinksBeforeDancing.max, target)));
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
const startsTried = 15; // first stops weighed up when the area is a whole part of town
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

/** Which stop a Live music answer applies to (L-014): drinks when the night has them, else dinner. */
export function liveMusicStop(answers: Answers): Stop | null {
  if (!answers.vibes.includes("live-music")) return null;
  return answers.stops.includes("drinks") ? "drinks" : answers.stops.includes("dinner") ? "dinner" : null;
}

/** An LGBTQ+ venue (D-58): Foursquare's own category, or tagged by hand (venues.ts). */
export function isLgbtq(venue: Pick<Venue, "vibeTags">): boolean {
  return venue.vibeTags.includes("lgbtq");
}

/** Whether an LGBTQ+ answer applies to this stop: the drinks and the late stop, or dinner when that's the whole night. */
export function wantsLgbtq(answers: Answers, stop: Stop): boolean {
  return answers.vibes.includes("lgbtq") && (stop !== "dinner" || answers.stops.length === 1);
}

/** Known for live music. Never a promise for one night: we don't hold line-ups (L-005). */
export function hasLiveMusic(venue: Venue): boolean {
  return venue.vibeTags.includes("live-music") || venue.musicTags.includes("live-jazz");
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
  if (venue.verified) s += 2;
  // A high-street chain only when there's little better, or money's tight (L-014).
  if (isHighStreetChain(venue.name)) s -= answers.vibes.includes("hidden") ? 6 : answers.budget === 1 ? 1 : 4;
  if (venue.websiteGone) s -= 4; // it may have closed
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
  if (travel) parts.push(travelPhrase(travel));
  if (!parts.length && holidayOn(answers.date)) parts.push(venue.description.replace(/\.$/, ""));
  // On a holiday the usual hours aren't a promise; the plan's notice covers them.
  if (!holidayOn(answers.date)) parts.push(`open until ${friendlyTime(clock(closes))}`);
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
  at?: number, // the arrival time, when the guest moved this booking (spec 13.6)
): Ranked[] {
  const hop = maxHopKm[answers.transport];
  const order = stopOrder.filter((s) => answers.stops.includes(s));
  const nextStop = order[order.indexOf(stop) + 1];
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
          (inChosenArea(v, answers, areas, wide ? wideAreaKm : areaRadiusKm) && (!prev || distanceKm(prev, v) <= (wide ? hop * 1.5 : hop))),
      )
      .map((v) => {
        const travel: Travel | undefined = prev ? estimateTravel(prev, v, answers.transport) : undefined;
        const arrive = at ?? roundUpToQuarter(earliest + (travel?.minutes ?? 0));
        const minStay = minOpenAfterArrival(stop, answers.partySize, arrive, nextStop);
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
    // The kind of venue energy and budget call for (spec 7.2), after a rooftop they asked for. Only that kind when
    // there's enough of it for a pick and two alternatives; otherwise that kind first, then the rest (a club when no
    // late DJ bar is open), so a swap is always on offer.
    // With the 0 to 3 scores, live music they asked for comes before the kind of bar (L-015).
    if (cell && !(asksLive && ranked.some((c) => c.v.fit && hasLiveMusic(c.v)))) {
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
  const wantsLive = liveMusicStop(answers) === stop;
  const complete = (list: Ranked[]) =>
    list.some((c) => c.v.slug !== keep && (!pattern || matchesCuisine(c.v, pattern)) && (!wantsLive || hasLiveMusic(c.v)) && (!asksLgbtq || isLgbtq(c.v)));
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
function cuisineNote(stop: Stop, answers: Answers, venue: Venue): PlannedStop["note"] {
  const pattern = stop === "dinner" ? cuisinePattern(answers) : null;
  if (!pattern || matchesCuisine(venue, pattern)) return undefined;
  return {
    line: `We couldn't find ${cuisineLabel(answers).toLowerCase().replace(/, ([^,]*)$/, " or $1")} near here that's open then and in your budget, so this is the best fit instead.`,
  };
}

/** They asked for live music and nowhere known for it fits this stop (L-014): say so, never pretend. */
function liveMusicNote(stop: Stop, answers: Answers, venue: Venue): PlannedStop["note"] {
  if (liveMusicStop(answers) !== stop || hasLiveMusic(venue)) return undefined;
  const noun = stop === "dinner" ? "a restaurant" : "a bar";
  return { line: `We couldn't find ${noun} known for live music near here that fits your night, so this is the best fit without it.` };
}

/** They asked for LGBTQ+ and nowhere fits this stop (D-58): say so, never pretend. */
function lgbtqNote(stop: Stop, answers: Answers, venue: Venue): PlannedStop["note"] {
  if (!wantsLgbtq(answers, stop) || isLgbtq(venue)) return undefined;
  const noun = stop === "dinner" ? "restaurant" : stop === "club" ? "club" : "bar";
  return { line: `We couldn't find an LGBTQ+ ${noun} near here that fits your night, so this is the best fit instead. Soho has the most to choose from.` };
}

/** The pick is just outside the chosen neighbourhood, because nothing fitted inside it (L-002). */
function areaNote(answers: Answers, areas: Area[], venue: Venue): PlannedStop["note"] {
  const area = areas.find((a) => a.slug === answers.area);
  if (!area || inChosenArea(venue, answers, areas)) return undefined;
  return { line: `Nothing that fits was open right in ${area.name} then, so this one is just outside.` };
}

/** The stop before ends in time to get to a booking that was moved. */
function leaveInTime(before: { arrive: number; leave: number }, arrive: number, travelMinutes: number): number {
  return Math.max(before.arrive + 30, Math.min(before.leave, arrive - travelMinutes));
}

/** The least time a stop needs before a booking at the next one, or the two clash. */
const shortestStay = (stop: Stop) => (stop === "dinner" ? 60 : 30);

/** The earliest a stop can be booked for, given the stop before it. */
export function earliestAfter(before: Pick<TimedStop, "stop" | "arrive">, travelMinutes: number): number {
  return before.arrive + shortestStay(before.stop) + travelMinutes;
}

export type TimedStop = {
  stop: Stop;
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
 * travel from the last stop, arrival on the quarter hour, spec 7.3 stays. Runs in the
 * browser too, so swiping to another venue updates the times straight away. A stop
 * with no venue keeps its slot but doesn't move the clock, as in buildPlan().
 */
export function retime(answers: Answers, chosen: { stop: Stop; venue: Venue | null }[], weekday: number): (TimedStop | null)[] {
  let prev: Venue | null = null;
  let clockNow = nightMinutes(answers.start);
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
    let clash = false;
    if (booked) {
      arrive = nightMinutes(booked);
      const before = out.findLast((t): t is TimedStop => t !== null);
      if (before) clash = arrive < earliestAfter(before, travel?.minutes ?? 0);
      if (before && !before.untilLate) before.leave = leaveInTime(before, arrive, travel?.minutes ?? 0);
    }
    const next = chosen[i + 1]?.stop;
    const minStay = minOpenAfterArrival(stop, answers.partySize, arrive, next);
    const open = closingTimeIfOpen(venue, weekday, arrive, minStay);
    const closes = open ?? arrive + minStay;
    const end = stopEnd(stop, arrive, closes, next, answers.partySize);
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
  const start = stop === "club" ? Math.max(earliest, clubsFillFrom) : earliest;
  return rankForStop(stop, answers, venues, areas, prev, start, weekdayOf(answers.date), answers.date === today).map((c) => ({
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
  for (const c of ranked.slice(0, startsTried)) {
    let total = c.s;
    let prev = c.v;
    let clockNow = stopEnd(order[0], c.arrive, c.closes, order[1], answers.partySize).leave;
    for (const [i, stop] of order.entries()) {
      if (i === 0) continue;
      const earliest = stop === "club" ? Math.max(clockNow, clubsFillFrom) : clockNow;
      const next = rankForStop(stop, answers, venues, areas, prev, earliest, weekday, tonight, answers.swaps?.[stop]);
      const top = next.find((n) => n.v.slug === answers.swaps?.[stop]) ?? next[0];
      if (!top) {
        total -= 20;
        continue;
      }
      total += top.s + Math.min(next.length - 1, 2); // and somewhere to swap to
      if (liveMusicStop(answers) === stop && !hasLiveMusic(top.v)) total -= 10;
      if (rooftopStop(answers) === stop && !top.v.rooftop) total -= 10;
      prev = top.v;
      clockNow = stopEnd(stop, top.arrive, top.closes, order[i + 1], answers.partySize).leave;
    }
    if (!best || total > best.total) best = { c, total };
  }
  return best?.c;
}

/** What a line about these venues may say: the guest's area and the venues' own, and live music only if it's there. */
function factsFor(answers: Answers, areas: Area[], venues: Venue[]) {
  return { areas, allowedAreas: [answers.area, ...venues.map((v) => v.areaSlug)], liveMusic: venues.some(hasLiveMusic) };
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
  const holiday = holidayOn(answers.date);
  const stops: PlannedStop[] = [];
  const picks: { ranked: Ranked[]; pick: Ranked; preferred: Ranked[] }[] = [];
  let prev: Venue | null = null;
  let clockNow = nightMinutes(answers.start);

  const order = stopOrder.filter((s) => answers.stops.includes(s));
  for (const [i, stop] of order.entries()) {
    const earliest = stop === "club" ? Math.max(clockNow, clubsFillFrom) : clockNow;
    const moved = answers.times?.[stop];
    const at = moved ? nightMinutes(moved) : undefined;
    const ranked = rankForStop(stop, answers, venues, areas, prev, earliest, weekday, tonight, answers.swaps?.[stop], false, at);

    const bySlug = (slug?: string) => (slug ? ranked.find((c) => c.v.slug === slug) : undefined);
    const wholePartOfTown = i === 0 && order.length > 1 && !areas.some((a) => a.slug === answers.area);
    const pick =
      bySlug(answers.swaps?.[stop]) ??
      bySlug(curated?.picks?.[stop]) ??
      (wholePartOfTown ? bestStart(ranked, order, answers, venues, areas, weekday, tonight) : undefined) ??
      ranked[0];

    if (!pick) {
      stops.push({ stop, arrive: earliest, venue: null, alternatives: [] });
      continue;
    }

    const { leave, untilLate } = stopEnd(stop, pick.arrive, pick.closes, order[i + 1], answers.partySize);
    if (at !== undefined) {
      const before = stops.findLast((s) => s.venue && s.leave !== undefined && !s.untilLate);
      if (before) before.leave = leaveInTime({ arrive: before.arrive, leave: before.leave! }, pick.arrive, pick.travel?.minutes ?? 0);
    }
    const aiReason = reasonShown(curated?.reasons?.[pick.v.slug], answers, areas, pick.v);
    picks.push({ ranked, pick, preferred: (curated?.alternatives?.[stop] ?? []).map(bySlug).filter((c): c is Ranked => Boolean(c)) });
    stops.push({
      stop,
      arrive: pick.arrive,
      venue: pick.v,
      leave,
      untilLate,
      closes: pick.closes,
      travel: pick.travel,
      reason: aiReason
        ? holiday
          ? aiReason
          : `${aiReason} Open until ${friendlyTime(clock(pick.closes))}.`
        : reasonFor(pick.v, stop, answers, pick.closes, pick.travel),
      alternatives: [], // filled in below, once the stops either side are known
      note:
        cuisineNote(stop, answers, pick.v) ??
        lgbtqNote(stop, answers, pick.v) ??
        rooftopNote(stop, answers, venues, areas, prev, earliest, weekday, tonight, ranked) ??
        liveMusicNote(stop, answers, pick.v) ??
        areaNote(answers, areas, pick.v),
    });
    prev = pick.v;
    clockNow = leave;
  }

  const filled = stops.filter((s) => s.venue);
  for (const [i, s] of filled.entries()) s.alternatives = swapsFor(picks, i, answers, areas);

  // Claude's summary describes the venues it picked: gone once any of them has changed.
  const asPicked = filled.every((s) => !curated?.picks?.[s.stop] || curated.picks[s.stop] === s.venue!.slug);
  const intro = asPicked ? guestIntro(curated?.intro, factsFor(answers, areas, filled.map((s) => s.venue!))) : undefined;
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
    // Walking around a whole part of town, it's everything a short walk from the scored
    // night's stop, so Claude can't pick dinner in Victoria and a bar in Soho (L-014).
    const around = answers.transport === "walk" && !areas.some((a) => a.slug === answers.area) ? planned.venue : null;
    const ranked = rankForStop(stop, answers, venues, areas, around, planned.arrive, weekday, answers.date === today, undefined, false, planned.arrive);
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
