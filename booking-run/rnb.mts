// Temporary: how often an R&B and hip-hop night finds a club known for it. Reads only.
import { normalizeAnswers } from "@/lib/plan/answers";
import { buildPlan } from "@/lib/plan/build";
import { listAreas, planCandidates, shownAreas } from "@/lib/venues";
import { fitCorrections } from "@/lib/data/fit-corrections";
import { closedVenues } from "@/lib/data/closed-venues";
const stage = process.argv[2];
const closed = ["mahiki", "mahiki-kensington", "amika-london", "dstrkt-vip-area", "wyld", "no-41", "no41", "no-41-kensington", "the-la-club"];
if (stage !== "now") {
  closed.forEach((s) => closedVenues.add(s));
  Object.assign(fitCorrections, { "trapeze-bar": { rnb_hiphop: 2 }, lighthouse: { rnb_hiphop: 2 }, "zoo-bar-and-club": { rnb_hiphop: 2 }, "the-reign": { rnb_hiphop: 2 } });
}
const extra: [string, number, number, number][] = [["Aquum", 51.463, -0.133, 2], ["Soul Lounge", 51.4627, -0.1337, 2], ["Tropix", 51.4647, -0.13, 2], ["Rumour", 51.5073, -0.1418, 4], ["Dear Darling", 51.5075, -0.1385, 4], ["Itzel", 51.51, -0.143, 4]];
const areas = listAreas(); const got = new Map<string, number>(); const misses: string[] = []; let n = 0, hit = 0, dead = 0, mid = 0, midDead = 0;
for (const { slug: area } of shownAreas()) for (const budget of [1, 2, 3, 4]) {
  const a = normalizeAnswers({ date: "2027-02-06", start: "19:30", transport: "cab", group: "friends", partySize: 4, cuisines: [], vibes: [], kind: "full", energy: "buzzy", music: "rnb-hiphop", area, budget })!;
  const pool: any[] = await planCandidates(a);
  if (stage === "all") { const like = pool.find((v) => v.type === "club" && v.fit); if (like) for (const [name, lat, lng, price] of extra) pool.push({ ...like, slug: `x-${name}`, name, lat, lng, areaSlug: lat < 51.48 ? "clapham" : "mayfair", priceBand: price, rating: undefined, musicTags: ["hiphop-rnb"], fit: { ...like.fit, rnb_hiphop: 3, dancing: 3, price }, hours: [4, 5].map((weekday) => ({ weekday, opens: "22:00", closes: "03:30" })) }); }
  const s = buildPlan(a, pool, areas).stops.find((x: any) => x.stop === "club") as any; n++;
  const v = s?.venue; const ok = Boolean(v?.fit?.rnb_hiphop >= 2);
  if (v) got.set(v.name, (got.get(v.name) ?? 0) + 1);
  if (ok) { hit++; if (budget === 2 || budget === 3) mid++; if (closed.includes(v.slug)) { dead++; if (budget === 2 || budget === 3) midDead++; } } else misses.push(`${area} ${"£".repeat(budget)}: ${v?.name ?? "nothing"}`);
}
console.log(`${stage}: ${hit}/${n} R&B, of which closed ${dead}; at ££ and £££ ${mid}/54, closed ${midDead}`);
console.log([...got].sort((x, y) => y[1] - x[1]).map(([k, c]) => `${k} ${c}`).join(", "));
console.log("misses:", misses.join("; "), "\n");
