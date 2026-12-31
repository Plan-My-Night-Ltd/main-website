// Finds venues that have closed for good and stops the site suggesting them (D-56).
// Foursquare can't be relied on for this: it still lists Mister Nice as open. So each
// venue is looked up on Google Maps, which marks places "Permanently closed".
//
//   npm run check:closed                      (look only: nothing written)
//   npm run check:closed -- --apply           (also unpublish the closed ones)
//   options: --source google|apify   (default google)
//            --areas soho,mayfair  --slugs mister-nice,lio  --limit 100
//            --max-usd 2             (Apify spend cap; it's about $0.005 a venue)
//            --save found.json / --from found.json   (keep or reuse what was found)
// Run again with the same --save file, a stopped check carries on from where it got to.
//
// google: the Places API, with GOOGLE_MAPS_API_KEY. One or two calls a venue, on SKUs
//         with a free monthly allowance; check it covers a full run (about 2,900 venues)
//         on Google's price list. Needs billing on in Google Cloud.
// apify:  Apify's Google Maps Scraper, with APIFY_TOKEN. About $14 for every venue.
//
// A venue counts as closed only when Google has a place with a similar name within 150 m,
// marked permanently closed, and no open one there. Unpublished venues stay unpublished
// through the monthly import. Ones a person checked (`verified`) are only listed, and so
// are temporary closures and venues Google can't find, for someone to look at. Venues in
// src/lib/data/closed-venues.ts are unpublished too.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { closedVenues } from "../src/lib/data/closed-venues.ts";
import { km, MAX_MATCH_KM, runActor, searchFor, similarNames } from "./lib/google-maps.mts";

const { values: args } = parseArgs({
  options: {
    source: { type: "string", default: "google" },
    areas: { type: "string" },
    slugs: { type: "string" },
    limit: { type: "string", default: "10000" },
    "max-usd": { type: "string", default: "2" },
    save: { type: "string" },
    from: { type: "string" },
    apply: { type: "boolean", default: false },
  },
});
const source = args.source!;
if (!["google", "apify"].includes(source)) throw new Error("--source must be google or apify");
const maxUsd = Number(args["max-usd"]);
const limit = Number(args.limit);
if (!(maxUsd > 0) || !(limit > 0)) throw new Error("--max-usd and --limit must be numbers above 0");

const PARALLEL = 10;
// Google allows 600 searches a minute, and the site's venue photos share that.
const SEARCHES_A_MINUTE = 450;
const APIFY_BATCH = 100;
// More than this share closed means the lookup has gone wrong, not that London has.
const MAX_CLOSED_SHARE = 0.15;
const MIN_FOR_SHARE = 40;

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.");
const db = createClient(url, serviceKey, { auth: { persistSession: false } });

type VenueRow = { id: string; slug: string; name: string; address: string | null; lat: number; lng: number; area_slug: string; google_place_id: string | null; verified: boolean };
type State = "open" | "temporarily closed" | "closed";
type Found = { name: string; lat: number; lng: number; state: State };

// ---------- Our venues ----------

const venues: VenueRow[] = [];
for (let from = 0; ; from += 1000) {
  let q = db
    .from("venues")
    .select("id, slug, name, address, lat, lng, area_slug, google_place_id, verified")
    .eq("published", true)
    .order("id")
    .range(from, from + 999);
  if (args.areas) q = q.in("area_slug", args.areas.split(","));
  if (args.slugs) q = q.in("slug", args.slugs.split(","));
  const { data, error } = await q;
  if (error) throw new Error(`Reading venues: ${error.message}`);
  venues.push(...(data as VenueRow[]));
  if (data.length < 1000) break;
}
const byHand = venues.filter((v) => closedVenues.has(v.slug));
const toCheck = venues.filter((v) => !closedVenues.has(v.slug)).slice(0, limit);

// ---------- Google's Places API ----------

