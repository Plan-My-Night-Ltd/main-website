// Claude reads what Foursquare holds on each venue and tags what it doesn't say
// outright: a cocktail bar on "Level 39" has views, a basement bar off an alley is a
// hidden gem, a late-opening bar with "DJ" in its tastes is somewhere to dance. Runs
// through the Message Batches API (half price; usually done in minutes, at most 24
// hours) and writes ai_tags, ai_music_tags, ai_setting, ai_summary, ai_tagged_at and,
// once supabase/migrations/20261205000000_ai_price.sql is applied, ai_price_band (an
// estimate for venues Foursquare has no price for). Hand-set tags, descriptions and
// Foursquare's own prices are never touched. Collecting a batch again with --batch is
// free, so prices from a run made before the migration can be saved afterwards.
//
//   npm run tag:venues                      (untagged published venues, up to 500)
//   options: --limit 2000   --all (re-tag everything)   --areas soho,mayfair
//            --model claude-haiku-5-5        (default claude-opus-5-5)
//            --batch msgbatch_...            (collect a batch submitted earlier)
//            --dry-run                       (print one prompt and the count; no API calls)
//
// Each run prints its actual token use and cost at batch prices.

import Anthropic from "@anthropic-ai/sdk";
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";

const { values: args } = parseArgs({
  options: {
    limit: { type: "string", default: "500" },
    all: { type: "boolean", default: false },
    areas: { type: "string" },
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

const system = `You tag London restaurants, bars and clubs for a night-out planner. From the facts given about one venue, choose the tags that clearly apply, judge where in the building it is, and write one line about it. Use your own knowledge of the venue only if you're confident it's the same place.

Tags (choose any that clearly apply, none if unsure):
- romantic: intimate, good for a date. buzzy: full, lively room. relaxed: calm, conversation-level. rowdy: loud, sports, cheap drinks, karaoke. classic: a traditional pub or old-London institution. glamorous: smart, special-occasion, hotel bar, champagne. hidden: a speakeasy, basement, unmarked door or side-street find. views: only a rooftop, a roof terrace, or a room on a high floor with a view over London; an address on a high floor (e.g. "Level 31", "12th Floor") or "rooftop" in the name counts. "Scenic views" in the tastes alone, a riverside pub or a garden does not. aesthetic: a beautiful, design-led room people photograph. dancing: a DJ or dance floor, or a club. live-music: live bands, jazz, piano or cabaret. groups: big tables, takes group bookings, beer halls.
Music (only for bars and clubs, only if the facts suggest it): house-techno, hiphop-rnb, live-jazz, pop-throwbacks.
Setting: rooftop (it has a roof terrace or rooftop bar guests use), upper-floor, ground, basement, or unknown. Use unknown unless the facts or your confident knowledge of the venue say.
Price: the usual spend per head, as a level. Restaurants (food and a drink): 1 under £30, 2 £30 to £60, 3 £60 to £100, 4 £100 or more. Bars and clubs (a few drinks or entry): 1 under £25, 2 £25 to £50, 3 £50 to £90, 4 £90 or more. If the price level is given, repeat it. If not, estimate from your knowledge of the venue or what kind of place it is (a five-star hotel rooftop bar is 3 or 4, a neighbourhood pub 1 or 2). Use 0 if you can't tell.
Summary: one sentence of at most 20 words a guest would find useful, using only the facts given. British English. No hype words like "stunning" or "vibrant".`;

const schema = {
  type: "object",
  properties: {
    tags: { type: "array", items: { type: "string", enum: [...vibeTags] } },
    music: { type: "array", items: { type: "string", enum: [...musicTags] } },
    setting: { type: "string", enum: [...settings] },
    price: { type: "integer", enum: [0, 1, 2, 3, 4] },
    summary: { type: "string" },
  },
  required: ["tags", "music", "setting", "price", "summary"],
  additionalProperties: false,
};

type VenueRow = {
  id: string;
  slug: string;
  name: string;
  type: string;
  area_slug: string;
  address: string | null;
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
      .select("id, slug, name, type, area_slug, address, price_band, rating, fsq_categories, fsq_tastes, website_url, venue_hours (weekday, opens, closes)")
      .eq("published", true)
      .order("rating", { ascending: false, nullsFirst: false })
      .order("id")
      .range(out.length, Math.min(out.length + page, limit) - 1);
    if (!args.all) q = q.is("ai_tagged_at", null);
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
        output_config: { effort: "low", format: { type: "json_schema", schema } },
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

async function hasPriceColumn(): Promise<boolean> {
  const { error } = await db.from("venues").select("ai_price_band").limit(1);
  return !error;
}

async function collect(batchId: string) {
  const writePrice = await hasPriceColumn();
  if (!writePrice) console.log("ai_price_band isn't there yet (apply 20261205000000_ai_price.sql), so price estimates aren't saved this time.");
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
      const out = JSON.parse(text.text) as { tags: string[]; music: string[]; setting: string; price: number; summary: string };
      const tags = out.tags.filter((t) => (vibeTags as readonly string[]).includes(t));
      for (const t of tags) counts[t] = (counts[t] ?? 0) + 1;
      if (out.setting === "rooftop" || out.setting === "upper-floor") counts[out.setting] = (counts[out.setting] ?? 0) + 1;
      const price = Number.isInteger(out.price) && out.price >= 1 && out.price <= 4 ? out.price : null;
      const { error } = await db
        .from("venues")
        .update({
          ai_tags: tags,
          ai_music_tags: out.music.filter((t) => (musicTags as readonly string[]).includes(t)),
          ai_setting: (settings as readonly string[]).includes(out.setting) ? out.setting : "unknown",
          ai_summary: out.summary.replace(/\s+/g, " ").trim().slice(0, 240) || null,
          ai_tagged_at: new Date().toISOString(),
          ...(writePrice ? { ai_price_band: price } : {}),
        })
        .eq("id", r.custom_id);
      if (error) throw new Error(error.message);
      written++;
    } catch (err) {
      failed++;
      console.warn(`  ${r.custom_id}: ${err instanceof Error ? err.message : err}`);
    }
  }
  console.log(`Tagged ${written} venues, ${failed} failed (run again to retry those).`);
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
