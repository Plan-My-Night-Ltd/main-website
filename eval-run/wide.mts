// Temporary: many realistic nights on the live venue data. Reads only. Works on old and new code.
import { writeFileSync } from "node:fs";
import { normalizeAnswers } from "@/lib/plan/answers";
import { buildPlan, distanceKm } from "@/lib/plan/build";
import { listAreas, planCandidates } from "@/lib/venues";
const areas = listAreas();
const pick = ["soho","mayfair","covent-garden","shoreditch","dalston","hackney","brixton","clapham","peckham","camden","islington","notting-hill","kings-cross","south-bank","fulham"];
const base = { date: "2027-01-15", start: "19:30", transport: "walk", group: "friends", partySize: 4, cuisines: [], vibes: [], music: "any" };
const variants: Record<string, object> = {
  "music rnb-hiphop": { kind: "full", energy: "dancing", music: "rnb-hiphop" },
  "music house": { kind: "full", energy: "dancing", music: "house-electronic" },
  "music chart": { kind: "full", energy: "dancing", music: "chart-party" },
  "music rnb-hiphop, late start": { kind: "drinks-dancing", start: "21:00", energy: "dancing", music: "rnb-hiphop", transport: "tube" },
  "hidden, date drinks": { kind: "dinner-drinks", energy: "chilled", vibes: ["hidden"], group: "date", partySize: 2 },
  "hidden, pub": { kind: "drinks", energy: "pub", vibes: ["hidden"] },
  "aesthetic, date dinner and drinks": { kind: "dinner-drinks", energy: "buzzy", vibes: ["aesthetic"], group: "date", partySize: 2 },
  "aesthetic, just dinner": { kind: "dinner", energy: "buzzy", vibes: ["aesthetic"], group: "date", partySize: 2 },
};
const jobs = pick.flatMap((area) => Object.entries(variants).flatMap(([name, v]) => [2, 3].map((budget) => ({ area, name, v, budget }))));
const out: object[] = [];
let failed = 0;
async function worker() {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    try {
      const a = normalizeAnswers({ ...base, ...j.v, area: j.area, budget: j.budget })!;
      const pool = await planCandidates(a);
      const plan = buildPlan(a, pool, areas);
      const has = (v: any) => a.music !== "any" ? v.musicTags.includes(a.music) : v.vibeTags.includes(a.vibes[0]);
      const target = a.music !== "any" ? plan.stops.filter((s) => s.stop === "club") : plan.stops.filter((s) => s.stop !== "club");
      const centre = areas.find((x) => x.slug === j!.area)!;
      out.push({
        area: j.area, name: j.name, budget: j.budget, pool: pool.length, scored: pool.filter((v) => (v as any).fit).length,
        met: target.some((s) => s.venue && has(s.venue)),
        empty: plan.stops.filter((s) => !s.venue).map((s) => s.stop),
        matchesNear: pool.filter((v) => has(v) && (a.music === "any" || v.type === "club") && distanceKm(v, centre) <= 1.5).map((v) => v.name).slice(0, 8),
        stops: plan.stops.map((s) => ({ stop: s.stop, name: s.venue?.name, area: s.venue?.areaSlug, km: s.venue ? +distanceKm(s.venue, centre).toFixed(2) : null, walk: s.travel ? `${s.travel.minutes} ${s.travel.mode}` : null, note: s.note?.line, swaps: s.alternatives.map((x) => ({ name: x.name, has: has(x) })) })),
      });
    } catch (e) { failed++; out.push({ ...j, v: undefined, error: String(e) }); }
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
writeFileSync(process.argv[2], JSON.stringify(out));
console.log(out.length, "nights", failed, "failed");
