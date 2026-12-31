// Temporary: does each Mood choice lead to the right kind of venue, on the live data?
import { normalizeAnswers } from "@/lib/plan/answers";
import { buildPlan, shortlist, stopCell } from "@/lib/plan/build";
import { listAreas, planCandidates, shownAreas } from "@/lib/venues";
const areas = listAreas();
const b = { date: "2027-02-06", start: "19:30", transport: "walk", group: "friends", partySize: 4, cuisines: [], vibes: [], music: "any" };
type T = { n: number; hit: number; told: number; list: number; right: number; miss: string[] };
const t = new Map<string, T>();
const get = (k: string) => t.get(k) ?? (t.set(k, { n: 0, hit: 0, told: 0, list: 0, right: 0, miss: [] }), t.get(k)!);
const f2 = (f: string) => (v: any) => Boolean(v.fit && v.fit[f] >= 2);
type Job = { key: string; stop: string; a: any; ok: (v: any, closes: number, a: any) => boolean };
const jobs: Job[] = [];
const cell = (v: any, closes: number, a: any) => stopCell("drinks", a)!.fits(v, closes);
for (const { slug: area } of shownAreas()) for (const budget of [2, 3]) {
  const add = (key: string, stop: string, x: object, ok: Job["ok"]) => jobs.push({ key, stop, a: { ...b, area, budget, ...x }, ok });
  for (const energy of ["chilled", "buzzy"]) {
    add(`${energy}: drinks`, "drinks", { kind: "dinner-drinks", energy }, f2(energy));
    add(`${energy}: dinner`, "dinner", { kind: "dinner-drinks", energy }, f2(energy));
    add(`${energy} + Pub: a pub`, "drinks", { kind: "dinner-drinks", energy, vibes: ["pub"] }, cell);
    add(`${energy} + DJ: a bar with a DJ`, "drinks", { kind: "dinner-drinks", energy, vibes: ["dj"] }, cell);
    add(`${energy} + DJ: scored for dancing`, "drinks", { kind: "dinner-drinks", energy, vibes: ["dj"] }, f2("dancing"));
  }
  add("Full night + DJ: a bar with a DJ", "drinks", { kind: "full", energy: "buzzy", vibes: ["dj"] }, cell);
  add("Live music", "drinks", { kind: "dinner-drinks", energy: "buzzy", vibes: ["live-music"] }, f2("live_music"));
  add("Hidden gem", "drinks", { kind: "dinner-drinks", energy: "chilled", vibes: ["hidden"] }, f2("hidden"));
  add("Aesthetic", "drinks", { kind: "dinner-drinks", energy: "chilled", vibes: ["aesthetic"] }, f2("aesthetic"));
  add("Rooftop", "drinks", { kind: "dinner-drinks", energy: "buzzy", vibes: ["rooftop"] }, (v) => Boolean(v.rooftop));
  add("Music R&B: dancing", "club", { kind: "full", energy: "buzzy", music: "rnb-hiphop", transport: "cab" }, f2("rnb_hiphop"));
  add("Music house: dancing", "club", { kind: "full", energy: "buzzy", music: "house-electronic", transport: "cab" }, f2("house_electronic"));
  add("Music chart: dancing", "club", { kind: "full", energy: "buzzy", music: "chart-party", transport: "cab" }, f2("chart_party"));
}
const cache = new Map<string, Promise<any[]>>();
async function worker() {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const a = normalizeAnswers(j.a)!; const ck = JSON.stringify(a);
    if (!cache.has(ck)) cache.set(ck, planCandidates(a));
    const pool = await cache.get(ck)!;
    const s = buildPlan(a, pool, areas).stops.find((x) => x.stop === j!.stop); const r = get(j.key); r.n++;
    if (!s?.venue) { r.miss.push(`${a.area} ${"£".repeat(a.budget)}: nothing`); continue; }
    if (j.ok(s.venue, s.closes ?? 0, a)) r.hit++; else { if (s.note) r.told++; r.miss.push(`${a.area} ${"£".repeat(a.budget)}: ${s.venue.name}${s.note ? " (page says so)" : ""}`); }
    const l = shortlist(a, pool, areas, ck, { top: 8, explore: 6 }).get(j.stop as any) ?? [];
    r.list += l.length; r.right += l.filter((e) => j!.ok(e.venue, e.closes, a)).length;
  }
}
await Promise.all(Array.from({ length: 5 }, worker));
for (const [k, r] of [...t].sort()) console.log(`${k}\n  pick right ${r.hit}/${r.n}, wrong but the page says so ${r.told}, shortlist right ${Math.round((100 * r.right) / Math.max(1, r.list))}%\n  misses: ${r.miss.slice(0, 40).join("; ")}`);
