import { regionLabel } from "@/lib/data/areas";
import { activeStops, cuisineLabel, nightOrder, slotStop, stopLabel, type Answers, type Stop } from "@/lib/plan/answers";
import { weekdayNames, weekdayOf } from "@/lib/format";
import type { Region } from "@/lib/types";
import { getArea } from "@/lib/venues";

/** "Soho", "Central London" or "London" for an answers.area value. */
export function whereLabel(area: string): string {
  if (area === "anywhere") return "London";
  if (area.startsWith("region:")) return `${regionLabel[area.slice("region:".length) as Region]} London`;
  return getArea(area)?.name ?? "London";
}

/** "Dinner, drinks and dancing" for the stops chosen. */
export function shapeLabel(stops: Stop[]): string {
  const words = stops.map((s, i) => (i === 0 ? stopLabel[s] : stopLabel[s].toLowerCase()));
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : (words[0] ?? "");
}

/** The same for a night as it stands, with any stops the guest added or dropped. */
export function nightShape(a: Pick<Answers, "stops" | "order" | "extras">): string {
  return shapeLabel([...new Set(nightOrder(a).map((s) => slotStop(a, s)))]);
}

/** Identifies a search regardless of later venue swaps, booking times, walk-ins or added stops, so they update one saved row. */
export function searchKey(a: Answers): string {
  return JSON.stringify({ ...a, swaps: undefined, times: undefined, walkIns: undefined, extras: undefined, order: undefined, stays: undefined });
}

const energyWords: Record<Answers["energy"], string> = {
  chilled: "somewhere relaxed",
  buzzy: "a buzzy room",
  pub: "proper pubs",
  dancing: "dancing",
};

/**
 * The line under the heading when Claude hasn't written one (spec 13.1), e.g. "You're
 * after a Friday night of Italian dinner and dancing for four, in Soho."
 */
export function nightBlurb(a: Answers): string {
  const day = weekdayNames[weekdayOf(a.date)];
  const parts: string[] = [];
  const stops = activeStops(a);
  if (stops.includes("dinner")) parts.push(a.cuisines.length ? `${cuisineLabel(a)} dinner` : "dinner");
  if (stops.includes("drinks")) parts.push(a.energy === "pub" ? "proper pubs" : "drinks");
  if (stops.includes("club") || a.energy === "dancing") parts.push("dancing");
  else if (a.energy !== "pub") parts.push(energyWords[a.energy]);
  const what = [...new Set(parts)];
  const list = what.length > 1 ? `${what.slice(0, -1).join(", ")} and ${what[what.length - 1]}` : what[0];
  const who = a.group === "solo" ? "on your own" : a.group === "date" ? "for two" : `for ${a.partySize}`;
  const where = a.transport === "walk" ? `all within walking distance in ${whereLabel(a.area)}` : `in ${whereLabel(a.area)}`;
  return `You're after a ${day} night of ${list} ${who}, ${where}.`;
}
