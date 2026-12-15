// Fills in venues' Instagram accounts from Foursquare, for the venue pop-up's
// Instagram button. The monthly import (scripts/import-venues.mts) now does this for
// every venue it finds, so this is for venues it hasn't reached since: one Place
// Details call per venue, best-rated first. Asking for social media makes each one a
// Premium call (about 1.9 cents), so all ~2,300 venues come to about $45.
//
//   npm run fetch:instagram -- --limit 200   (default: every venue still to look up)
//   --dry-run   (call Foursquare and print what it finds, but don't write)
//
// Only venues with no handle yet are looked up, and a handle set by hand is never
// replaced. A venue Foursquare has none for is saved as "" so it isn't paid for twice.

import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { instagramHandle } from "../src/lib/instagram.ts";

const FSQ_VERSION = "2025-06-17";
const USD_PER_CALL = 18.75 / 1000; // Premium tier
const PARALLEL = 4;

const { values: args } = parseArgs({
  options: {
    limit: { type: "string", default: "100000" },
    "dry-run": { type: "boolean", default: false },
  },
});

const fsqKey = process.env.FOURSQUARE_API_KEY;
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!fsqKey) throw new Error("FOURSQUARE_API_KEY isn't set.");
if (!url || !serviceKey) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.");
const db = createClient(url, serviceKey, { auth: { persistSession: false } });

type Venue = { id: string; name: string; fsq_id: string };
const venues: Venue[] = [];
for (let from = 0; venues.length < Number(args.limit); from += 1000) {
  const { data, error } = await db
    .from("venues")
    .select("id, name, fsq_id")
    .eq("published", true)
    .not("fsq_id", "is", null)
    .is("instagram_handle", null)
    .order("rating", { ascending: false, nullsFirst: false })
    .order("id")
    .range(from, from + 999);
  if (error) throw new Error(`Reading venues: ${error.message}`);
  venues.push(...(data as Venue[]));
  if (data.length < 1000) break;
}
venues.splice(Number(args.limit));
console.log(`${venues.length} venues to look up, about $${(venues.length * USD_PER_CALL).toFixed(2)}.`);

async function socialMedia(fsqId: string): Promise<string | undefined> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`https://places-api.foursquare.com/places/${fsqId}?fields=social_media`, {
      headers: { Authorization: `Bearer ${fsqKey}`, "X-Places-Api-Version": FSQ_VERSION, Accept: "application/json" },
    });
    if (res.ok) return ((await res.json()) as { social_media?: { instagram?: string } }).social_media?.instagram;
    if ((res.status === 429 || res.status >= 500) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      continue;
    }
    throw new Error(`Foursquare ${res.status}: ${await res.text()}`);
  }
}

let calls = 0, found = 0, done = 0;
const queue = [...venues];
async function worker() {
  for (let v = queue.shift(); v; v = queue.shift()) {
    calls++;
    const handle = instagramHandle(await socialMedia(v.fsq_id));
    if (handle) found++;
    if (args["dry-run"]) console.log(`${v.name}: ${handle ? `@${handle}` : "none"}`);
    else {
      const { error } = await db.from("venues").update({ instagram_handle: handle ?? "" }).eq("id", v.id).is("instagram_handle", null);
      if (error) throw new Error(`Saving ${v.name}: ${error.message}`);
    }
    if (++done % 100 === 0) console.log(`${done} of ${venues.length} looked up, ${found} on Instagram`);
  }
}
await Promise.all(Array.from({ length: PARALLEL }, worker));

console.log(
  `\nDone: ${found} of ${calls} venues have an Instagram account on Foursquare. About $${(calls * USD_PER_CALL).toFixed(2)} spent.` +
    (args["dry-run"] ? " Dry run: nothing written." : ""),
);
