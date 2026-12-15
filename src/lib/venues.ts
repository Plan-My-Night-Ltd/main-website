import { cache } from "react";
import { isBookingPlatform } from "@/lib/booking/platforms";
import { areas } from "@/lib/data/areas";
import { sampleVenues } from "@/lib/data/sample-venues";
import { weekdayOf } from "@/lib/format";
import { instagramHandle } from "@/lib/instagram";
import { cuisinePattern, impliedTags, maxHopKm, wantedMusic, wantedTags, type Answers, type Stop } from "@/lib/plan/answers";
import { areaRadiusKm, stopVenueType } from "@/lib/plan/build";
import { authConfigured } from "@/lib/supabase/env";
import { publicSupabase } from "@/lib/supabase/public";
import type { Area, Venue, VenueType } from "@/lib/types";

// Data access for pages. Areas are fixed and live in code; venues come from
// Supabase, or from the local sample data when Supabase isn't configured.

export const usingSampleData = !authConfigured;

export function listAreas(): Area[] {
  return areas;
}

export function getArea(slug: string): Area | undefined {
  return areas.find((a) => a.slug === slug);
}

const baseColumns =
  "slug, name, type, area_slug, address, lat, lng, nearest_tube, price_band, price_per_head_gbp, vibe_tags, auto_vibe_tags, music_tags, auto_music_tags, cuisine, fsq_categories, fsq_tastes, ai_tags, ai_music_tags, ai_setting, ai_summary, dress_code, door_policy, booking_url, booking_platform, accepts_reservations, popular_times, website_url, instagram_handle, description, rating, verified, source";

let columns: Promise<string> | undefined;

/** The list columns, plus ai_price_band once 20261205000000_ai_price.sql is applied. */
function listColumns(): Promise<string> {
  columns ??= (async () => {
    const { error } = await db().from("venues").select("ai_price_band").limit(1);
    if (error && error.code !== "42703") columns = undefined; // a blip, not a missing column: ask again next time
    return error ? baseColumns : `${baseColumns}, ai_price_band`;
  })();
  return columns;
}

type VenueRow = {
  slug: string;
  name: string;
  type: VenueType;
  area_slug: string;
  address: string | null;
  lat: number;
  lng: number;
  nearest_tube: string | null;
  price_band: 1 | 2 | 3 | 4 | null;
  ai_price_band?: 1 | 2 | 3 | 4 | null;
  price_per_head_gbp: number | null;
  vibe_tags: string[];
  auto_vibe_tags: string[];
  music_tags: string[];
  auto_music_tags: string[];
  cuisine: string | null;
  fsq_categories: string[];
  fsq_tastes: string[];
  ai_tags: string[];
  ai_music_tags: string[];
  ai_setting: string | null;
  ai_summary: string | null;
  dress_code: string | null;
  door_policy: string | null;
  booking_url: string | null;
  booking_platform: string | null;
  accepts_reservations: boolean | null;
  popular_times: (number | null)[][] | null;
  website_url: string | null;
  instagram_handle: string | null;
  description: string | null;
  rating: number | null;
  verified: boolean;
  source: "curated" | "foursquare";
  venue_hours?: { weekday: number; opens: string; closes: string }[];
};

function db() {
  const client = publicSupabase();
  if (!client) throw new Error("Supabase isn't configured.");
  return client;
}

function fail(what: string, error: { message: string }): never {
  throw new Error(`Couldn't load ${what} from Supabase: ${error.message}`);
}

export const getVenue = cache(async (slug: string): Promise<Venue | undefined> => {
  if (usingSampleData) return sampleVenues.find((v) => v.slug === slug);
  const { data, error } = await db()
    .from("venues")
    .select(`${await listColumns()}, venue_hours (weekday, opens, closes)`)
    .eq("slug", slug)
    .maybeSingle<VenueRow>();
  if (error) fail("venue", error);
  return data ? toVenue(data) : undefined;
});

export async function getVenuesBySlugs(slugs: string[]): Promise<Venue[]> {
  if (usingSampleData) return sampleVenues.filter((v) => slugs.includes(v.slug));
  if (slugs.length === 0) return [];
  const { data, error } = await db().from("venues").select(await listColumns()).in("slug", slugs).overrideTypes<VenueRow[], { merge: false }>();
  if (error) fail("venues", error);
  return data.map(toVenue);
}

/** Best-first: checked venues, then by Foursquare rating. Hours aren't included. */
export async function venuesInArea(areaSlug: string, perType = 12): Promise<Venue[]> {
  if (usingSampleData) return sampleVenues.filter((v) => v.areaSlug === areaSlug);
  const types: VenueType[] = ["restaurant", "bar", "club"];
  const lists = await Promise.all(
    types.map(async (type) => {
      const { data, error } = await db()
        .from("venues")
        .select(await listColumns())
        .eq("area_slug", areaSlug)
        .eq("type", type)
        .order("verified", { ascending: false })
        .order("rating", { ascending: false, nullsFirst: false })
        .order("name")
        .limit(perType)
        .overrideTypes<VenueRow[], { merge: false }>();
      if (error) fail("venues", error);
      return data.map(toVenue);
    }),
  );
  return lists.flat();
}

