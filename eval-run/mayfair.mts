import { normalizeAnswers } from "@/lib/plan/answers";
import { buildPlan, shortlist } from "@/lib/plan/build";
import { listAreas, planCandidates } from "@/lib/venues";
import { nights } from "./nights.mts";
const areas = listAreas();
const a = normalizeAnswers(nights.T3)!;
const pool = await planCandidates(a);
for (const [stop, l] of shortlist(a, pool, areas, "m", { top: 8, explore: 6 })) console.log(stop, l.map((e) => `${e.venue.name} [${e.venue.areaSlug}] ${e.score.toFixed(1)}`).join(" | "));
for (const s of buildPlan(a, pool, areas).stops) console.log(s.stop, "PICK", s.venue?.name, s.venue?.areaSlug, s.travel?.minutes, s.note?.line, "SWAPS", s.alternatives.map((x) => x.name).join(", "));
const seen: Record<string, number> = {};
for (let k = 0; k < 60; k++) {
  const l = shortlist(a, pool, areas, "m" + k, { top: 8, explore: 6 });
  const picks = Object.fromEntries([...l].map(([s, x]) => [s, x[Math.floor(Math.random() * x.length)].venue.slug]));
  const key = buildPlan(a, pool, areas, undefined, { picks }).stops.map((s) => s.venue?.name).join(" > ");
  seen[key] = (seen[key] ?? 0) + 1;
}
console.log(seen);
