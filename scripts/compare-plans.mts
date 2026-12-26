// The blind test (LEARNINGS.md, L-015): the same briefs planned with today's tags and with
// Claude's 0 to 3 scores, side by side in a random order, without saying which is which.
//
//   npm run compare:plans                    writes the page and, separately, the answer key
//   npm run compare:plans -- --votes "..."   reads the code the page gives you
//
// The engine's own picks, before Claude's live pass chooses from its shortlist. Reads the
// database only; no AI calls. Files go to scripts/.venue-scores/ (not in git).

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { clock, friendlyTime, priceLine } from "@/lib/format";
import { normalizeAnswers, stopLabel, type Answers } from "@/lib/plan/answers";
import { buildPlan, type Plan } from "@/lib/plan/build";
import { getArea, listAreas, planCandidates } from "@/lib/venues";

const { values: args } = parseArgs({ options: { votes: { type: "string" }, show: { type: "boolean", default: false } } });
const page = "scripts/.venue-scores/blind-test.html";
const keyFile = "scripts/.venue-scores/blind-key.json";
type Key = Record<string, { brief: string; a: "tags" | "scores"; same: boolean }>;

if (args.votes) {
  const key = JSON.parse(readFileSync(keyFile, "utf8")) as Key;
  const count = { scores: 0, tags: 0, tie: 0 };
  for (const vote of args.votes.trim().split(/\s+/)) {
    const [id, pick] = vote.split("=");
    if (!key[id] || !["A", "B", "T"].includes(pick)) throw new Error(`Can't read "${vote}"`);
    const won = pick === "T" ? "tie" : pick === "A" ? key[id].a : key[id].a === "tags" ? "scores" : "tags";
    count[won]++;
    console.log(`${won.padEnd(7)} ${key[id].brief}`);
  }
  console.log(`\nNew scores ${count.scores}, current tags ${count.tags}, no difference ${count.tie}.`);
  process.exit(0);
}

type Brief = { id: string; brief: string; answers: Record<string, unknown> };
const read = (f: string) => JSON.parse(readFileSync(`docs/recommendations/${f}`, "utf8"));
const briefs: Brief[] = [
  ...(read("cases.json").cases as (Brief & { retired?: string })[]).filter((c) => !c.retired && !c.id.startsWith("grid-")),
  ...(read("blind-briefs.json").briefs as Brief[]).map((b) => ({ ...b, answers: { date: "2027-01-22", start: "19:00", music: "any", ...b.answers } })),
];

