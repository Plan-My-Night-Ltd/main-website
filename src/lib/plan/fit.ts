import { asksDj, type Answers, type Music, type Stop } from "@/lib/plan/answers";
import type { VenueJudgement } from "@/lib/types";

// Claude's 0 to 3 score for a venue against each answer in the form, made by
// scripts/score-venues.mts. On trial (LEARNINGS.md, L-015).

export const fitScores = [
  "date",
  "friends",
  "celebration",
  "work",
  "solo",
  "chilled",
  "buzzy",
  "pub",
  "dancing",
  "aesthetic",
  "hidden",
  "live_music",
  "glamorous",
  "chart_party",
  "rnb_hiphop",
  "house_electronic",
] as const;

export type VenueFit = Record<(typeof fitScores)[number], 0 | 1 | 2 | 3> & {
  setting: string;
  cuisine: string;
  chain: boolean;
  largest_group: number;
  bookings: "bookable" | "walk-in" | "unknown";
  price: number; // 1 to 4, 0 when unknown
  confidence: "high" | "medium" | "low";
  evidence: string;
  summary: string;
};

/** On unless VENUE_SCORES=off (server only), which goes back to the tags. */
export const usingFit = () => process.env.VENUE_SCORES !== "off";

type FitScore = (typeof fitScores)[number];

const musicScore: Record<Music, FitScore | null> = {
  "chart-party": "chart_party",
  "rnb-hiphop": "rnb_hiphop",
  "house-electronic": "house_electronic",
  any: null,
};

/** The scores that matter at one stop for these answers, and how much each counts. */
export function askedOf(stop: Stop, a: Answers): [FitScore, number][] {
  const asked: [FitScore, number][] = [];
  const liveStop = a.stops.includes("drinks") ? "drinks" : "dinner";
  if (stop === "club") {
    asked.push(["dancing", 1]);
    if (a.group === "celebration" || a.group === "friends") asked.push([a.group, 1]);
  } else {
    asked.push([a.group, 1]);
    // Before a club the drinks are buzzy pre-drinks; a pub night's dinner has no energy of its own.
    if (a.energy === "dancing") asked.push([a.stops.includes("club") || stop === "dinner" ? "buzzy" : "dancing", 1]);
    else if (a.energy !== "pub" || stop === "drinks") asked.push([a.energy, 1]);
    // A pub or a DJ they chose as a vibe is about the drinks (L-025).
    if (stop === "drinks" && a.vibes.includes("pub") && a.energy !== "pub") asked.push(["pub", 1.5]);
    if (stop === "drinks" && asksDj(a) && a.energy !== "dancing") asked.push(["dancing", 1.5]);
    if (a.vibes.includes("aesthetic")) asked.push(["aesthetic", 1]);
    if (a.vibes.includes("hidden")) asked.push(["hidden", 1]);
    if (a.vibes.includes("live-music") && stop === liveStop) asked.push(["live_music", 1.5]);
  }
  const music = musicScore[a.music];
  if (music && (stop === "club" || (stop === "drinks" && !a.stops.includes("club")))) asked.push([music, 2]);
  return asked;
}

const points = [-4, -1, 3, 5]; // for a score of 0, 1, 2, 3: "would do" is still a miss
const trust = { high: 1, medium: 0.9, low: 0.6 };

/** How well a venue meets what was asked at this stop. A good score counts for less when Claude wasn't sure. */
export function fitPoints(fit: VenueFit, stop: Stop, a: Answers): number {
  return askedOf(stop, a).reduce((s, [field, weight]) => {
    const p = points[fit[field]];
    return s + weight * (p > 0 ? p * trust[fit.confidence] : p);
  }, 0);
}

/** The scores in the tags' vocabulary, for the rules and labels that use tags: a 2 or 3 earns the tag. */
export function tagsFromFit(f: VenueFit): { vibes: string[]; music: string[] } {
  const on = (pairs: [string, boolean][]) => pairs.filter(([, yes]) => yes).map(([t]) => t);
  return {
    vibes: on([
      ["romantic", f.date >= 2],
      ["buzzy", f.buzzy >= 2],
      ["relaxed", f.chilled >= 2 && f.buzzy < 2],
      ["classic", f.pub >= 2],
      ["glamorous", f.glamorous >= 2],
      ["hidden", f.hidden >= 2 && !f.chain],
      ["aesthetic", f.aesthetic >= 2],
      ["dancing", f.dancing >= 2],
      ["live-music", f.live_music >= 2],
      ["groups", f.friends >= 2 && f.largest_group >= 10],
    ]),
    music: on([
      ["house-techno", f.house_electronic >= 2],
      ["hiphop-rnb", f.rnb_hiphop >= 2],
      ["pop-throwbacks", f.chart_party >= 2],
      ["live-jazz", f.live_music >= 2],
    ]),
  };
}

export function judgementFromFit(f: VenueFit): VenueJudgement {
  return {
    cuisine: f.cuisine === "none" ? undefined : f.cuisine,
    chain: f.chain,
    solo: f.solo >= 2,
    celebration: f.celebration >= 2,
    energy: f.dancing >= 2 ? "dancing" : f.buzzy > f.chilled ? "buzzy" : "chilled",
    maxGroup: f.largest_group,
    bookings: f.bookings,
  };
}
