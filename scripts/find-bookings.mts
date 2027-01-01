// Finds the booking page of every restaurant and bar that has none, by opening its own website
// in a real browser and seeing where the booking button goes. Free. `enrich:booking` reads only
// a page's plain HTML, so it misses buttons that open OpenTable and the like by script.
//
//   npm run find:bookings -- list            writes the venues to check to bookings/venues.json
//   npm run find:bookings -- look            opens their sites; writes bookings/found.json
//   npm run find:bookings -- save            saves found.json to the LIVE venue list
//   options: --limit 50   --parallel 10   --dir bookings   --kinds platform,hosted,own (save)
//
// Three steps so that only list and save, which open no websites, hold the database key. Save never
// replaces a link, and by default saves only "platform": a link that names this very venue.
// Hand-checked links go in src/lib/data/booking-corrections.ts.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { chromium } from "playwright-core";
import { areas } from "../src/lib/data/areas.ts";
import { bookingCorrections } from "../src/lib/data/booking-corrections.ts";
import { closedVenues } from "../src/lib/data/closed-venues.ts";
import { deadLinks } from "../src/lib/data/dead-links.ts";
import { fitCorrections } from "../src/lib/data/fit-corrections.ts";
import { findBooking, surelyTheirs, tellsApart, type Found, type Result, type Target } from "./lib/booking-finder.mts";

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: "string", default: "bookings" },
    limit: { type: "string", default: "100000" },
    parallel: { type: "string", default: "10" },
    kinds: { type: "string", default: "platform" },
  },
});
const venuesFile = `${args.dir}/venues.json`;
const foundFile = `${args.dir}/found.json`;
type Listed = { venues: Target[]; taken: string[] };
type Line = { id: string; slug: string; name: string; type: string; area?: string } & Result;
const read = <T,>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;
const write = (file: string, data: unknown) => writeFileSync(file, `${JSON.stringify(data, null, 1)}\n`);

function database() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.");
  return createClient(url, key, { auth: { persistSession: false } });
}

async function list() {
  type Row = { id: string; slug: string; name: string; type: string; address: string | null; area_slug: string; website_url: string | null; booking_url: string | null; booking_platform: string | null; booking_platform_id: string | null; accepts_reservations: boolean | null };
  const db = database();
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from("venues")
      .select("id, slug, name, type, address, area_slug, website_url, booking_url, booking_platform, booking_platform_id, accepts_reservations")
      .eq("published", true)
      .order("rating", { ascending: false, nullsFirst: false })
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(`Reading venues: ${error.message}`);
    rows.push(...(data as Row[]));
    if (data.length < 1000) break;
  }
  const dead = new Set(deadLinks);
  const site = (link: string | null) => { try { return new URL(link!).hostname.replace(/^www\./, ""); } catch { return ""; } };
  const onSite = new Map<string, Row[]>();
  for (const r of rows) onSite.set(site(r.website_url), [...(onSite.get(site(r.website_url)) ?? []), r]);
  const tally = new Map<string, number>();
  const count = (k: string) => tally.set(k, (tally.get(k) ?? 0) + 1);
  const venues: Target[] = [];
  for (const r of rows) {
    if (closedVenues.has(r.slug)) continue;
    const why =
      r.booking_url || bookingCorrections[r.slug] ? "has a booking page"
      : r.accepts_reservations === false || fitCorrections[r.slug]?.bookings === "walk-in" ? "walk-in only"
      : !r.website_url ? "no website saved"
      : dead.has(r.website_url) ? "website is a dead link"
      : "to check";
    count(`${r.type}: ${why}`);
    if (why !== "to check" || r.type === "club") continue;
    venues.push({ id: r.id, slug: r.slug, name: r.name, type: r.type, area: areas.find((a) => a.slug === r.area_slug)?.name, address: r.address, website: r.website_url!, tells: tellsApart(r.name, onSite.get(site(r.website_url))!.filter((o) => o !== r).map((o) => o.name)) });
  }
  const taken = rows.filter((r) => r.booking_platform_id).map((r) => `${r.booking_platform}:${r.booking_platform_id}`);
  mkdirSync(args.dir!, { recursive: true });
  write(venuesFile, { venues, taken } satisfies Listed);
  writeFileSync(`${args.dir}/before.txt`, `${[...tally].sort().map(([k, n]) => `${k}: ${n}`).join("\n")}\n`);
  console.log([...tally].sort().map(([k, n]) => `${k}: ${n}`).join("\n"));
  console.log(`\n${venues.length} restaurants and bars to check.`);
}

