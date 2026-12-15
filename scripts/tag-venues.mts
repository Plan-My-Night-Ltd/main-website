// Claude reads what Foursquare holds on each venue and tags what it doesn't say
// outright: a cocktail bar on "Level 39" has views, a basement bar off an alley is a
// hidden gem, a late-opening bar with "DJ" in its tastes is somewhere to dance. Runs
// through the Message Batches API (half price; usually done in minutes, at most 24
// hours) and writes ai_tags, ai_music_tags, ai_setting, ai_summary, ai_tagged_at and,
// once supabase/migrations/20261205000000_ai_price.sql is applied, ai_price_band (an
// estimate for venues Foursquare has no price for). Once
// supabase/migrations/20261215000100_ai_venue_details.sql is applied it also writes
// what spec 7.5 asks for: main cuisine, chain, solo-friendly, celebration, energy,
// largest group and bookings. Hand-set tags, descriptions and Foursquare's own prices
// are never touched. Once a venue is tagged, its tags replace the keyword tags from
// the import (toVenue() in src/lib/venues.ts). Collecting a batch again with --batch is
// free, so fields from a run made before a migration can be saved afterwards.
//
//   npm run tag:venues                      (untagged published venues, up to 500)
//   options: --limit 2000   --all (re-tag everything)   --areas soho,mayfair
//            --slugs bar-remo,fabric         (just these venues, tagged or not)
//            --model claude-haiku-5-5        (default claude-opus-5-5)
//            --effort medium                 (default low)
//            --batch msgbatch_...            (collect a batch submitted earlier)
//            --dry-run                       (print one prompt and the count; no API calls)
//
// Each run prints its actual token use and cost at batch prices, and saves every
// answer to scripts/.tag-results/<batch>.json for checking.

import Anthropic from "@anthropic-ai/sdk";
import { mkdirSync, writeFileSync } from "node:fs";
import { cuisineOptions } from "@/lib/plan/answers";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";

const { values: args } = parseArgs({
  options: {
    limit: { type: "string", default: "500" },
    all: { type: "boolean", default: false },
    areas: { type: "string" },
    slugs: { type: "string" },
    effort: { type: "string", default: "low" },
    model: { type: "string", default: "claude-opus-5-5" },
    batch: { type: "string" },
    "dry-run": { type: "boolean", default: false },
  },
});

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.");
const db = createClient(url, key, { auth: { persistSession: false } });

// The same vocabulary the planner scores on (src/lib/plan/answers.ts).
const vibeTags = [
  "romantic",
  "buzzy",
  "relaxed",
  "rowdy",
  "classic",
  "glamorous",
  "hidden",
  "views",
  "aesthetic",
  "dancing",
  "live-music",
  "groups",
] as const;
const musicTags = ["house-techno", "hiphop-rnb", "live-jazz", "pop-throwbacks"] as const;
const settings = ["rooftop", "upper-floor", "ground", "basement", "unknown"] as const;
// The cuisines the form offers (screen 7), so a venue's main cuisine matches an answer.
const cuisines = [...cuisineOptions.map((c) => c.value).filter((c) => c !== "any"), "other", "none"];
const energies = ["chilled", "buzzy", "dancing"] as const;
const groupSizes = [2, 4, 6, 10, 20] as const;
const bookings = ["bookable", "walk-in", "unknown"] as const;
const effort = args.effort as "low" | "medium" | "high";
if (!["low", "medium", "high"].includes(effort)) throw new Error("--effort must be low, medium or high.");

