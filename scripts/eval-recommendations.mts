// Replays every QA brief in docs/recommendations/cases.json through the real plan
// engine, on the live venue data, and checks each night against what the form asked
// for. The scorecard is how we know a change to the engine, the tags or the data made
// recommendations better and didn't break a brief that already worked. Read with
// docs/recommendations/LEARNINGS.md.
//
//   npm run eval:plans                      every case
//   npm run eval:plans -- --case qa1-t6     one case
//   npm run eval:plans -- --record          also add the totals to docs/recommendations/scoreboard.md
//
// Checks the scored plan and the shortlist Claude would choose from (curation only
// ever picks from that shortlist, so a shortlist without the right cuisine can't give
// a right answer). Reads the database only; no AI calls, no writes.
//
// Tags are our own data, so a check passing on a tag only means the engine did what
// our data says. The founder's "avoid" and "better" venues are the ground truth.

import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { cuisinePattern, isExtra, normalizeAnswers, wantedMusic, type Answers, type Stop } from "@/lib/plan/answers";
import { buildPlan, distanceKm, hasRoomVibe, isLgbtq, lookScore, mainCuisine, musicStop, playsTheirMusic, roomStop, shortlist, stopCell, wantsLgbtq, type PlannedStop } from "@/lib/plan/build";
import type { Area, Venue } from "@/lib/types";
import { findVenuesByName, listAreas, planCandidates, usingSampleData } from "@/lib/venues";

const casesFile = new URL("../docs/recommendations/cases.json", import.meta.url);
const scoreboardFile = new URL("../docs/recommendations/scoreboard.md", import.meta.url);

// Proposed definitions (LEARNINGS.md, L-002): "in the area" means within this distance
// of the neighbourhood's centre, and a leg may take at most these minutes.
const nearKm = 1.2;
const maxLegMinutes = { walk: 10, tube: 15, cab: 15 };
// Ten minutes less than spec 7.3: a stop may end that much sooner so the next starts on the half hour (L-025).
const minDrinksBeforeDancing = 80;
const minLateDrinks = 50; // from 11pm the bar is a quick stop on the way to the club (D-53)
const maxSwapKm = 1; // from the stops either side and the pick itself, on a walking night
const chain = /^(ask italian|all bar one|be at one|bella italia|bill'?s|c[oô]te|franco manca|o['’]?neill|pizza ?express|prezzo|simmons|slug|wagamama|zizzi)/i;

type Case = {
  id: string;
  round: string;
  brief: string;
  founderScore?: number;
  answers: Record<string, unknown>;
  avoid?: Partial<Record<Stop, string[]>>;
  better?: Partial<Record<Stop, string[]>>;
  retired?: string;
};

const { values: args } = parseArgs({ options: { case: { type: "string" }, record: { type: "boolean", default: false } } });
if (usingSampleData) throw new Error("Supabase isn't configured (.env), so there's no venue data to test.");

const all = (JSON.parse(readFileSync(casesFile, "utf8")) as { cases: Case[] }).cases;
const cases = all.filter((c) => !c.retired && (!args.case || c.id === args.case));
if (cases.length === 0) throw new Error(`No case ${args.case}`);

const areas = listAreas();
const totals = new Map<string, { pass: number; total: number }>();
const tally = (check: string, ok: boolean) => {
  const t = totals.get(check) ?? { pass: 0, total: 0 };
  t.pass += ok ? 1 : 0;
  t.total += 1;
  totals.set(check, t);
};

