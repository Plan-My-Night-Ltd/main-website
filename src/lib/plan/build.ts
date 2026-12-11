import { usualBusyness } from "@/lib/booking/links";
import { friendlyTime, clock, priceLine, toMinutes, weekdayOf } from "@/lib/format";
import {
  cuisinePattern,
  impliedTags,
  maxHopKm,
  stopOrder,
  vibeOptions,
  wantedMusic,
  wantedTags,
  type Answers,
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

// How long each stop lasts, always in whole hours: never 1h45 or 2h15.
//   Dinner: two hours, so a restaurant must be open for two hours after arrival.
//   Drinks before dancing: two hours, or one if the bar shuts sooner.
//   Drinks as the last stop: no end time ("until late").
//   Dancing: until the club closes.
const dinnerHours = 2;
const drinksBeforeDancingHours = 2;
const minOpenAfterArrival: Record<Stop, number> = {
  dinner: dinnerHours * 60,
  drinks: 60,
  club: 90,
};

/** When a stop ends, and whether it has no set end ("until late"). `next` is the stop after it, if any. */
export function stopEnd(stop: Stop, arrive: number, closes: number, next?: Stop): { leave: number; untilLate?: boolean } {
  if (stop === "dinner") return { leave: arrive + dinnerHours * 60 };
  if (stop === "drinks" && next) {
    const hours = Math.max(1, Math.min(drinksBeforeDancingHours, Math.floor((closes - arrive) / 60)));
    return { leave: arrive + hours * 60 };
  }
  if (stop === "drinks") return { leave: closes, untilLate: true };
  return { leave: closes };
}
const clubsFillFrom = toMinutes("22:30");
export const areaRadiusKm = 1.8;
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

export type ExtraCard = {
  kind: "upgrade" | "save";
  stop: Stop;
  venue: Venue;
  line: string;
};

export type Plan = {
  answers: Answers;
  weekday: number;
  stops: PlannedStop[];
  intro?: string;
  extra?: ExtraCard;
};

/** Claude's choices for a plan, from src/lib/ai/curate.ts. Every field is optional. */
export type Curated = {
  picks?: Partial<Record<Stop, string>>;
  alternatives?: Partial<Record<Stop, string[]>>;
  reasons?: Record<string, string>; // venue slug -> why it suits this night
  intro?: string;
  extra?: {
    kind: "upgrade" | "save";
    stop: Stop;
    slug: string;
    line: string;
  } | null;
};

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// Estimate until real routing is wired in: streets add ~30% over a straight line,
// walking at 4.8 km/h. Walkers walk up to 2 km; everyone else walks up to 1.2 km.
export function estimateTravel(a: Venue, b: Venue, transport: Answers["transport"] = "tube"): Travel {
  const km = distanceKm(a, b);
  const walkLimit = transport === "walk" ? 2 : 1.2;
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

export function inChosenArea(venue: Venue, answers: Answers, areas: Area[]): boolean {
  if (answers.area === "anywhere") return true;
  if (answers.area.startsWith("region:")) {
    const region = answers.area.slice("region:".length);
    return areas.find((a) => a.slug === venue.areaSlug)?.region === region;
  }
  if (venue.areaSlug === answers.area) return true;
  const centre = areas.find((a) => a.slug === answers.area);
  return centre ? distanceKm(venue, centre) <= areaRadiusKm : false;
}

// Booking signals only nudge the ranking. Nothing here says a table is free, so
// no venue is dropped for them.
const bigGroup = 6;
const busyPercent = 70;

type When = { weekday: number; arrive: number; tonight: boolean };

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
  if (!pattern) return false;
  const re = new RegExp(pattern, "i");
  return re.test(venue.cuisine ?? "") || (venue.categories ?? []).some((c) => re.test(c));
}

const pubCategory = /\bpub\b|gastropub|beer|ale house|tavern/i;

export function score(venue: Venue, stop: Stop, answers: Answers, prev: Venue | null, when: When): number {
  const wanted = wantedTags(answers);
  const implied = impliedTags(answers);
  let s = 0;
  s += 3 * venue.vibeTags.filter((t) => wanted.includes(t)).length;
  s += 2 * venue.vibeTags.filter((t) => implied.includes(t)).length;
  if (answers.energy === "pub" && stop === "drinks" && (venue.categories ?? []).some((c) => pubCategory.test(c))) s += 4;
  const music = wantedMusic(answers, stop);
  if (music) {
    if (venue.musicTags.includes(music)) s += 4;
    else if (stop === "club") s -= 2;
  }
  if (stop === "dinner") {
    const pattern = cuisinePattern(answers);
    if (pattern) s += matchesCuisine(venue, pattern) ? 6 : -3;
  }
  if (venue.priceBand === answers.budget) s += 3;
  else if (venue.priceBand === undefined) s -= 3; // could be anything; one at a known price comes first
  if (venue.areaSlug === answers.area) s += 3;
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
  const ranked = venues
    .filter((v) => v.type === stopVenueType[stop])
    // The guest's own swap (`keep`) stays whatever its price or setting.
    .filter((v) => v.slug === keep || anyPrice || withinBudget(v, answers))
    .filter((v) =>
      prev
        ? distanceKm(prev, v) <= hop || (inChosenArea(v, answers, areas) && answers.transport !== "walk")
        : inChosenArea(v, answers, areas),
    )
    .map((v) => {
      const travel: Travel | undefined = prev ? estimateTravel(prev, v, answers.transport) : undefined;
      const arrive = roundUpToQuarter(earliest + (travel?.minutes ?? 0));
      const closes = closingTimeIfOpen(v, weekday, arrive, minOpenAfterArrival[stop]);
      return {
        v,
        travel,
        arrive,
        closes,
        s: score(v, stop, answers, prev, { weekday, arrive, tonight }),
      };
    })
    .filter((c): c is Ranked => c.closes !== null)
    .sort((a, b) => b.s - a.s || a.v.name.localeCompare(b.v.name));
  // Rooftop means a rooftop: when any fits this stop, only rooftops are offered.
  // Clubs are left alone (London has almost no rooftop clubs).
  if (answers.vibes.includes("rooftop") && stop !== "club") {
    const roofs = ranked.filter((c) => c.v.rooftop || c.v.slug === keep);
    if (roofs.some((c) => c.v.rooftop)) return roofs;
  }
  return ranked;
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
  if (!answers.vibes.includes("rooftop") || stop === "club" || ranked.some((c) => c.v.rooftop)) return undefined;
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
 * travel from the last stop, arrival on the quarter hour, whole-hour stays. Runs in the
 * browser too, so swiping to another venue updates the times straight away. A stop
 * with no venue keeps its slot but doesn't move the clock, as in buildPlan().
 */
export function retime(answers: Answers, chosen: { stop: Stop; venue: Venue | null }[], weekday: number): (TimedStop | null)[] {
  let prev: Venue | null = null;
  let clockNow = toMinutes(answers.start);
  return chosen.map(({ stop, venue }, i) => {
    if (!venue) return null;
    const earliest = stop === "club" ? Math.max(clockNow, clubsFillFrom) : clockNow;
    const travel = prev ? estimateTravel(prev, venue, answers.transport) : undefined;
    const arrive = roundUpToQuarter(earliest + (travel?.minutes ?? 0));
    const open = closingTimeIfOpen(venue, weekday, arrive, minOpenAfterArrival[stop]);
    const closes = open ?? arrive + minOpenAfterArrival[stop];
    const end = stopEnd(stop, arrive, closes, chosen[i + 1]?.stop);
    prev = venue;
    clockNow = end.leave;
    return { stop, arrive, ...end, closes, travel, fits: open !== null };
  });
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
  const rankedByStop = new Map<Stop, Ranked[]>();

  const order = stopOrder.filter((s) => answers.stops.includes(s));
  for (const [i, stop] of order.entries()) {
    const earliest = stop === "club" ? Math.max(clockNow, clubsFillFrom) : clockNow;
    const ranked = rankForStop(stop, answers, venues, areas, prev, earliest, weekday, tonight, answers.swaps?.[stop]);
    rankedByStop.set(stop, ranked);

    const bySlug = (slug?: string) => (slug ? ranked.find((c) => c.v.slug === slug) : undefined);
    const pick = bySlug(answers.swaps?.[stop]) ?? bySlug(curated?.picks?.[stop]) ?? ranked[0];

    if (!pick) {
      stops.push({ stop, arrive: earliest, venue: null, alternatives: [] });
      continue;
    }

    const { leave, untilLate } = stopEnd(stop, pick.arrive, pick.closes, order[i + 1]);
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
      note: rooftopNote(stop, answers, venues, areas, prev, earliest, weekday, tonight, ranked),
    });
    prev = pick.v;
    clockNow = leave;
  }

  const plan: Plan = { answers, weekday, stops, intro: curated?.intro };
  // Claude saying "nothing worth offering" (extra: null) is respected; no Claude falls back to the rules.
  plan.extra = curated?.extra === null ? undefined : (extraFromCurated(plan, curated, rankedByStop) ?? extraCard(plan, rankedByStop));
  return plan;
}