const system = `You tag London restaurants, bars and clubs for a night-out planner. From the facts given about one venue, choose the tags that clearly apply, judge where in the building it is, and write one line about it. Use your own knowledge of the venue only if you're confident it's the same place.

Guests rely on these tags to choose where to go, and a wrong tag sends them somewhere that doesn't fit their night. So give a tag only with evidence from the facts or your confident knowledge of this venue, and leave it out when unsure. The facts come from Foursquare and are sometimes wrong or out of date; where your confident knowledge of this venue disagrees with them, go with your knowledge. Judge the room as it is on a Friday or Saturday evening.

Tags (choose any that clearly apply, none if unsure):
- romantic: intimate and quiet enough to talk, good for a date. A loud, packed room is not romantic, whatever the food.
- buzzy: a full, lively, loud room. relaxed: calm, conversation-level. Never both.
- rowdy: loud, sports, cheap drinks, karaoke.
- classic: a traditional pub or old-London institution.
- glamorous: smart and special-occasion: hotel bars, champagne bars, dressy restaurants and clubs. Not ordinary pubs, and not warehouse or underground clubs.
- hidden: a speakeasy, basement, unmarked door or side-street find. Never a chain, and never a venue on a main shopping street.
- views: only a rooftop, a roof terrace, or a room on a high floor with a view over London; an address on a high floor (e.g. "Level 31", "12th Floor") or "rooftop" in the name counts. "Scenic views" in the tastes alone, a riverside pub or a garden does not.
- aesthetic: a beautiful, design-led room people photograph.
- dancing: a DJ and a dance floor most weekends, or a club.
- live-music: live bands, jazz, blues, piano or cabaret on most nights it's open. An occasional band or a weekly session doesn't count.
- groups: big tables, takes bookings for six or more, beer halls.
Music (only for bars and clubs, only what it plays on most nights, the main style first, at most two): house-techno, hiphop-rnb, live-jazz, pop-throwbacks (chart, party and throwback hits).
Setting: rooftop (it has a roof terrace or rooftop bar guests use), upper-floor, ground, basement, or unknown. Use unknown unless the facts or your confident knowledge of the venue say.
Cuisine (restaurants, and bars where food is the main draw): the one that most of the menu belongs to: ${cuisines.filter((c) => c !== "other" && c !== "none").join(", ")}. "asian" covers Thai, Korean, Vietnamese, Malaysian and other Asian food apart from Japanese, Chinese and Indian; "latin" covers Mexican, Peruvian, Brazilian, Venezuelan and other Latin American food; "middle-eastern" covers Lebanese, Turkish, Persian, Israeli and Greek. Use other if none fits, and none for bars, pubs and clubs.
Chain: true if it is one of several sites under the same name, or a pub run under a pub company's brand (e.g. Nicholson's, O'Neill's, Wetherspoon). False for a one-off, including a single venue from a well-known chef or group.
Solo: true if someone on their own would be comfortable: bar or counter seating, or a place people often go alone (a jazz or blues bar with a bar). False for table-booking bars and venues built around groups.
Celebration: true if it suits a birthday or a special occasion: a sense of occasion, and it takes bookings for groups.
Energy: chilled (conversation level), buzzy (lively and loud), or dancing (people dance there on a weekend night).
Largest group: the largest group that can sit or stand together there, usually with a booking: 2, 4, 6, 10 or 20.
Bookings: bookable if it takes reservations, walk-in if it is known not to take them, unknown otherwise.
Price: the usual spend per head, as a level. Restaurants (food and a drink): 1 under £30, 2 £30 to £60, 3 £60 to £100, 4 £100 or more. Bars and clubs (a few drinks or entry): 1 under £25, 2 £25 to £50, 3 £50 to £90, 4 £90 or more. If the price level is given, repeat it. If not, estimate from your knowledge of the venue or what kind of place it is (a five-star hotel rooftop bar is 3 or 4, a neighbourhood pub 1 or 2). Use 0 if you can't tell.
Summary: one sentence of at most 20 words a guest would find useful, using only the facts given. British English. No hype words like "stunning" or "vibrant".`;

const schema = {
  type: "object",
  properties: {
    tags: { type: "array", items: { type: "string", enum: [...vibeTags] } },
    music: { type: "array", items: { type: "string", enum: [...musicTags] } },
    setting: { type: "string", enum: [...settings] },
    price: { type: "integer", enum: [0, 1, 2, 3, 4] },
    cuisine: { type: "string", enum: cuisines },
    chain: { type: "boolean" },
    solo: { type: "boolean" },
    celebration: { type: "boolean" },
    energy: { type: "string", enum: [...energies] },
    largest_group: { type: "integer", enum: [...groupSizes] },
    bookings: { type: "string", enum: [...bookings] },
    summary: { type: "string" },
  },
  required: ["tags", "music", "setting", "price", "cuisine", "chain", "solo", "celebration", "energy", "largest_group", "bookings", "summary"],
  additionalProperties: false,
};

type Answer = {
  tags: string[];
  music: string[];
  setting: string;
  price: number;
  cuisine: string;
  chain: boolean;
  solo: boolean;
  celebration: boolean;
  energy: string;
  largest_group: number;
  bookings: string;
  summary: string;
};

type VenueRow = {
  id: string;
  slug: string;
  name: string;
  type: string;
  area_slug: string;
  address: string | null;
  accepts_reservations: boolean | null;
  booking_platform: string | null;
  price_band: number | null;
  rating: number | null;
  fsq_categories: string[];
  fsq_tastes: string[];
  website_url: string | null;
  venue_hours: { weekday: number; opens: string; closes: string }[];
};