export async function venueCountsByArea(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (usingSampleData) {
    for (const v of sampleVenues) counts.set(v.areaSlug, (counts.get(v.areaSlug) ?? 0) + 1);
    return counts;
  }
  const { data, error } = await db().from("area_venue_counts").select("area_slug, venues");
  if (error) fail("venue counts", error);
  for (const row of data) counts.set(row.area_slug, row.venues);
  return counts;
}

// Each later stop can be up to maxHopKm from the one before, so a three-stop
// night can end this far from the chosen area's centre.
const candidatesPerStop = 100;

/** Venues whose name contains `query`, best-rated first. Hours included. For the plan chat. */
export async function findVenuesByName(query: string, limit = 5): Promise<Venue[]> {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  if (usingSampleData) return sampleVenues.filter((v) => v.name.toLowerCase().includes(q)).slice(0, limit);
  const { data, error } = await db()
    .from("venues")
    .select(`${await listColumns()}, venue_hours (weekday, opens, closes)`)
    .eq("published", true)
    .ilike("name", `%${q.replace(/[%_\\]/g, "")}%`)
    .order("rating", { ascending: false, nullsFirst: false })
    .limit(limit)
    .overrideTypes<VenueRow[], { merge: false }>();
  if (error) fail("venues", error);
  return data.map(toVenue);
}

/** Shortlist for buildPlan: the best venues for each stop out of everything in the database. */
export async function planCandidates(answers: Answers, only?: Stop[]): Promise<Venue[]> {
  if (usingSampleData) return sampleVenues;
  const weekday = weekdayOf(answers.date);
  const centre = getArea(answers.area);
  const region = answers.area.startsWith("region:") ? answers.area.slice("region:".length) : null;
  const where = centre
    ? {
        p_lat: centre.lat,
        p_lng: centre.lng,
        p_radius_km: areaRadiusKm + maxHopKm[answers.transport] * (answers.stops.length - 1),
      }
    : region
      ? {
          p_area_slugs: areas.filter((a) => a.region === region).map((a) => a.slug),
        }
      : {};

  const tags = [...new Set([...wantedTags(answers), ...impliedTags(answers)])];
  const lists = await Promise.all(
    answers.stops
      .filter((s) => !only || only.includes(s))
      .map(async (stop) => {
        const { data, error } = await db()
          .rpc("plan_candidates", {
            p_type: stopVenueType[stop],
            p_weekday: weekday,
            p_budget: answers.budget,
            p_vibes: tags,
            p_music: wantedMusic(answers, stop),
            p_cuisine: stop === "dinner" ? cuisinePattern(answers) : null,
            p_limit: candidatesPerStop,
            ...where,
          })
          .select(`${await listColumns()}, venue_hours (weekday, opens, closes)`);
        if (error) fail("plan candidates", error);
        // Untyped client: the function's rows come back as unknown, so cast here.
        return (data as unknown as VenueRow[]).map(toVenue);
      }),
  );
  const extra = await Promise.all([
    // Rooftops are few, so a "Rooftop" night fetches every one rather than hoping
    // they make the scored top 100; build.ts then offers only rooftops.
    answers.vibes.includes("rooftop") ? rooftopVenues(answers.stops.filter((s) => s !== "club" && (!only || only.includes(s)))) : [],
    // The guest's swaps (from the page or the chat) may be outside the scored list.
    swapVenues(answers, lists.flat()),
  ]);
  const seen = new Set<string>();
  return [...lists.flat(), ...extra.flat()].filter((v) => !seen.has(v.slug) && seen.add(v.slug));
}

/** Every published venue for these stops with real evidence of a rooftop or high floor. */
async function rooftopVenues(stops: Stop[]): Promise<Venue[]> {
  const types = [...new Set(stops.map((s) => stopVenueType[s]))];
  if (types.length === 0) return [];
  const { data, error } = await db()
    .from("venues")
    .select(`${await listColumns()}, venue_hours (weekday, opens, closes)`)
    .eq("published", true)
    .in("type", types)
    .or(
      [
        "vibe_tags.cs.{views}",
        "ai_setting.in.(rooftop,upper-floor)",
        'fsq_tastes.ov.{rooftop,"roof garden","roof terrace","rooftop bar","great rooftop"}',
        "name.ilike.*roof*",
        "name.ilike.*sky*",
        'fsq_categories.ov.{"Rooftop Bar"}',
        "address.ilike.*floor*",
        "address.ilike.*shard*",
        "address.ilike.*fenchurch*",
        "address.ilike.*centre point*",
        "address.ilike.*tower 42*",
        "address.ilike.*level*",
      ].join(","),
    )
    .limit(500)
    .overrideTypes<VenueRow[], { merge: false }>();
  if (error) fail("rooftop venues", error);
  return data.map(toVenue).filter((v) => v.rooftop);
}