// ---------- The optional card at the end: an upgrade, or a way to save ----------

function extraFromCurated(plan: Plan, curated: Curated | undefined, ranked: Map<Stop, Ranked[]>): ExtraCard | undefined {
  const e = curated?.extra;
  if (!e) return undefined;
  const current = plan.stops.find((s) => s.stop === e.stop)?.venue;
  const venue = ranked.get(e.stop)?.find((c) => c.v.slug === e.slug)?.v;
  // Same venue is only meaningful as a club table upgrade.
  if (!current || !venue || (venue.slug === current.slug && !(e.kind === "upgrade" && e.stop === "club"))) return undefined;
  return { kind: e.kind, stop: e.stop, venue, line: e.line };
}

/** Without Claude: offer a step up when the budget has room, otherwise a cheaper swap for the priciest stop. */
function extraCard(plan: Plan, ranked: Map<Stop, Ranked[]>): ExtraCard | undefined {
  const { answers } = plan;
  const filled = plan.stops.filter((s) => s.venue);
  if (filled.length === 0) return undefined;
  const band = (v: Venue) => v.priceBand ?? answers.budget;
  const rated = (c: Ranked) => (c.v.rating ?? 0) >= 8;
  const people = answers.partySize;

  const club = filled.find((s) => s.stop === "club");
  if (club && people >= 4 && answers.budget >= 2) {
    return {
      kind: "upgrade",
      stop: "club",
      venue: club.venue!,
      line: `Book a table at ${club.venue!.name}. Tables come with a minimum spend, and split ${people} ways it's often close to paying entry and buying rounds, with somewhere to sit and no queue. Ask the club for the minimum on your night.`,
    };
  }

  if (answers.budget <= 2) {
    for (const s of filled) {
      const step = ranked.get(s.stop)?.find((c) => band(c.v) > band(s.venue!) && rated(c));
      if (step)
        return {
          kind: "upgrade",
          stop: s.stop,
          venue: step.v,
          line: `Worth pushing the boat out? ${step.v.name} is a step up for ${s.stop === "dinner" ? "dinner" : "drinks"}${step.v.rating ? `, rated ${step.v.rating.toFixed(1)} on Foursquare` : ""}.`,
        };
    }
  }

  const priciest = [...filled].sort((a, b) => band(b.venue!) - band(a.venue!))[0];
  const cheaper = ranked.get(priciest.stop)?.find((c) => band(c.v) < band(priciest.venue!) && rated(c));
  if (cheaper)
    return {
      kind: "save",
      stop: priciest.stop,
      venue: cheaper.v,
      line: `Save a little: swap ${priciest.venue!.name} for ${cheaper.v.name}, a cheaper ${priciest.stop === "dinner" ? "table" : "bar"} that's still well rated.`,
    };
  return undefined;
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