const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function prompt(v: VenueRow): string {
  const hours = v.venue_hours
    .sort((a, b) => a.weekday - b.weekday)
    .map((h) => `${days[h.weekday]} ${h.opens.slice(0, 5)}-${h.closes.slice(0, 5)}`)
    .join(", ");
  return [
    `Name: ${v.name}`,
    `Type: ${v.type}`,
    `Area: ${v.area_slug}`,
    `Address: ${v.address ?? "unknown"}`,
    `Categories: ${v.fsq_categories.join(", ") || "none"}`,
    `Tastes (from Foursquare reviews): ${v.fsq_tastes.join(", ") || "none"}`,
    `Price level: ${v.price_band ?? "unknown"} of 4`,
    `Rating: ${v.rating ?? "unrated"} of 10`,
    `Hours: ${hours || "unknown"}`,
    `Takes reservations: ${v.accepts_reservations == null ? "unknown" : v.accepts_reservations ? "yes" : "no"}${v.booking_platform ? ` (${v.booking_platform})` : ""}`,
    v.website_url ? `Website: ${v.website_url}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function loadVenues(): Promise<VenueRow[]> {
  // Supabase returns at most 1,000 rows a request, so read in pages.
  const limit = Number(args.limit);
  const page = 1000;
  const out: VenueRow[] = [];
  while (out.length < limit) {
    let q = db
      .from("venues")
      .select("id, slug, name, type, area_slug, address, accepts_reservations, booking_platform, price_band, rating, fsq_categories, fsq_tastes, website_url, venue_hours (weekday, opens, closes)")
      .eq("published", true)
      .order("rating", { ascending: false, nullsFirst: false })
      .order("id")
      .range(out.length, Math.min(out.length + page, limit) - 1);
    if (args.slugs) q = q.in("slug", args.slugs.split(","));
    else if (!args.all) q = q.is("ai_tagged_at", null);
    if (args.areas) q = q.in("area_slug", args.areas.split(","));
    const { data, error } = await q;
    if (error) throw new Error(`Couldn't load venues: ${error.message}`);
    out.push(...(data as VenueRow[]));
    if (data.length < page) break;
  }
  return out;
}

const client = new Anthropic();

async function submit(venues: VenueRow[]): Promise<string> {
  const batch = await client.messages.batches.create({
    requests: venues.map((v) => ({
      custom_id: v.id,
      params: {
        model: args.model!,
        max_tokens: 2000,
        output_config: { effort, format: { type: "json_schema", schema } },
        // The instructions are the same for every venue, so they're cached.
        system: [{ type: "text" as const, text: system, cache_control: { type: "ephemeral" as const } }],
        messages: [{ role: "user" as const, content: prompt(v) }],
      },
    })),
  });
  console.log(`Submitted batch ${batch.id} with ${venues.length} venues. If this stops, collect it with --batch ${batch.id}`);
  writeFileSync("scripts/.last-tag-batch", `${batch.id}\n`);
  return batch.id;
}

// Batch prices per million tokens (half the standard rate), for the cost line.
const batchRates: Record<string, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.05, output: 0.25 },
  "claude-sonnet-5-5": { input: 1, output: 5 },
};

async function hasColumn(column: string): Promise<boolean> {
  const { error } = await db.from("venues").select(column).limit(1);
  return !error;
}