/** Leaves out links that may be somewhere else's: two venues can't share one, and see surelyTheirs(). */
function onlySure(lines: Line[], venues: Target[], taken: string[]): Line[] {
  const venue = new Map(venues.map((v) => [v.id, v]));
  const key = (l: Line) => (l.kind === "platform" ? `${l.platform}:${l.platformId ?? l.url}` : l.kind === "hosted" || l.kind === "own" ? l.url.toLowerCase().replace(/\/$/, "") : "");
  const uses = new Map<string, number>(taken.map((t) => [t, 1]));
  for (const l of lines) if (key(l)) uses.set(key(l), (uses.get(key(l)) ?? 0) + 1);
  const unsure = (l: Line) => uses.get(key(l))! > 1 || (l.kind === "platform" && !surelyTheirs(venue.get(l.id)!, l));
  return lines.map((l) => (key(l) && unsure(l) ? { id: l.id, slug: l.slug, name: l.name, type: l.type, area: l.area, kind: "unclear", options: [(l as Found).url] } : l));
}

async function look() {
  const { venues, taken } = read<Listed>(venuesFile);
  const queue = venues.slice(0, Number(args.limit));
  const total = queue.length;
  const lines: Line[] = [];
  const browser = await chromium.launch({ channel: "chrome", args: ["--disable-dev-shm-usage"] });
  async function worker() {
    for (let v = queue.shift(); v; v = queue.shift()) {
      const result = await findBooking(browser, v);
      lines.push({ id: v.id, slug: v.slug, name: v.name, type: v.type, area: v.area, ...result });
      if (lines.length % 50 === 0) {
        console.log(`${lines.length} of ${total}`);
        write(foundFile, lines);
      }
    }
  }
  await Promise.all(Array.from({ length: Number(args.parallel) }, worker));
  await browser.close();
  const done = onlySure(lines, venues, taken).sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  write(foundFile, done);
  const tally = new Map<string, number>();
  for (const l of done) tally.set(`${l.type}: ${l.kind}`, (tally.get(`${l.type}: ${l.kind}`) ?? 0) + 1);
  for (const l of done) if ("url" in l) console.log(`${l.kind}  ${l.name} (${l.area}): ${l.url}`);
  console.log(`\n${[...tally].sort().map(([k, n]) => `${k}: ${n}`).join("\n")}\nNothing saved.`);
}

async function save() {
  const db = database();
  const kinds = args.kinds!.split(",");
  const lines = read<Line[]>(foundFile).filter((l): l is Line & Found => "url" in l && kinds.includes(l.kind));
  let saved = 0;
  for (const l of lines) {
    const update = { booking_url: l.url, booking_platform: l.platform, booking_platform_id: l.platformId, ...(l.kind === "own" ? {} : { accepts_reservations: true }) };
    const { data, error } = await db.from("venues").update(update).eq("id", l.id).is("booking_url", null).select("id");
    if (error) throw new Error(`Saving ${l.name}: ${error.message}`);
    saved += data.length;
  }
  console.log(`${saved} of ${lines.length} booking pages saved.`);
}

const steps: Record<string, () => Promise<void>> = { list, look, save };
const step = steps[positionals[0] ?? ""];
if (!step) throw new Error("Say which step: list, look or save.");
await step();
