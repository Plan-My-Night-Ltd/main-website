// Finds venues' Instagram accounts on their own websites, for the Instagram button. Free:
// it reads the homepage each venue already links to, and the contact page if that has none.
// Pages a site's robots.txt closes to bots aren't read.
//
//   npm run find:instagram                 dry run: prints what it would save, writes nothing
//   npm run find:instagram -- --apply      saves them
//   npm run find:instagram -- --limit 50   only the first 50, best-rated first
//
// Only venues with no account are touched, so one set by hand or from Foursquare is never
// replaced. An account is saved only when it looks like the venue's own: it shares a name with
// the venue or its website. A pub company's or a web designer's account is left out and listed.

import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { accountsIn, ownAccount } from "./lib/instagram-finder.mts";
import { BOT_AGENT, mayOpen } from "./lib/robots.mts";

const PARALLEL = 16;
const TIMEOUT_MS = 15_000;
const MAX_BYTES = 3_000_000;

const { values: args } = parseArgs({
  options: { apply: { type: "boolean", default: false }, limit: { type: "string", default: "100000" } },
});
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.");
const db = createClient(url, serviceKey, { auth: { persistSession: false } });

type Venue = { id: string; name: string; website_url: string };
const venues: Venue[] = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await db
    .from("venues")
    .select("id, name, website_url")
    .eq("published", true)
    .or("instagram_handle.is.null,instagram_handle.eq.")
    .not("website_url", "is", null)
    .order("rating", { ascending: false, nullsFirst: false })
    .order("id")
    .range(from, from + 999);
  if (error) throw new Error(`Reading venues: ${error.message}`);
  venues.push(...(data as Venue[]));
  if (data.length < 1000) break;
}
venues.splice(Number(args.limit));
console.log(`${venues.length} venues with a website and no Instagram account.`);

async function page(address: string): Promise<{ html: string; at: string } | null> {
  try {
    if (!(await mayOpen(address))) return null;
    const res = await fetch(address, {
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "User-Agent": BOT_AGENT, Accept: "text/html" },
    });
    if (!res.ok || !/html/i.test(res.headers.get("content-type") ?? "")) return null;
    return { html: (await res.text()).slice(0, MAX_BYTES), at: res.url };
  } catch {
    return null; // down, too slow or refusing robots: left for another day
  }
}

const sites = new Map<string, Promise<{ handles: string[]; at: string } | null>>(); // a chain's branches share a page
async function look(website: string) {
  const home = await page(website);
  if (!home) return null;
  const handles = accountsIn(home.html);
  if (handles.length) return { handles, at: home.at };
  const contact = await page(new URL("/contact", home.at).href);
  return { handles: contact ? accountsIn(contact.html) : [], at: home.at };
}

let unreachable = 0, none = 0, saved = 0;
const found: string[] = [], unsure: string[] = [];
const queue = [...venues];
async function worker() {
  for (let v = queue.shift(); v; v = queue.shift()) {
    if (!sites.has(v.website_url)) sites.set(v.website_url, look(v.website_url));
    const site = await sites.get(v.website_url)!;
    if (!site) { unreachable++; continue; }
    if (!site.handles.length) { none++; continue; }
    const handle = ownAccount(v.name, site.at, site.handles);
    if (!handle) { unsure.push(`${v.name}: ${site.handles.map((h) => `@${h}`).join(", ")}`); continue; }
    found.push(`${v.name}: @${handle}`);
    if (!args.apply) continue;
    const { error } = await db.from("venues").update({ instagram_handle: handle }).eq("id", v.id).or("instagram_handle.is.null,instagram_handle.eq.");
    if (error) throw new Error(`Saving ${v.name}: ${error.message}`);
    saved++;
  }
}
await Promise.all(Array.from({ length: PARALLEL }, worker));

console.log(`\nFound (${found.length})\n${found.sort().join("\n")}`);
console.log(`\nNot sure it's theirs, left out (${unsure.length})\n${unsure.sort().join("\n")}`);
console.log(`\n${found.length} found, ${unsure.length} unsure, ${none} with no link on their site, ${unreachable} sites we couldn't read. ${args.apply ? `${saved} saved.` : "Dry run: nothing saved."}`);
