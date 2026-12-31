// Temporary. For each night, what happens whichever venues Claude picks from its shortlist. Reads only.
import { writeFileSync } from "node:fs";
import { cuisinePattern, normalizeAnswers } from "@/lib/plan/answers";
import { buildPlan, distanceKm, hasLiveMusic, hasRoomVibe, isLgbtq, mainCuisine, shortlist } from "@/lib/plan/build";
import { nightBlurb } from "@/lib/plan/describe";
import { isHighStreetChain } from "@/lib/plan/chains";
import { listAreas, planCandidates } from "@/lib/venues";
import { nights } from "./nights.mts";
import * as B from "@/lib/plan/build";
const areas = listAreas();
const realAreaOf = (v: any, a: any) => ((B as any).realArea ? (B as any).realArea(v, a, areas) : v.areaSlug);
const extra: Record<string, object> = {};
const base = { date: "2027-02-06", start: "19:30", transport: "walk", group: "friends", partySize: 4, cuisines: [], vibes: [], music: "any", kind: "dinner-drinks", energy: "buzzy" };
for (const area of ["soho","mayfair","covent-garden","shoreditch","dalston","brixton","clapham","camden","islington","notting-hill","kings-cross","marylebone"])
  for (const budget of [2, 3]) {
    extra[`${area} ${budget} lgbtq`] = { ...base, area, budget, vibes: ["lgbtq"] };
    extra[`${area} ${budget} rooftop`] = { ...base, area, budget, vibes: ["rooftop"] };
    extra[`${area} ${budget} live`] = { ...base, area, budget, vibes: ["live-music"], energy: "chilled", group: "date", partySize: 2 };
    extra[`${area} ${budget} italian`] = { ...base, area, budget, cuisines: ["italian"] };
    extra[`${area} ${budget} plain`] = { ...base, area, budget, kind: "full" };
  }
let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const out: any[] = [];
const all = Object.entries({ ...nights, ...extra });
async function worker() {
  for (let e = all.shift(); e; e = all.shift()) {
    const [id, raw] = e;
    const a = normalizeAnswers(raw)!;
    const pool = await planCandidates(a);
    const lists = shortlist(a, pool, areas, "sim:" + id, { top: 8, explore: 6 });
    const bySlugScore = new Map([...lists].map(([s, l]) => [s, new Map(l.map((x) => [x.venue.slug, x.score]))]));
    const runs = 60;
    const r: any = { id, runs, chain: 0, asked: 0, met: 0, said: 0, quiet: 0, lists: Object.fromEntries([...lists].map(([s, l]) => [s, l.map((x) => `${x.venue.name} ${x.score.toFixed(1)}`)])), picks: {} };
    const show = (p: any) => p.stops.map((s: any) => ({ stop: s.stop, name: s.venue?.name, area: s.venue?.areaSlug, note: s.note?.line, travel: s.travel && `${s.travel.minutes} ${s.travel.mode}`, swaps: s.alternatives.map((x: any) => x.name) }));
    const engine = buildPlan(a, pool, areas);
    r.engine = show(engine);
    r.blurb = (nightBlurb as any)(a, engine.stops.filter((s) => s.venue).map((s) => realAreaOf(s.venue!, a)));
    for (let k = 0; k < runs; k++) {
      const picks = Object.fromEntries([...lists].filter(([, l]) => l.length).map(([s, l]) => [s, l[Math.floor(rand() * l.length)].venue.slug]));
      const p = buildPlan(a, pool, areas, undefined, { picks });
      const v = p.stops.filter((s) => s.venue).map((s) => ({ s, v: s.venue! }));
      if (a.budget > 1 && v.some((x) => isHighStreetChain(x.v.name))) r.chain++;
      for (const x of v) { const key = x.s.stop + ": " + x.v.name; r.picks[key] = (r.picks[key] ?? 0) + 1; }
      const checks: [boolean, string][] = [];
      const pat = cuisinePattern(a);
      if (pat) checks.push([v.some((x) => x.s.stop === "dinner" && new RegExp(pat, "i").test(mainCuisine(x.v))), "couldn't find"]);
      if (a.vibes.includes("lgbtq")) checks.push([v.some((x) => isLgbtq(x.v)), "LGBTQ"]);
      if (a.vibes.includes("rooftop")) checks.push([v.some((x) => x.v.rooftop), "ooftop"]);
      if (a.vibes.includes("live-music")) checks.push([v.some((x) => hasLiveMusic(x.v)), "live music"]);
      for (const h of ["hidden", "aesthetic"] as const) if (a.vibes.includes(h)) checks.push([v.some((x) => hasRoomVibe(x.v, h)), "couldn't find"]);
      for (const [ok, word] of checks) { r.asked++; if (ok) r.met++; else if (p.stops.some((s) => s.note?.line.includes(word))) r.said++; else r.quiet++; }
    }
    out.push(r);
  }
}
await Promise.all(Array.from({ length: 4 }, worker));
writeFileSync(process.argv[2], JSON.stringify(out));
console.log("done", out.length);
