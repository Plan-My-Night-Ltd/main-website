import { cuisineOptions, needsMusic, type Answers } from "@/lib/plan/answers";

// The lines under the cocktail glass while a night is planned (spec 8.1). Built from
// the guest's own answers so it feels like their night being put together. All the
// wording lives here so it's easy to change.

/** Shown once planning takes longer than usual, so the screen never looks frozen. */
export const slowLine = "Good nights take a moment…";

/** Four to six lines for these answers, in the order they're shown. `where` is "Soho", "central London" and so on. */
export function loaderLines(a: Partial<Answers>, where: string): string[] {
  const lines = [`Shaking up your night in ${where}…`];
  const has = (stop: "dinner" | "drinks" | "club") => a.stops?.includes(stop) ?? false;

  if (a.group === "date") lines.push("Dimming the lights…");
  else if (a.group === "celebration") lines.push("Chilling the champagne…");
  else if (a.group === "solo") lines.push("Finding you a seat at the bar…");

  const cuisine = a.cuisines?.length === 1 ? cuisineOptions.find((c) => c.value === a.cuisines![0]) : undefined;
  if (has("dinner"))
    lines.push(cuisine ? `Tasting the ${cuisine.label.toLowerCase()} options…` : `Choosing dinner for ${a.partySize ?? 2}…`);

  if (a.vibes?.includes("rooftop")) lines.push("Finding a rooftop with a view…");
  if (a.vibes?.includes("hidden")) lines.push("Looking behind unmarked doors…");
  if (a.vibes?.includes("live-music")) lines.push("Tracking down live music…");
  if (a.energy === "pub" || a.vibes?.includes("pub")) lines.push("Pulling up a proper pint…");

  if (needsMusic(a)) {
    if (a.music === "rnb-hiphop") lines.push("Working out the best place for R&B…");
    else if (a.music === "house-electronic") lines.push("Scouting the dance floors…");
    else if (a.music === "chart-party") lines.push("Lining up the singalongs…");
    else lines.push("Looking for a good dance floor…");
  }

  if (a.transport === "walk" && (has("drinks") || has("club"))) lines.push("Keeping every stop a short walk apart…");
  else if (a.transport === "tube" && has("club")) lines.push("Checking the Night Tube…");

  // The first line, the four most specific ones, then the finish.
  return [...lines.slice(0, 5), "Putting it all in order…"];
}
