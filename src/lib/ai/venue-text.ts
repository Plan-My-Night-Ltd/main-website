import { clock, friendlyTime, hoursLine, priceLine, weekdayNames } from "@/lib/format";
import type { Venue } from "@/lib/types";
import { getArea } from "@/lib/venues";

// How venues are described to Claude: one dense line each, only facts we hold, so
// the model has nothing to repeat but what's true.

const settingText: Record<NonNullable<Venue["aiSetting"]>, string> = {
  rooftop: "on a rooftop",
  "upper-floor": "on an upper floor",
  ground: "ground floor",
  basement: "in a basement",
};

/** `[slug] Name | type, categories | area | price | rating | tags | tastes | address | notes` */
export function venueLine(v: Venue, extra: string[] = []): string {
  const parts = [
    `[${v.slug}] ${v.name}`,
    v.rooftop ? "ROOFTOP" : "",
    [v.type, ...(v.categories ?? []).slice(0, 3)].join(", "),
    [getArea(v.areaSlug)?.name, v.nearestTube && `near ${v.nearestTube}`].filter(Boolean).join(", "),
    priceLine(v)?.toLowerCase() ?? "price unknown",
    v.rating !== undefined ? `rated ${v.rating.toFixed(1)}/10` : "unrated",
    v.type === "restaurant" && (v.ai?.cuisine ?? v.cuisine) ? `cuisine: ${(v.ai?.cuisine ?? v.cuisine)!.replace(/-/g, " ")}` : "",
    v.vibeTags.length ? `tags: ${v.vibeTags.join(", ")}` : "",
    v.musicTags.length ? `music: ${v.musicTags.join(", ")}` : "",
    // Foursquare's "scenic views" is on plenty of places with none; only rooftops keep it.
    v.tastes?.length ? `tastes: ${v.tastes.filter((t) => v.rooftop || !/view|roof/i.test(t)).slice(0, 8).join(", ")}` : "",
    v.address ? `address: ${v.address}` : "",
    v.aiSetting ? settingText[v.aiSetting] : "",
    v.aiSummary && !v.verified ? `note: ${v.aiSummary}` : v.description && v.verified ? `note: ${v.description}` : "",
    v.dressCode ? `dress: ${v.dressCode}` : "",
    v.doorPolicy ? `door: ${v.doorPolicy}` : "",
    v.acceptsReservations === true || v.bookingUrl || v.ai?.bookings === "bookable"
      ? "takes bookings"
      : v.acceptsReservations === false || v.ai?.bookings === "walk-in"
        ? "walk-in only"
        : "",
    ...judgementFacts(v),
    v.verified ? "checked by our team" : "",
    ...extra,
  ];
  return parts.filter(Boolean).join(" | ");
}

// Claude's read of the venue from the import (scripts/tag-venues.mts, spec 7.5).
function judgementFacts(v: Venue): string[] {
  const j = v.ai;
  if (!j) return [];
  return [
    j.chain ? "chain" : "",
    j.energy ? `energy: ${j.energy}` : "",
    j.solo === true ? "good on your own" : j.solo === false ? "not one for going alone" : "",
    j.celebration ? "suits a celebration" : "",
    j.maxGroup ? `groups up to ${j.maxGroup}` : "",
  ].filter(Boolean);
}

/** Everything we know about one venue, for questions in the chat. */
export function venueDetails(v: Venue): string {
  const hours = weekdayNames.map((d, i) => `${d.slice(0, 3)} ${hoursLine(v.hours, i)}`).join("; ");
  return [
    venueLine(v),
    `description: ${v.description}`,
    `hours: ${hours || "unknown"}`,
    v.websiteUrl ? `website: ${v.websiteUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export function timeText(minutes: number): string {
  return friendlyTime(clock(minutes));
}