async function planWith(a: Answers, scores: boolean): Promise<Plan> {
  process.env.VENUE_SCORES = scores ? "on" : "off";
  return buildPlan(a, await planCandidates(a), listAreas());
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
// No tags, reasons or descriptions: they're worded differently by each system, which would give it away.
const night = (p: Plan) =>
  p.stops
    .map((s) => {
      const v = s.venue;
      if (!v) return `<div class="stop"><b>${stopLabel[s.stop]}</b><p>Nothing found</p></div>`;
      const link = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${v.name} ${v.address} London`)}`;
      return `<div class="stop"><b>${stopLabel[s.stop]}, ${friendlyTime(clock(s.arrive))}</b><h3><a href="${esc(link)}" target="_blank" rel="noopener">${esc(v.name)}</a></h3>
<p>${esc([v.categories?.[0], getArea(v.areaSlug)?.name, priceLine(v), v.rating && `${v.rating.toFixed(1)}/10`].filter(Boolean).join(" · "))}</p>
<p class="alt">Or: ${esc(s.alternatives.map((x) => x.name).join(", ") || "nothing else")}</p></div>`;
    })
    .join("");

const key: Key = {};
const cards: string[] = [];
const names = (p: Plan) => p.stops.map((s) => s.venue?.slug).join();
for (const b of briefs) {
  const a = normalizeAnswers(b.answers);
  if (!a) throw new Error(`${b.id}: answers don't parse`);
  const tags = await planWith(a, false);
  const scores = await planWith(a, true);
  if (args.show) {
    const line = (p: Plan) => p.stops.map((s) => `${s.venue?.name ?? "nothing"} (or ${s.alternatives.map((x) => x.name).join(", ")})`).join("\n           ");
    console.log(`\n${b.id} ${b.brief}\n  tags:    ${line(tags)}\n  scores:  ${line(scores)}`);
  }
  // A fixed coin toss per brief, so running this again doesn't reshuffle the page.
  const tagsFirst = createHash("sha256").update(`blind:${b.id}:${process.env.SUPABASE_SERVICE_ROLE_KEY}`).digest()[0] % 2 === 0;
  key[b.id] = { brief: b.brief, a: tagsFirst ? "tags" : "scores", same: names(tags) === names(scores) };
  if (key[b.id].same) continue; // the same night twice tells us nothing
  const [first, second] = tagsFirst ? [tags, scores] : [scores, tags];
  cards.push(`<section data-id="${b.id}"><h2>${esc(b.brief.replace(/\s+—.*$/, ""))}</h2><div class="pair"><div><h4>Night A</h4>${night(first)}</div><div><h4>Night B</h4>${night(second)}</div></div>
<div class="vote"><button data-v="A">A is better</button><button data-v="B">B is better</button><button data-v="T">No difference</button></div></section>`);
}
writeFileSync(keyFile, JSON.stringify(key, null, 1));
writeFileSync(
  page,
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Which night is better?</title>
<style>body{font:16px/1.45 system-ui;max-width:960px;margin:0 auto;padding:24px 16px 110px;color:#1d1b20;background:#faf9f7}section{background:#fff;border:1px solid #ddd;border-radius:12px;padding:16px 20px;margin:20px 0}h2{font-size:19px;margin:0 0 12px}h3{margin:0;font-size:17px}h4{margin:0 0 8px;color:#666}p{margin:2px 0}.pair{display:grid;grid-template-columns:1fr 1fr;gap:24px}.stop{margin-bottom:14px}.stop b{font-size:13px;color:#666}.alt{font-size:13px;color:#666}button{font:inherit;padding:9px 16px;border:1px solid #888;border-radius:8px;background:#fff;color:#1d1b20;cursor:pointer;margin:4px 6px 0 0}button.on{background:#1d1b20;color:#fff}footer{position:fixed;inset:auto 0 0;background:#fff;border-top:1px solid #ccc;padding:12px 16px;text-align:center}@media(max-width:640px){.pair{grid-template-columns:1fr}}</style>
<h1>Which night is better?</h1><p>For each request, pick the night you'd rather send that customer on. Judge the venues, and glance at the swaps ("Or"). Names open in Google Maps. Your choices are saved as you go.</p>
${cards.join("\n")}
<footer><span id="n"></span> <button id="copy">Copy my results</button><br><small id="code"></small></footer>
<script>const k="pmn-blind";let v={};try{v=JSON.parse(localStorage.getItem(k))||{}}catch{}
const all=[...document.querySelectorAll("section")];const code=()=>all.filter(s=>v[s.dataset.id]).map(s=>s.dataset.id+"="+v[s.dataset.id]).join(" ");
function draw(){for(const s of all)for(const b of s.querySelectorAll(".vote button"))b.classList.toggle("on",v[s.dataset.id]===b.dataset.v);document.getElementById("n").textContent=all.filter(s=>v[s.dataset.id]).length+" of "+all.length+" judged";document.getElementById("code").textContent=code()}
for(const s of all)for(const b of s.querySelectorAll(".vote button"))b.onclick=()=>{v[s.dataset.id]=b.dataset.v;try{localStorage.setItem(k,JSON.stringify(v))}catch{}draw()};
document.getElementById("copy").onclick=async e=>{try{await navigator.clipboard.writeText(code());e.target.textContent="Copied"}catch{e.target.textContent="Select the text below to copy"}};draw()</script></html>`,
);
console.log(`${cards.length} pairs in ${page}; ${briefs.length - cards.length} briefs gave the same night both ways.`);
