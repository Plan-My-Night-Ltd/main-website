import type { Venue } from "@/lib/types";

// The venue tags as guests see them on the plan's tiles and the venue pop-up.
// Engine vocabulary: romantic, buzzy, relaxed, rowdy, classic, glamorous, hidden,
// views, aesthetic, dancing, live-music, groups, lgbtq.

const labels: Record<string, string> = {
  lgbtq: "LGBTQ+",
  hidden: "Hidden gem",
  aesthetic: "Aesthetic",
  "live-music": "Live music",
  romantic: "Romantic",
  glamorous: "Glamorous",
  buzzy: "Buzzy",
  relaxed: "Laid-back",
  classic: "Classic",
  dancing: "Dance floor",
};

/**
 * Up to `max` labels for a venue, the ones the guest asked for (`wanted`, engine tags)
 * first. "Rooftop" only with real evidence of one (venue.rooftop), never from a tag alone.
 */
export function venueTagLabels(venue: Pick<Venue, "vibeTags" | "rooftop" | "type">, wanted: string[] = [], max = 3): string[] {
  const tags = [...venue.vibeTags].sort((a, b) => Number(wanted.includes(b)) - Number(wanted.includes(a)));
  // Always said when it's true (D-58), ahead of the tags that may be cut off.
  const out = [...(venue.vibeTags.includes("lgbtq") ? [labels.lgbtq] : []), ...(venue.rooftop ? ["Rooftop"] : [])];
  // The dancing score means a DJ on most weekend nights: at a bar that's what people want to know.
  const labelOf = (t: string) => (t === "dancing" && venue.type !== "club" ? "DJ" : labels[t]);
  for (const t of tags) {
    const label = labelOf(t);
    if (label && !out.includes(label)) out.push(label);
  }
  return out.slice(0, max);
}
