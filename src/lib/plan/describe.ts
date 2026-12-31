import { regionLabel, shownArea } from "@/lib/data/areas";
import { activeStops, asksPub, cuisineLabel, nightOrder, slotStop, stopLabel, type Answers, type Stop } from "@/lib/plan/answers";
import { nightName, weekdayNames } from "@/lib/format";
import type { Region } from "@/lib/types";
import { getArea } from "@/lib/venues";

/** "Soho", "Central London" or "London" for an answers.area value. */
export function whereLabel(area: string): string {
  if (area === "anywhere") return "London";
  if (area.startsWith("region:")) return `${regionLabel[area.slice("region:".length) as Region]} London`;
  return getArea(shownArea(area))?.name ?? "London";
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

/** "in Soho" when every stop is, "in Clapham and Brixton", "just outside Marylebone, in Mayfair", or "in and around Mayfair" for more than two areas. */
function whereWords(answer: string, venueAreas: string[]): string {
  const area = shownArea(answer);
  const real = [...new Set(venueAreas)];
  const asked = whereLabel(area);
  if (!getArea(area) || real.every((slug) => slug === area)) return `in ${asked}`;
  if (real.length > 2) return `in and around ${asked}`;
  const names = real.map(whereLabel).join(" and ");
  return real.includes(area) ? `in ${names}` : `just outside ${asked}, in ${names},`;
}

const energyWords: Record<Answers["energy"], string> = {
  chilled: "somewhere relaxed",
  buzzy: "a buzzy room",
  pub: "proper pubs",
  dancing: "dancing",
};

/**
 * The line under the heading when Claude hasn't written one (spec 13.1), e.g. "Italian
 * dinner and dancing in Soho this Friday, all within walking distance." `venueAreas` is where
 * the stops really are, so a night in Clapham isn't said to be in Brixton (L-022).
 */
export function nightBlurb(a: Answers, venueAreas: string[] = []): string {
  const parts: string[] = [];
  const stops = activeStops(a);
  if (stops.includes("dinner")) parts.push(a.cuisines.length ? `${cuisineLabel(a)} dinner` : "dinner");
  if (stops.includes("drinks")) parts.push(asksPub(a) ? "proper pubs" : "drinks");
  if (stops.includes("club") || a.energy === "dancing") parts.push("dancing");
  else if (!asksPub(a)) parts.push(energyWords[a.energy]);
  const what = [...new Set(parts)];
  const list = what.length > 1 ? `${what.slice(0, -1).join(", ")} and ${what[what.length - 1]}` : what[0];
  const name = nightName(a.date);
  const when = name === "tonight" ? name : weekdayNames.includes(name) ? `this ${name}` : `on ${name}`;
  const walk = a.transport === "walk" && nightOrder(a).length > 1 ? ", all within walking distance" : "";
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} ${whereWords(a.area, venueAreas)} ${when}${walk}.`;
}