type GooglePlace = { displayName?: { text: string }; location?: { latitude: number; longitude: number }; businessStatus?: string };

const states: Record<string, State> = { OPERATIONAL: "open", CLOSED_TEMPORARILY: "temporarily closed", CLOSED_PERMANENTLY: "closed" };
const fromGoogle = (p: GooglePlace): Found[] =>
  p.location && p.businessStatus && states[p.businessStatus]
    ? [{ name: p.displayName?.text ?? "", lat: p.location.latitude, lng: p.location.longitude, state: states[p.businessStatus] }]
    : [];

async function google<T>(path: string, mask: string, body?: object): Promise<T | null> {
  for (let attempt = 0; ; attempt++) {
    let res: Response | undefined;
    try {
      res = await fetch(`https://places.googleapis.com/v1/${path}`, {
        method: body ? "POST" : "GET",
        headers: { "X-Goog-Api-Key": process.env.GOOGLE_MAPS_API_KEY!, "X-Goog-FieldMask": mask, "Content-Type": "application/json" },
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (e) {
      if (attempt >= 3) throw new Error(`Google Places didn't answer: ${e}`);
    }
    if (res?.ok) return (await res.json()) as T;
    if (res?.status === 404) return null;
    if (res && ((res.status < 500 && res.status !== 429) || attempt >= 3)) {
      const hint = res.status === 403 ? ' (check the key allows "Places API (New)" and billing is on)' : "";
      throw new Error(`Google Places ${res.status}${hint}: ${(await res.text()).slice(0, 300)}`);
    }
    // Over the limit for this minute: wait for the next one.
    await new Promise((r) => setTimeout(r, res?.status === 429 ? 20_000 : 1000 * 2 ** attempt));
  }
}

// The place we matched before, when we have it: a search can leave closed places out.
async function askGoogle(v: VenueRow): Promise<Found[]> {
  if (v.google_place_id) {
    const place = await google<GooglePlace>(`places/${encodeURIComponent(v.google_place_id)}`, "displayName,location,businessStatus");
    const found = place ? fromGoogle(place) : [];
    // An open one settles it. A closed one is checked against a search, in case it reopened under a new listing.
    if (found[0]?.state === "open") return found;
    return [...found, ...(await searchGoogle(v))];
  }
  return searchGoogle(v);
}

let nextSearch = 0;
async function searchTurn() {
  const at = Math.max(Date.now(), nextSearch);
  nextSearch = at + 60_000 / SEARCHES_A_MINUTE;
  await new Promise((r) => setTimeout(r, at - Date.now()));
}

async function searchGoogle(v: VenueRow): Promise<Found[]> {
  await searchTurn();
  const res = await google<{ places?: GooglePlace[] }>("places:searchText", "places.displayName,places.location,places.businessStatus", {
    textQuery: v.address ? searchFor(v) : `${v.name}, London`,
    pageSize: 5,
    locationBias: { circle: { center: { latitude: v.lat, longitude: v.lng }, radius: 150 } },
  });
  return (res?.places ?? []).flatMap(fromGoogle);
}

// ---------- Look everything up ----------

const earlier = args.from ?? (args.save && existsSync(args.save) ? args.save : undefined);
const found: Record<string, Found[]> = earlier ? JSON.parse(readFileSync(earlier, "utf8")) : {};
const toLookUp = toCheck.filter((v) => !found[v.slug]);
const keep = () => args.save && writeFileSync(args.save, JSON.stringify(found));

if (args.from) {
  console.log(`Using what was found in ${args.from}; nothing looked up.`);
} else if (source === "google") {
  if (!process.env.GOOGLE_MAPS_API_KEY) throw new Error("GOOGLE_MAPS_API_KEY isn't set. Or use --source apify.");
  console.log(`Asking Google about ${toLookUp.length} venues...`);
  // One first, so a refused key fails before the rest are sent.
  if (toLookUp[0]) found[toLookUp[0].slug] = await askGoogle(toLookUp[0]);
  const queue = toLookUp.slice(1);
  try {
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        for (let v = queue.shift(); v; v = queue.shift()) found[v.slug] = await askGoogle(v);
      }),
    );
  } finally {
    queue.length = 0;
    keep();
  }
} else {
  console.log(`Asking Google Maps about ${toLookUp.length} venues through Apify, capped at $${maxUsd}...`);
  type Place = { searchString?: string; title?: string; location?: { lat: number; lng: number }; permanentlyClosed?: boolean; temporarilyClosed?: boolean };
  let spent = 0;
  for (let i = 0; i < toLookUp.length; i += APIFY_BATCH) {
    if (maxUsd - spent < 0.5) {
      console.warn(`Stopped at --max-usd ${maxUsd}: ${toLookUp.length - i} venues not checked.`);
      break;
    }
    const batch = toLookUp.slice(i, i + APIFY_BATCH);
    const { items, usd } = await runActor<Place>(
      {
        searchStringsArray: batch.map(searchFor),
        locationQuery: "London, United Kingdom",
        maxCrawledPlacesPerSearch: 1,
        language: "en",
        skipClosedPlaces: false,
        maxReviews: 0,
        maxImages: 0,
        maxQuestions: 0,
      },
      maxUsd - spent,
    );
    spent += usd;
    for (const v of batch) {
      const mine = items.filter((p) => p.searchString?.trim().toLowerCase() === searchFor(v).trim().toLowerCase());
      found[v.slug] = mine.flatMap((p): Found[] =>
        p.location
          ? [{ name: p.title ?? "", ...p.location, state: p.permanentlyClosed ? "closed" : p.temporarilyClosed ? "temporarily closed" : "open" }]
          : [],
      );
    }
    keep(); // after every batch, so a failure later never means paying for these again
  }
  console.log(`Apify: about $${spent.toFixed(2)}.`);
}

