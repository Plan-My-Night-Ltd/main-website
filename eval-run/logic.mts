// Temporary analysis. One yardstick for every version: of the venues it could pick, how well do they match, and are they in the area?
import { writeFileSync } from "node:fs";
import { normalizeAnswers } from "@/lib/plan/answers";
import * as BB from "@/lib/plan/build";
import { buildPlan, distanceKm, shortlist } from "@/lib/plan/build";
import { askedOf } from "@/lib/plan/fit";
import { isHighStreetChain } from "@/lib/plan/chains";
import { listAreas, planCandidates } from "@/lib/venues";
import { nights } from "./nights.mts";
const areas = listAreas();
const b = { date: "2027-02-06", start: "19:30", transport: "walk", group: "friends", partySize: 4, cuisines: [], vibes: [], music: "any" };
const shapes: Record<string, object> = {
  "few answers": { kind: "dinner-drinks", energy: "buzzy" },
  "date chilled": { kind: "dinner-drinks", energy: "chilled", group: "date", partySize: 2 },
  "date aesthetic hidden": { kind: "dinner-drinks", energy: "chilled", group: "date", partySize: 2, vibes: ["aesthetic", "hidden"] },
  "full dancing house": { kind: "full", energy: "dancing", music: "house-electronic", transport: "tube" },
  "full dancing chart": { kind: "full", energy: "dancing", music: "chart-party", transport: "cab" },
  "drinks dancing any": { kind: "drinks-dancing", energy: "dancing", start: "21:00" },
  "celebration": { kind: "full", energy: "buzzy", group: "celebration", partySize: 8, vibes: ["aesthetic"], transport: "cab" },
  "pub": { kind: "drinks", energy: "pub", group: "work", partySize: 8 },
};
const jobs: [string, any][] = Object.entries(nights);
for (const area of ["soho","mayfair","covent-garden","shoreditch","dalston","brixton","clapham","camden","islington","notting-hill","kings-cross","marylebone"])
  for (const [n, sh] of Object.entries(shapes)) for (const budget of [2, 3]) jobs.push([`${area}|${n}|${budget}`, { ...b, ...sh, area, budget }]);
let seed = 7; const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const out: any[] = [];
async function worker() {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const [id, raw] = j; const a = normalizeAnswers(raw)!; const pool = await planCandidates(a);
    const c = areas.find((x) => x.slug === a.area);
    const lists = shortlist(a, pool, areas, "l:" + id, { top: 8, explore: 6 });
    const yard = (v: any, stop: any) => {
      const asked = askedOf(stop, a); const w = asked.reduce((t, [, x]) => t + x, 0);
      return { match: v.fit ? asked.reduce((t, [f, x]) => t + x * v.fit[f], 0) / (3 * w) : null, zero: v.fit ? asked.some(([f]) => (f === a.group || f === a.energy) && v.fit[f] === 0) : false,
        inArea: c ? v.areaSlug === c.slug || distanceKm(v, c) <= 0.5 : null, km: c ? distanceKm(v, c) : null, rating: v.rating ?? null, chain: isHighStreetChain(v.name), name: v.name };
    };
    const stops: any[] = [];
    for (let k = 0; k < 25; k++) {
      const picks = Object.fromEntries([...lists].filter(([, l]) => l.length).map(([s, l]) => [s, l[Math.floor(rand() * l.length)].venue.slug]));
      for (const s of buildPlan(a, pool, areas, undefined, { picks }).stops) stops.push(s.venue ? { stop: s.stop, asks: askedOf(s.stop as any, a).length, ...yard(s.venue, s.stop) } : { stop: s.stop, none: true });
    }
    out.push({ id, stops, options: Object.fromEntries([...lists].map(([s, l]) => [s, l.length])), lists: [...lists].map(([s, l]) => [s, l.map((x) => `${x.venue.name} ${x.score.toFixed(0)}`)]), engine: buildPlan(a, pool, areas).stops.map((s) => `${s.stop}: ${s.venue?.name} [${s.venue?.areaSlug}]`) });
  }
}
await Promise.all(Array.from({ length: 4 }, worker)); writeFileSync(process.argv[2], JSON.stringify(out)); console.log(out.length);