async function collect(batchId: string) {
  const writePrice = await hasColumn("ai_price_band");
  if (!writePrice) console.log("ai_price_band isn't there yet (apply 20261205000000_ai_price.sql), so price estimates aren't saved this time.");
  const writeDetails = await hasColumn("ai_cuisine");
  if (!writeDetails) console.log("ai_cuisine and the other spec 7.5 fields aren't there yet (apply 20261215000100_ai_venue_details.sql); they're kept in the review file and saved when you collect this batch again.");
  for (;;) {
    const b = await client.messages.batches.retrieve(batchId);
    if (b.processing_status === "ended") break;
    console.log(`  ${b.request_counts.processing} still processing…`);
    await new Promise((r) => setTimeout(r, 30_000));
  }

  let written = 0;
  let failed = 0;
  const counts: Record<string, number> = {};
  const used = { input: 0, output: 0, model: "" };
  const review: (Answer & { id: string; slug?: string; name?: string })[] = [];
  for await (const r of await client.messages.batches.results(batchId)) {
    if (r.result.type !== "succeeded") {
      failed++;
      continue;
    }
    const m = r.result.message;
    used.input += m.usage.input_tokens + (m.usage.cache_read_input_tokens ?? 0) + (m.usage.cache_creation_input_tokens ?? 0);
    used.output += m.usage.output_tokens;
    used.model = m.model;
    const text = m.content.find((c) => c.type === "text");
    try {
      if (r.result.message.stop_reason !== "end_turn" || !text || text.type !== "text") throw new Error("no answer");
      const out = JSON.parse(text.text) as Answer;
      review.push({ id: r.custom_id, ...out });
      const tags = out.tags.filter((t) => (vibeTags as readonly string[]).includes(t));
      // buzzy and relaxed contradict each other; energy settles which it is.
      const settled = tags.includes("buzzy") && tags.includes("relaxed") ? tags.filter((t) => t !== (out.energy === "chilled" ? "buzzy" : "relaxed")) : tags;
      for (const t of settled) counts[t] = (counts[t] ?? 0) + 1;
      for (const [flag, on] of [["chain", out.chain], ["solo", out.solo], ["celebration", out.celebration]] as const) if (on) counts[flag] = (counts[flag] ?? 0) + 1;
      if (out.setting === "rooftop" || out.setting === "upper-floor") counts[out.setting] = (counts[out.setting] ?? 0) + 1;
      const price = Number.isInteger(out.price) && out.price >= 1 && out.price <= 4 ? out.price : null;
      const pick = <T extends string | number>(value: T, allowed: readonly T[]) => (allowed.includes(value) ? value : null);
      const { error } = await db
        .from("venues")
        .update({
          ai_tags: settled,
          ai_music_tags: out.music.filter((t) => (musicTags as readonly string[]).includes(t)),
          ai_setting: (settings as readonly string[]).includes(out.setting) ? out.setting : "unknown",
          ai_summary: out.summary.replace(/\s+/g, " ").trim().slice(0, 240) || null,
          ai_tagged_at: new Date().toISOString(),
          ...(writePrice ? { ai_price_band: price } : {}),
          ...(writeDetails
            ? {
                ai_cuisine: out.cuisine === "none" ? null : pick(out.cuisine, cuisines),
                ai_chain: out.chain,
                ai_solo_friendly: out.solo,
                ai_celebration: out.celebration,
                ai_energy: pick(out.energy, energies),
                ai_max_group: pick(out.largest_group, groupSizes),
                ai_bookings: pick(out.bookings, bookings),
              }
            : {}),
        })
        .eq("id", r.custom_id);
      if (error) throw new Error(error.message);
      written++;
    } catch (err) {
      failed++;
      console.warn(`  ${r.custom_id}: ${err instanceof Error ? err.message : err}`);
    }
  }
  // Names alongside the answers, so the review file can be read on its own.
  const ids = review.map((x) => x.id);
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await db.from("venues").select("id, slug, name").in("id", ids.slice(i, i + 200));
    for (const v of data ?? []) Object.assign(review.find((x) => x.id === v.id)!, { slug: v.slug, name: v.name });
  }
  mkdirSync("scripts/.tag-results", { recursive: true });
  const reviewFile = `scripts/.tag-results/${batchId}.json`;
  writeFileSync(reviewFile, JSON.stringify(review.sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")), null, 2) + "\n");
  console.log(`Tagged ${written} venues, ${failed} failed (run again to retry those). Answers saved to ${reviewFile}.`);
  console.log("Tags given:", Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([t, n]) => `${t} ${n}`).join(", "));
  const rate = Object.entries(batchRates).find(([k]) => used.model.startsWith(k))?.[1];
  const cost = rate ? (used.input * rate.input + used.output * rate.output) / 1e6 : null;
  const n = written + failed || 1;
  console.log(
    `Tokens: ${used.input} in, ${used.output} out (${used.model}).` +
      (cost !== null ? ` Cost at batch prices: $${cost.toFixed(2)}, about $${((cost / n) * 1000).toFixed(2)} per 1,000 venues.` : ""),
  );
}

if (args.batch) {
  await collect(args.batch);
} else {
  const venues = await loadVenues();
  console.log(`${venues.length} venues to tag with ${args.model}.`);
  if (venues.length === 0) process.exit(0);
  if (args["dry-run"]) {
    console.log("\n--- system ---\n" + system + "\n\n--- first venue ---\n" + prompt(venues[0]));
    process.exit(0);
  }
  await collect(await submit(venues));
}
