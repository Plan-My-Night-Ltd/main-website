// Temporary: many realistic nights on the live venue data. Reads only. Works on old and new code.
import { writeFileSync } from "node:fs";
import { normalizeAnswers, wantedMusic } from "@/lib/plan/answers";
import { buildPlan, distanceKm } from "@/lib/plan/build";
import { serviceSupabase } from "@/lib/supabase/service";
import { tagsFromFit } from "@/lib/plan/fit";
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
  "ordinary, full night": { kind: "full", energy: "buzzy" },
  "ordinary, dinner and drinks": { kind: "dinner-drinks", energy: "chilled" },
  "aesthetic, just dinner": { kind: "dinner", energy: "buzzy", vibes: ["aesthetic"], group: "date", partySize: 2 },
};
const jobs = pick.flatMap((area) => Object.entries(variants).flatMap(([name, v]) => [2, 3].map((budget) => ({ area, name, v, budget }))));
const out: object[] = [];
// Counts only: how many places are known for each kind of music.
const rows: any[] = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await serviceSupabase()!.from("venue_fit").select("fit, venues!inner (slug, type, area_slug, lat, lng, price_band, published)").eq("venues.published", true).order("venue_id").range(from, from + 999);
  if (error) throw new Error(error.message);
  rows.push(...data);
  if (data.length < 1000) break;
}
const places = rows.map((r) => ({ ...r.venues, band: r.venues.price_band ?? (r.fit.price || null), tags: tagsFromFit(r.fit).music }));
const supply: Record<string, number> = {};
for (const p of places) for (const t of ["(all)", ...p.tags]) { const k = `${p.type} ${t} £${p.band ?? "?"}`; supply[k] = (supply[k] ?? 0) + 1; }
const hours = new Map<string, any[]>();
{
  const { data } = await serviceSupabase()!.from("venues").select("slug, name, venue_hours (weekday, opens, closes)").eq("published", true).eq("type", "club");
  for (const v of data ?? []) hours.set(v.slug, [v.name, ...(v.venue_hours as any[]).filter((h) => h.weekday === 5).map((h) => `${h.opens}-${h.closes}`)]);
}
const why = (tag: string | null, c: { lat: number; lng: number }, bands: number[], pool: any[]) => places.filter((p) => p.type === "club" && p.tags.includes(tag) && distanceKm(p, c) <= 2 && (p.band === null || bands.includes(p.band))).map((p) => [...(hours.get(p.slug) ?? ["?"]), distanceKm(p, c).toFixed(1) + "km", pool.some((v) => v.slug === p.slug) ? "in pool" : "not in pool"].join(" "));
const reach = (tag: string | null, c: { lat: number; lng: number }, km: number, bands: number[] | null) => places.filter((p) => p.type === "club" && p.tags.includes(tag) && distanceKm(p, c) <= km && (!bands || p.band === null || bands.includes(p.band))).length;
let failed = 0;
async function worker() {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    try {
      const a = normalizeAnswers({ ...base, ...j.v, area: j.area, budget: j.budget })!;
      const pool = await planCandidates(a);
      const t0 = performance.now();
      const plan = buildPlan(a, pool, areas);
      const ms = Math.round(performance.now() - t0);
      const has = (v: any) => a.music !== "any" ? v.musicTags.includes(wantedMusic(a, "club")) : v.vibeTags.includes(a.vibes[0]);
      const target = a.music !== "any" ? plan.stops.filter((s) => s.stop === "club") : plan.stops.filter((s) => s.stop !== "club");
      const centre = areas.find((x) => x.slug === j!.area)!;
      out.push({
        ms, area: j.area, name: j.name, budget: j.budget, pool: pool.length, scored: pool.filter((v) => (v as any).fit).length,
        clubsNear: a.music === "any" ? undefined : { anyPrice2km: reach(wantedMusic(a, "club"), centre, 2, null), budget2km: reach(wantedMusic(a, "club"), centre, 2, [a.budget, a.budget - 1]), budget5km: reach(wantedMusic(a, "club"), centre, 5, [a.budget, a.budget - 1]) },
        why: a.music === "any" ? undefined : why(wantedMusic(a, "club"), centre, [a.budget, a.budget - 1], pool),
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
console.log(JSON.stringify(supply, Object.keys(supply).sort(), 1));
console.log(out.length, "nights", failed, "failed");

{
  const hit = /strip ?club|gentlem[ae]n.?s club|lap.?danc|table.?danc|adult entertainment|striptease|sexual entertainment|swingers/i;
  const found: string[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await serviceSupabase()!.from("venues").select("slug, name, type, area_slug, fsq_categories, fsq_tastes, ai_summary, description, venue_fit (fit)").eq("published", true).in("type", ["club", "bar"]).order("slug").range(from, from + 999);
    for (const v of (data ?? []) as any[]) {
      const m = JSON.stringify([v.name, v.fsq_categories, v.fsq_tastes, v.ai_summary, v.description, v.venue_fit]).match(hit);
      if (m) found.push(`${v.slug} | ${v.name} | ${v.type} | ${v.area_slug} | ${v.fsq_categories} | ${m[0]}`);
    }
    if ((data ?? []).length < 1000) break;
  }
  console.log("ADULT\n" + found.join("\n"));
}