async function swapVenues(answers: Answers, have: Venue[]): Promise<Venue[]> {
  const missing = Object.values(answers.swaps ?? {}).filter((slug): slug is string => Boolean(slug) && !have.some((v) => v.slug === slug));
  if (missing.length === 0) return [];
  const { data, error } = await db()
    .from("venues")
    .select(`${await listColumns()}, venue_hours (weekday, opens, closes)`)
    .in("slug", missing)
    .overrideTypes<VenueRow[], { merge: false }>();
  if (error) fail("swapped venues", error);
  return data.map(toVenue);
}

function toVenue(r: VenueRow): Venue {
  return {
    slug: r.slug,
    name: r.name,
    type: r.type,
    areaSlug: r.area_slug,
    address: r.address ?? "",
    lat: r.lat,
    lng: r.lng,
    nearestTube: r.nearest_tube ?? undefined,
    priceBand: r.price_band ?? r.ai_price_band ?? undefined,
    priceEstimated: r.price_band == null && r.ai_price_band != null,
    pricePerHeadGbp: r.price_per_head_gbp ?? undefined,
    // "views" only counts with real evidence of a rooftop or high floor; Foursquare's
    // "scenic views" taste alone tagged pubs and cafés with no view at all.
    vibeTags: [
      ...new Set([
        ...r.vibe_tags.filter((t) => t !== "views"),
        ...r.auto_vibe_tags.filter((t) => t !== "views"),
        ...(r.ai_tags ?? []).filter((t) => t !== "views"),
        ...(rooftopEvidence(r) ? ["views"] : []),
      ]),
    ],
    rooftop: rooftopEvidence(r),
    musicTags: [...new Set([...r.music_tags, ...r.auto_music_tags, ...(r.ai_music_tags ?? [])])],
    categories: r.fsq_categories,
    tastes: r.fsq_tastes ?? [],
    aiSetting: r.ai_setting && r.ai_setting !== "unknown" ? (r.ai_setting as Venue["aiSetting"]) : undefined,
    aiSummary: r.ai_summary ?? undefined,
    cuisine: r.cuisine ?? (r.type === "restaurant" ? cuisineFrom(r.fsq_categories) : undefined),
    dressCode: r.dress_code ?? undefined,
    doorPolicy: r.door_policy ?? undefined,
    bookingUrl: r.booking_url ?? undefined,
    bookingPlatform: isBookingPlatform(r.booking_platform) ? r.booking_platform : undefined,
    acceptsReservations: r.accepts_reservations ?? undefined,
    popularTimes: r.popular_times ?? undefined,
    websiteUrl: r.website_url ?? undefined,
    instagramHandle: instagramHandle(r.instagram_handle),
    description: r.description ?? r.ai_summary ?? describeFromCategories(r),
    rating: r.rating ?? undefined,
    verified: r.verified,
    source: r.source,
    hours: (r.venue_hours ?? []).map((h) => ({
      weekday: h.weekday,
      opens: h.opens.slice(0, 5),
      closes: h.closes.slice(0, 5),
    })),
  };
}

// Rooftop or a high floor in a name or address, or a building that's all high floors.
const highUp =
  /\bthe shard\b|\bsky garden\b|\b20 fenchurch\b|\bcentre point\b|\btower 42\b|\b(roof|rooftop)\b|\bsky ?(garden|bar|pod|lounge|terrace|light)\b|\b(level|floor)\s*([5-9]|\d{2,})\b|\b([5-9]|\d{2,})(st|nd|rd|th)\s+floor\b/i;

/**
 * A rooftop or a high floor: set by hand, judged by Claude's tagging, a Foursquare
 * rooftop category or taste, or "rooftop" / a high floor in the name or address.
 */
function rooftopEvidence(r: VenueRow): boolean {
  return (
    r.vibe_tags.includes("views") ||
    r.ai_setting === "rooftop" ||
    (r.ai_setting === "upper-floor" && (r.ai_tags ?? []).includes("views")) ||
    r.fsq_categories.some((c) => /roof/i.test(c)) ||
    (r.fsq_tastes ?? []).some((t) => /rooftop|roof ?(garden|terrace|top)|great roof/i.test(t)) ||
    highUp.test(`${r.name} ${r.address ?? ""}`)
  );
}

// "Italian Restaurant" -> "Italian". Plain "Restaurant" says nothing, so it's dropped.
function cuisineFrom(categories: string[]): string | undefined {
  const c = categories[0]?.replace(/ Restaurant$/, "");
  return c && c !== "Restaurant" ? c : undefined;
}

const genericWords =
  /\b(Bar|Restaurant|Pub|Club|Night|Lounge|Speakeasy|Joint|Spot|Place|Steakhouse|Pizzeria|Brasserie|Bistro|Gastropub|Diner|Grill|Cocktail|Wine|Beer|Hotel|Gay|Sports|Dive|Karaoke|Piano|Rooftop|Music|Venue|Jazz|Blues|Live)\b/g;

// Until someone writes a description: "Cocktail bar and speakeasy in Soho."
function describeFromCategories(r: VenueRow): string {
  const kinds = r.fsq_categories.slice(0, 2).map((c) => c.replace(genericWords, (w) => w.toLowerCase()));
  const area = getArea(r.area_slug)?.name ?? "London";
  if (kinds.length === 0) return `In ${area}.`;
  const text = `${kinds.join(" and ")} in ${area}.`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
