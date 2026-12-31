import { normalizeAnswers } from "@/lib/plan/answers";
import { distanceKm, shortlist } from "@/lib/plan/build";
import { listAreas, planCandidates } from "@/lib/venues";
import { nights } from "./nights.mts";
const areas = listAreas();
for (const [id, raw] of Object.entries(nights)) {
  const a = normalizeAnswers(raw)!;
  const pool = await planCandidates(a);
  const c = areas.find((x) => x.slug === a.area);
  for (const [stop, list] of shortlist(a, pool, areas, "x:" + id, { top: 8, explore: 6 }))
    console.log(`${id} ${stop}: ` + list.map((e) => `${e.venue.name} [${e.venue.areaSlug}${c ? " " + distanceKm(e.venue, c).toFixed(1) : ""}${e.venue.rooftop ? " roof" : ""}] ${e.score.toFixed(1)}`).join(" | "));
}
import { buildPlan } from "@/lib/plan/build";
for (const [id, raw] of Object.entries(nights)) {
  const a = normalizeAnswers(raw)!;
  console.log("PLAN", id, buildPlan(a, await planCandidates(a), areas).stops.map((s) => `${s.stop}: ${s.venue?.name} [${s.venue?.areaSlug}]${s.note ? " NOTE " + s.note.line : ""}`).join(" > "));
}