// ---------- What it means ----------

const checked = toCheck.filter((v) => found[v.slug]);
const closed: VenueRow[] = [];
const temporary: VenueRow[] = [];
const missing: VenueRow[] = [];
for (const v of checked) {
  const same = found[v.slug].filter((p) => km(v, p) <= MAX_MATCH_KM && similarNames(v.name, p.name));
  if (same.some((p) => p.state === "open")) continue;
  if (same.some((p) => p.state === "temporarily closed")) temporary.push(v);
  else if (same.length > 0) closed.push(v);
  else missing.push(v);
}

const list = (title: string, rows: VenueRow[]) => {
  if (rows.length === 0) return;
  console.log(`\n${title}: ${rows.length}`);
  for (const v of rows) console.log(`  ${v.name} (${v.area_slug}) /venues/${v.slug}${v.verified ? "  checked by hand: look at this one yourself" : ""}`);
};
console.log(`\n${checked.length} of ${venues.length - byHand.length} venues checked.`);
list("Closed for good", closed);
list("In closed-venues.ts and still published", byHand);
list("Closed for now, left on", temporary);
list("Not found on Google, left on: worth a look", missing);

if (checked.length >= MIN_FOR_SHARE && closed.length / checked.length > MAX_CLOSED_SHARE) {
  throw new Error(`${closed.length} of ${checked.length} closed is too many to believe. Nothing written: look at the list first.`);
}

const remove = [...closed.filter((v) => !v.verified), ...byHand];
if (!args.apply) {
  console.log(`\nLooked only: nothing written. Add --apply to take ${remove.length} off the site.`);
} else {
  for (let i = 0; i < remove.length; i += 200) {
    const { error } = await db.from("venues").update({ published: false }).in("id", remove.slice(i, i + 200).map((v) => v.id));
    if (error) throw new Error(`Unpublishing: ${error.message}`);
  }
  console.log(`\n${remove.length} venues taken off the site.`);
}