// Whole words, ignoring apostrophes and accents: "Nest" isn't "Honest Burgers".
const plain = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f’']/g, "").toLowerCase();
const sameName = (v: Venue, names: string[] = []) =>
  names.some((n) => new RegExp(`\\b${plain(n).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(plain(v.name)));

function nearArea(v: Venue, a: Answers, km = nearKm): boolean {
  if (a.area === "anywhere") return true;
  if (a.area.startsWith("region:")) return areas.find((x) => x.slug === v.areaSlug)?.region === a.area.slice(7);
  const centre = areas.find((x: Area) => x.slug === a.area);
  return centre ? distanceKm(v, centre) <= km : true;
}

function vibeOk(a: Answers, stops: PlannedStop[]): [string, boolean][] {
  const venues = stops.filter((s) => s.venue && s.stop !== "club").map((s) => s.venue!);
  const out: [string, boolean][] = [];
  if (a.vibes.includes("rooftop")) out.push(["vibe: rooftop", venues.some((v) => v.rooftop)]);
  if (a.vibes.includes("hidden")) out.push(["vibe: hidden gem", venues.some((v) => v.vibeTags.includes("hidden"))]);
  if (a.vibes.includes("aesthetic")) out.push(["vibe: aesthetic", venues.some((v) => v.vibeTags.includes("aesthetic") || v.vibeTags.includes("glamorous"))]);
  // Asked for by name, they need the kind of bar they said (L-025): stopCell() knows both.
  for (const vibe of ["pub", "dj"] as const) {
    if (!a.vibes.includes(vibe)) continue;
    const s = stops.find((x) => x.stop === "drinks" && x.venue);
    const cell = stopCell("drinks", a);
    if (s && cell) out.push([`vibe: ${vibe}`, cell.fits(s.venue!, s.closes ?? 0)]);
  }
  if (a.vibes.includes("live-music")) {
    const drinks = stops.find((s) => s.stop === "drinks")?.venue;
    out.push(["vibe: live music", Boolean(drinks && (drinks.vibeTags.includes("live-music") || drinks.musicTags.includes("live-jazz")))]);
  }
  return out;
}

/** What they chose is there, or the plan says it isn't: never a quiet miss (L-020). */
function saysSo(a: Answers, stops: PlannedStop[]): [string, boolean, string?][] {
  const out: [string, boolean, string?][] = [];
  const at = (stop: string | null) => stops.find((s) => s.stop === stop && s.venue);
  const music = at(musicStop(a));
  if (music) out.push(["met, or says so", playsTheirMusic(music.venue!, a, musicStop(a)!) || Boolean(music.note), `${a.music}: ${music.venue!.name}`]);
  const room = at(roomStop(a));
  for (const vibe of ["hidden", "aesthetic"] as const) {
    if (!room || !a.vibes.includes(vibe)) continue;
    const met = stops.some((s) => s.venue && s.stop !== "club" && hasRoomVibe(s.venue, vibe));
    out.push(["met, or says so", met || Boolean(room.note), `${vibe}: ${room.venue!.name}`]);
  }
  return out;
}

// Each case's venues, fetched five cases at a time: the reads are most of the run.
const pools = new Map<string, Venue[]>();
const queue = [...cases];
await Promise.all(
  Array.from({ length: 5 }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      const a = normalizeAnswers(c.answers);
      if (a) pools.set(c.id, await planCandidates(a));
    }
  }),
);

const lines: string[] = [];
const say = (s = "") => lines.push(s);

for (const c of cases) {
  const a = normalizeAnswers(c.answers);
  if (!a) throw new Error(`${c.id}: answers don't parse`);
  const venues = pools.get(c.id)!;
  const plan = buildPlan(a, venues, areas);
  const lists = shortlist(a, venues, areas, `eval:${c.id}`, { top: 8, explore: 6 });
  const pattern = cuisinePattern(a);
  const checks: [string, boolean, string?][] = [];

  say(`\n${c.id}  ${c.brief}${c.founderScore !== undefined ? `  (founder: ${c.founderScore}/10)` : ""}`);
  for (const [i, s] of plan.stops.entries()) {
    const v = s.venue;
    const label = s.label;
    if (!v) {
      checks.push([`${label}: a venue found`, false]);
      say(`  ${label.padEnd(8)} nothing found`);
      continue;
    }
    const price = v.priceBand === undefined ? "price unknown" : `£${v.priceBand}`;
    say(`  ${label.padEnd(8)} ${v.name} [${v.areaSlug}] ${price}, ${v.categories.slice(0, 2).join("/")}`);
    if (s.note) say(`  ${"".padEnd(8)} says: ${s.note.line}`);
    say(`  ${"".padEnd(8)} or: ${s.alternatives.map((x) => x.name).join(", ") || "nothing else"}`);

    // A stop the guest added in the chat follows what they said, not the form's brief (L-019).
    if (isExtra(s.stop)) {
      const look = a.extras?.[s.stop]?.look;
      if (look) checks.push(["added stop is what they asked for", lookScore(v, look) > 0, `${v.name} for ${look}`]);
      checks.push(["added stop is on the way", !s.travel || s.travel.minutes <= maxLegMinutes[a.transport], `${s.travel?.minutes} min ${s.travel?.mode}`]);
      checks.push(["LGBTQ+ only when asked", ![v, ...s.alternatives].some(isLgbtq)]);
      continue;
    }

    if (s.stop === "dinner" && pattern) checks.push(["cuisine (main)", new RegExp(pattern, "i").test(mainCuisine(v)), mainCuisine(v) || "unknown"]);
    checks.push(["in the area", nearArea(v, a), v.areaSlug]);
    if (v.priceBand !== undefined) checks.push(["in budget", v.priceBand === a.budget || v.priceBand === a.budget - 1, price]);
    const music = wantedMusic(a, s.stop);
    if (s.stop === "club" && music) checks.push(["music", v.musicTags.includes(music), v.musicTags.join(",") || "no music tags"]);
    if (s.travel) {
      checks.push(["leg time", s.travel.minutes <= maxLegMinutes[a.transport], `${s.travel.minutes} min ${s.travel.mode}`]);
      if (a.transport === "cab") checks.push(["travel shown as chosen", s.travel.mode === "cab", s.travel.mode]);
    }
    checks.push(["2+ alternatives", s.alternatives.length >= 2, String(s.alternatives.length)]);
    // The swaps on the page (the first two): a walk stays a walk, and no high-street chains unless money's tight (L-014).
    const swaps = s.alternatives.slice(0, 2);
    if (a.transport === "walk" && swaps.length) {
      const around = [v, plan.stops[i - 1]?.venue, plan.stops[i + 1]?.venue].filter((x) => x != null);
      const furthest = Math.max(...swaps.flatMap((x) => around.map((y) => distanceKm(x, y))));
      checks.push(["swaps within a walk", furthest <= maxSwapKm, `${furthest.toFixed(1)} km`]);
    }
    if (a.budget > 1 && swaps.length) checks.push(["swaps aren't chains", !swaps.some((x) => chain.test(x.name)), swaps.map((x) => x.name).join(", ")]);
    // Spec 7.2: the kind of venue the budget and energy call for at this stop.
    const cell = stopCell(s.stop, a);
    if (cell) checks.push([`right kind of venue (7.2)`, cell.fits(v, s.closes ?? 0), `wanted ${cell.label}`]);
    // LGBTQ+ venues when they're asked for, and never by default, swaps included (D-58).
    if (wantsLgbtq(a, s.stop)) checks.push(["vibe: LGBTQ+", isLgbtq(v), v.name]);
    else checks.push(["LGBTQ+ only when asked", ![v, ...s.alternatives].some(isLgbtq), [v, ...s.alternatives].filter(isLgbtq).map((x) => x.name).join(", ")]);
    const avoid = c.avoid?.[s.stop];
    if (avoid?.length) checks.push(["not a rejected pick", !sameName(v, avoid), v.name]);
    const better = c.better?.[s.stop];
    if (better?.length) {
      const offered = [v, ...s.alternatives].some((x) => sameName(x, better));
      checks.push(["founder's pick offered", offered, better.join(", ")]);
    }
    if (s.stop === "drinks" && plan.stops[i + 1]?.stop === "club" && s.leave !== undefined) {
      checks.push(["drinks before dancing", s.leave - s.arrive >= (s.arrive >= 23 * 60 ? minLateDrinks : minDrinksBeforeDancing), `${s.leave - s.arrive} min`]);
    }
    // What Claude gets to choose from.
    const list = lists.get(s.stop) ?? [];
    if (s.stop === "dinner" && pattern && list.length) {
      const share = list.filter((e) => new RegExp(pattern, "i").test(mainCuisine(e.venue))).length / list.length;
      checks.push(["shortlist mostly right cuisine", share >= 0.5, `${Math.round(share * 100)}% of ${list.length}`]);
    }
    if (list.length) {
      const share = list.filter((e) => nearArea(e.venue, a)).length / list.length;
      checks.push(["shortlist mostly in area", share >= 0.7, `${Math.round(share * 100)}% of ${list.length}`]);
    }
  }
  for (const [name, ok] of vibeOk(a, plan.stops)) checks.push([name, ok]);
  checks.push(...saysSo(a, plan.stops));

  // Is the founder's better venue in our data at all (that branch, near the area)? A
  // data gap, not an engine fault.
  for (const n of Object.values(c.better ?? {}).flat()) {
    const found = (await findVenuesByName(n, 10)).some((v) => sameName(v, [n]) && nearArea(v, a, 2.5));
    checks.push([`in our data: ${n}`, found]);
  }

  const passed = checks.filter(([, ok]) => ok).length;
  say(`  ${passed} of ${checks.length} checks pass`);
  for (const [name, ok, detail] of checks) {
    if (!ok) say(`    ✗ ${name}${detail ? ` (${detail})` : ""}`);
    tally(name.startsWith("in our data") ? "founder's pick in our data" : name.startsWith("vibe:") ? "vibe asked for" : name, ok);
  }
}

say("\nBy check, across all cases:");
let pass = 0;
let total = 0;
for (const [name, t] of [...totals].sort((x, y) => x[1].pass / x[1].total - y[1].pass / y[1].total)) {
  say(`  ${`${t.pass}/${t.total}`.padStart(6)}  ${name}`);
  pass += t.pass;
  total += t.total;
}
const percent = Math.round((pass / total) * 100);
say(`\nOverall: ${pass} of ${total} checks pass (${percent}%) across ${cases.length} cases.`);
console.log(lines.join("\n"));

if (args.record) {
  if (!existsSync(scoreboardFile)) {
    writeFileSync(
      scoreboardFile,
      "# Recommendation scoreboard\n\nOne row per `npm run eval:plans -- --record`. Record a run after every change to the engine, the tags or the venue data, and say what changed.\n\n| Date | Cases | Checks passed | What changed |\n| --- | --- | --- | --- |\n",
    );
  }
  const date = new Date().toISOString().slice(0, 10);
  appendFileSync(scoreboardFile, `| ${date} | ${cases.length} | ${pass}/${total} (${percent}%) | _describe the change_ |\n`);
  console.log(`Added to ${scoreboardFile.pathname}. Fill in what changed.`);
}
