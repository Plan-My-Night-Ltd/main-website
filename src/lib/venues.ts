import { cache } from "react";
import { isBookingPlatform } from "@/lib/booking/platforms";
import { areas, labelsIn, shownArea, shownAreaSlugs } from "@/lib/data/areas";
import { closedVenues } from "@/lib/data/closed-venues";
import { deadLinks } from "@/lib/data/dead-links";
import { sampleVenues } from "@/lib/data/sample-venues";
import { londonToday, weekdayOf } from "@/lib/format";
import { instagramHandle } from "@/lib/instagram";
import { asksDj, asksPub, cuisinePattern, impliedTags, isExtra, maxHopKm, nightOrder, wantedMusic, wantedTags, type Answers, type Stop } from "@/lib/plan/answers";
import { distanceKm, hasLiveMusic, isLgbtq, lgbtqWords, liveMusicStop, lookScore, musicStop, roomStop, rooftopStop, stopTypes, stopVenueType, wantsLgbtq, wideAreaKm } from "@/lib/plan/build";
import { fitPoints, judgementFromFit, tagsFromFit, usingFit, type VenueFit } from "@/lib/plan/fit";
import { fitCorrections, notForGuests } from "@/lib/data/fit-corrections";
import { serviceSupabase } from "@/lib/supabase/service";
import { authConfigured } from "@/lib/supabase/env";
import { publicSupabase } from "@/lib/supabase/public";
import type { Area, OpeningPeriod, Venue, VenueJudgement, VenueType } from "@/lib/types";

// Data access for pages. Areas are fixed and live in code; venues come from
// Supabase, or from the local sample data when Supabase isn't configured.

export const usingSampleData = !authConfigured;

/** Every area a venue or an older night can be in. For lists guests see, use shownAreas(). */
export function listAreas(): Area[] {
  return areas;
}

/** The areas on the site, most popular first. */
export function shownAreas(): Area[] {
  return shownAreaSlugs.map((slug) => areas.find((a) => a.slug === slug)!);
}

export function getArea(slug: string): Area | undefined {
  return areas.find((a) => a.slug === slug);
}

const baseColumns =
  "slug, name, type, area_slug, address, lat, lng, nearest_tube, price_band, price_per_head_gbp, vibe_tags, auto_vibe_tags, music_tags, auto_music_tags, cuisine, fsq_categories, fsq_tastes, ai_tags, ai_music_tags, ai_setting, ai_summary, ai_tagged_at, dress_code, door_policy, booking_url, booking_platform, accepts_reservations, popular_times, website_url, instagram_handle, description, rating, verified, source";

let columns: Promise<string> | undefined;

// Columns added by later migrations, used once they're applied.
const optionalColumns = [
  "ai_price_band", // 20261205000000_ai_price.sql
  "ai_cuisine, ai_chain, ai_solo_friendly, ai_celebration, ai_energy, ai_max_group, ai_bookings", // 20261215000100_ai_venue_details.sql
  "menu_url", // 20261216000000_menu_url.sql
  "phone", // 20261229000000_venue_phone.sql
];

/** The list columns, plus each optional group whose migration is applied. */
async function listColumns(): Promise<string> {
  if (usingFit()) await loadFits(); // every read goes through here, so toVenue() has the scores
  return knownColumns();
}

function knownColumns(): Promise<string> {
  columns ??= (async () => {
    const found = await Promise.all(
      optionalColumns.map(async (group) => {
        const { error } = await db().from("venues").select(group).limit(1);
        if (error && error.code !== "42703") columns = undefined; // a blip, not a missing column: ask again next time
        return error ? null : group;
      }),
    );
    return [baseColumns, ...found.filter(Boolean)].join(", ");
  })();
  return columns;
}

// ---------- Claude's 0 to 3 scores (unless VENUE_SCORES=off; LEARNINGS.md, L-015) ----------

type FitRow = {
  slug: string;
  type: VenueType;
  area_slug: string;
  lat: number;
  lng: number;
  price_band: number | null;
  rating: number | null;
  cuisine: string | null;
  fsq_categories: string[];
  fit: VenueFit;
};

const fitsFreshMs = 60 * 60_000;
let fits = new Map<string, FitRow>();
let fitsAt = 0;
let fitsLoading: Promise<void> | undefined;

/** Reads venue_fit into memory, at most once an hour. If that fails, the last copy (or the tags) stands in. */
function loadFits(): Promise<void> {
  if (Date.now() - fitsAt < fitsFreshMs) return Promise.resolve();
  fitsLoading ??= (async () => {
    try {
      const client = serviceSupabase();
      if (!client) throw new Error("no service key");
      const next = new Map<string, FitRow>();
      for (let from = 0; ; from += 1000) {
        const { data, error } = await client
          .from("venue_fit")
          .select("fit, venues!inner (slug, type, area_slug, lat, lng, price_band, rating, cuisine, fsq_categories, published)")
          .eq("venues.published", true)
          .order("venue_id")
          .range(from, from + 999);
        if (error) throw new Error(error.message);
        // Claude's evidence is for us: venues travel to the browser, so it stays behind.
        for (const row of data as unknown as { fit: VenueFit; venues: Omit<FitRow, "fit"> }[])
          next.set(row.venues.slug, { ...row.venues, fit: { ...row.fit, ...fitCorrections[row.venues.slug], evidence: "" } });
        if (data.length < 1000) break;
      }
      fits = next;
      fitsAt = Date.now();
    } catch (err) {
      console.error("[fit] couldn't load the venue scores", err instanceof Error ? err.message : err);
      fitsAt = Date.now() - fitsFreshMs + 60_000; // try again in a minute
    } finally {
      fitsLoading = undefined;
    }
  })();
  return fitsLoading;
}

/**
 * The best-scoring venues of these types for a stop, chosen here rather than by
 * plan_candidates(), which ranks by the old tags. Hours, area and the musts are
 * build.ts's job, so this casts a wide net.
 */
function bestByFit(stop: Stop, type: VenueType, answers: Answers, limit: number): string[] {
  const centre = getArea(answers.area);
  const region = answers.area.startsWith("region:") ? answers.area.slice("region:".length) : null;
  const pattern = stop === "dinner" ? cuisinePattern(answers) : null;
  const cuisine = pattern ? new RegExp(pattern, "i") : null;
  const reach = wideAreaKm + maxHopKm[answers.transport];
  const music = musicStop(answers) === stop ? wantedMusic(answers, stop) : null;
  const room = roomStop(answers) === stop ? answers.vibes.filter((x) => x === "hidden" || x === "aesthetic") : [];
  const hasMust = (f: VenueFit) => {
    const tags = tagsFromFit(f);
    const bar = stop === "drinks" && (asksPub(answers) ? f.pub >= 2 : asksDj(answers) && (f.dancing >= 2 || tags.music.some((m) => m !== "live-jazz")));
    return bar || (music !== null && tags.music.includes(music)) || room.some((x) => tags.vibes.includes(x));
  };
  return [...fits.values()]
    .filter((v) => {
      if (!wantsLgbtq(answers, stop) && lgbtqWords.test(v.fsq_categories.join(" "))) return false;
      const band = v.price_band ?? (v.fit.price || null);
      if (v.type !== type || (band !== null && (band > answers.budget || band < answers.budget - 1))) return false;
      if (centre) return distanceKm(v, centre) <= reach;
      return !region || getArea(v.area_slug)?.region === region;
    })
    .map((v) => {
      const main = v.cuisine ?? (["none", "other"].includes(v.fit.cuisine) ? (v.fsq_categories[0] ?? "") : v.fit.cuisine.replace(/-/g, " "));
      const s =
        fitPoints(v.fit, stop, answers) +
        (cuisine?.test(main) ? 20 : 0) +
        // So "we couldn't find one" is only ever said when it's true (L-020).
        (hasMust(v.fit) ? 20 : 0) +
        ((v.price_band ?? v.fit.price) === answers.budget ? 3 : 0) +
        1.5 * ((v.rating ?? 6) - 7.5) -
        (centre ? 3 * distanceKm(v, centre) : 0);
      return { slug: v.slug, s };
    })
    .sort((a, b) => b.s - a.s || a.slug.localeCompare(b.slug))
    .slice(0, limit)
    .map((v) => v.slug);
}

/** Scored venues of these types that pass a test; none when the scores are off. */
function fitSlugs(types: VenueType[], test: (f: VenueFit) => boolean): string[] {
  return usingFit() ? [...fits.values()].filter((v) => types.includes(v.type) && test(v.fit)).map((v) => v.slug) : [];
}

async function venuesWithHours(slugs: string[]): Promise<Venue[]> {
  const chunks = Array.from({ length: Math.ceil(slugs.length / 100) }, (_, i) => slugs.slice(i * 100, i * 100 + 100));
  const lists = await Promise.all(
    chunks.map(async (chunk) => {
      const { data, error } = await db()
        .from("venues")
        .select(`${await listColumns()}, venue_hours (weekday, opens, closes)`)
        .eq("published", true)
        .in("slug", chunk)
        .overrideTypes<VenueRow[], { merge: false }>();
      if (error) fail("scored venues", error);
      return data.map(toVenue);
    }),
  );
  return lists.flat();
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
  ai_tagged_at: string | null;
  ai_cuisine?: string | null;
  ai_chain?: boolean | null;
  ai_solo_friendly?: boolean | null;
  ai_celebration?: boolean | null;
  ai_energy?: string | null;
  ai_max_group?: number | null;
  ai_bookings?: string | null;
  menu_url?: string | null;
  phone?: string | null;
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
  return data && !closedVenues.has(data.slug) ? toVenue(data) : undefined;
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
        .in("area_slug", labelsIn(areaSlug))
        .eq("type", type)
        .order("verified", { ascending: false })
        .order("rating", { ascending: false, nullsFirst: false })
        .order("name")
        .limit(perType)
        .overrideTypes<VenueRow[], { merge: false }>();
      if (error) fail("venues", error);
      return data.filter((r) => !closedVenues.has(r.slug)).map(toVenue);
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
  for (const row of data) counts.set(shownArea(row.area_slug), (counts.get(shownArea(row.area_slug)) ?? 0) + row.venues);
  return counts;
}

// How many venues per stop come back from the database for build.ts to filter and rank.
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
  return data.filter((r) => !closedVenues.has(r.slug)).map(toVenue);
}

/**
 * Shortlist for buildPlan: the best venues for each stop out of everything in the database.
 * A venue that has closed is never in it, except on a past night, which stays as it was.
 */
export async function planCandidates(answers: Answers, only?: Stop[]): Promise<Venue[]> {
  const found = await everyCandidate(answers, only);
  return answers.date < londonToday() ? found : found.filter((v) => !closedVenues.has(v.slug));
}

async function everyCandidate(answers: Answers, only?: Stop[]): Promise<Venue[]> {
  if (usingSampleData) return sampleVenues;
  const found = await formCandidates(answers, only);
  return only || !answers.extras ? found : uniqueVenues([...found, ...(await extraCandidates(answers, found))]);
}

/** Somewhere to swap to at each stop the guest added in the chat (L-019), close to where it is. */
async function extraCandidates(answers: Answers, have: Venue[]): Promise<Venue[]> {
  const order = nightOrder(answers);
  const at = (slug?: string) => (slug ? have.find((v) => v.slug === slug) : undefined);
  const lists = await Promise.all(
    order.filter(isExtra).map(async (slot) => {
      const extra = answers.extras?.[slot];
      if (!extra || extra.place) return [];
      const before = order.slice(0, order.indexOf(slot)).reverse().map((s) => at(answers.swaps?.[s])).find(Boolean);
      const near = before ?? at(answers.swaps?.[slot]) ?? getArea(answers.area);
      if (!near) return [];
      const types: VenueType[] = extra.stop === "club" ? ["club", "bar"] : [stopVenueType[extra.stop]];
      return nearbyVenues({ lat: near.lat, lng: near.lng, km: 1.2, types, look: extra.look, limit: 60 });
    }),
  );
  return lists.flat();
}

/**
 * Venues around a point, whatever the form asked for: only the sort of place, how far, and
 * (when given) words to look for and a top price. The best matches first, then rating and
 * distance. For stops the guest adds and the chat's open search; hours are the caller's job.
 */
export async function nearbyVenues({
  lat,
  lng,
  km,
  types,
  look,
  maxPrice,
  limit = 100,
}: {
  lat: number;
  lng: number;
  km: number;
  types: VenueType[];
  look?: string;
  maxPrice?: number;
  limit?: number;
}): Promise<Venue[]> {
  const order = <T extends Pick<Venue, "lat" | "lng" | "rating" | "name" | "vibeTags" | "musicTags" | "description">>(list: T[]): T[] => {
    const s = (v: T) => (look ? 6 * lookScore(v, look) : 0) + 1.5 * ((v.rating ?? 6.5) - 7.5) - 3 * distanceKm(v, { lat, lng });
    return list
      .filter((v) => distanceKm(v, { lat, lng }) <= km)
      .map((v) => ({ v, s: s(v) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, limit)
      .map((x) => x.v);
  };
  if (usingSampleData) return order(sampleVenues.filter((v) => types.includes(v.type) && (!maxPrice || (v.priceBand ?? 1) <= maxPrice)));
  const dLat = km / 111;
  const dLng = km / (111 * Math.cos((lat * Math.PI) / 180));
  let query = db()
    .from("venues")
    .select("slug, name, type, lat, lng, rating, cuisine, fsq_categories, fsq_tastes, vibe_tags, ai_summary, description")
    .eq("published", true)
    .in("type", types)
    .gte("lat", lat - dLat)
    .lte("lat", lat + dLat)
    .gte("lng", lng - dLng)
    .lte("lng", lng + dLng);
  if (maxPrice) query = query.or(`price_band.is.null,price_band.lte.${maxPrice}`);
  const { data, error } = await query.order("rating", { ascending: false, nullsFirst: false }).limit(1000);
  if (error) fail("nearby venues", error);
  const rows = data
    .filter((v) => !closedVenues.has(v.slug) && !notForGuests.has(v.slug))
    .map((v) => ({
      slug: v.slug as string,
      name: v.name as string,
      lat: v.lat as number,
      lng: v.lng as number,
      rating: (v.rating as number | null) ?? undefined,
      cuisine: (v.cuisine as string | null) ?? undefined,
      categories: (v.fsq_categories as string[] | null) ?? [],
      tastes: (v.fsq_tastes as string[] | null) ?? [],
      vibeTags: (v.vibe_tags as string[] | null) ?? [],
      musicTags: [] as string[],
      aiSummary: (v.ai_summary as string | null) ?? undefined,
      description: (v.description as string | null) ?? "",
    }));
  return venuesWithHours(order(rows).map((v) => v.slug));
}

async function formCandidates(answers: Answers, only?: Stop[]): Promise<Venue[]> {
  const weekday = weekdayOf(answers.date);
  const centre = getArea(answers.area);
  const region = answers.area.startsWith("region:") ? answers.area.slice("region:".length) : null;
  const where = centre
    ? {
        p_lat: centre.lat,
        p_lng: centre.lng,
        // Every stop is in the area; the margin covers the wider look when nothing fits.
        p_radius_km: wideAreaKm + maxHopKm[answers.transport],
      }
    : region
      ? {
          p_area_slugs: areas.filter((a) => a.region === region).map((a) => a.slug),
        }
      : {};

  const extras = () =>
    Promise.all([
      // Rooftops are few, so a "Rooftop" night fetches every one for the stop it applies
      // to, rather than hoping they make the scored top 100; build.ts then offers only rooftops.
      rooftopStop(answers) ? rooftopVenues(answers, [rooftopStop(answers)!].filter((s) => !only || only.includes(s))) : [],
      // The same for live music (L-014).
      liveMusicStop(answers) ? liveMusicVenues(answers, [liveMusicStop(answers)!].filter((s) => !only || only.includes(s))) : [],
      // And for LGBTQ+ venues (D-58).
      lgbtqVenues(answers.stops.filter((s) => (!only || only.includes(s)) && wantsLgbtq(answers, s))),
    ]);
  const wantedStops = answers.stops.filter((s) => !only || only.includes(s));

  if (usingFit()) {
    await loadFits();
    if (fits.size > 0) {
      const slugs = wantedStops.flatMap((stop) =>
        stopTypes(stop, answers).flatMap((type) => bestByFit(stop, type, answers, stop === "dinner" ? 200 : 150)),
      );
      const [scored, extra] = await Promise.all([venuesWithHours([...new Set(slugs)]), extras()]);
      const found = [...scored, ...extra.flat()];
      const open = found.filter((v) => !notForGuests.has(v.slug));
      return uniqueVenues([...open, ...(await swapVenues(answers, open))]);
    }
  }

  const tags = [...new Set([...wantedTags(answers), ...impliedTags(answers)])];
  // One list per stop and venue type: a late stop may be a DJ bar or a club (spec 7.2).
  const lists = await Promise.all(
    wantedStops
      .flatMap((stop) => stopTypes(stop, answers).map((type) => [stop, type] as const))
      .map(async ([stop, type]) => {
        const { data, error } = await db()
          .rpc("plan_candidates", {
            p_type: type,
            p_weekday: weekday,
            p_budget: answers.budget,
            p_vibes: tags,
            p_music: wantedMusic(answers, stop),
            p_cuisine: stop === "dinner" ? cuisinePattern(answers) : null,
            // A cuisine only adds points in SQL, so a wider pool makes sure every
            // matching restaurant nearby gets through to the engine's cuisine filter (L-001).
            p_limit: stop === "dinner" && cuisinePattern(answers) ? candidatesPerStop * 3 : candidatesPerStop,
            ...where,
          })
          .select(`${await listColumns()}, venue_hours (weekday, opens, closes)`);
        if (error) fail("plan candidates", error);
        // Untyped client: the function's rows come back as unknown, so cast here.
        return (data as unknown as VenueRow[]).map(toVenue);
      }),
  );
  const extra = await Promise.all([
    extras(),
    // The guest's swaps (from the page or the chat) may be outside the scored list.
    swapVenues(answers, lists.flat()),
  ]);
  return uniqueVenues([...lists.flat(), ...extra.flat(2)]);
}

function uniqueVenues(venues: Venue[]): Venue[] {
  return [...new Map(venues.map((v) => [v.slug, v])).values()];
}

/** Every published venue for these stops with real evidence of a rooftop or high floor. */
async function rooftopVenues(answers: Answers, stops: Stop[]): Promise<Venue[]> {
  const types = [...new Set(stops.flatMap((s) => stopTypes(s, answers)))];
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
        'fsq_categories.ov.{"Rooftop Bar","Roof Deck"}',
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
  const scored = await venuesWithHours(fitSlugs(types, (f) => f.setting === "rooftop" || f.setting === "upper-floor"));
  return uniqueVenues([...data.map(toVenue), ...scored]).filter((v) => v.rooftop);
}

/** Every published venue for these stops that's known for live music. */
async function liveMusicVenues(answers: Answers, stops: Stop[]): Promise<Venue[]> {
  const types = [...new Set(stops.flatMap((s) => stopTypes(s, answers)))];
  if (types.length === 0) return [];
  const { data, error } = await db()
    .from("venues")
    .select(`${await listColumns()}, venue_hours (weekday, opens, closes)`)
    .eq("published", true)
    .in("type", types)
    .or(
      [
        ...["vibe_tags", "auto_vibe_tags", "ai_tags"].map((c) => `${c}.cs.{live-music}`),
        ...["music_tags", "auto_music_tags", "ai_music_tags"].map((c) => `${c}.cs.{live-jazz}`),
      ].join(","),
    )
    .limit(500)
    .overrideTypes<VenueRow[], { merge: false }>();
  if (error) fail("live music venues", error);
  const scored = await venuesWithHours(fitSlugs(types, (f) => f.live_music >= 2));
  return uniqueVenues([...data.map(toVenue), ...scored]).filter(hasLiveMusic); // a tag Claude replaced or a hand blocked no longer counts
}

/** Every published LGBTQ+ venue, for the stops that asked for one. */
async function lgbtqVenues(stops: Stop[]): Promise<Venue[]> {
  if (stops.length === 0) return [];
  const { data, error } = await db()
    .from("venues")
    .select(`${await listColumns()}, venue_hours (weekday, opens, closes)`)
    .eq("published", true)
    .or('vibe_tags.cs.{lgbtq},fsq_categories.ov.{"Gay Bar"},fsq_tastes.ov.{"gay bars","gay club","queer pub"}')
    .limit(500)
    .overrideTypes<VenueRow[], { merge: false }>();
  if (error) fail("LGBTQ+ venues", error);
  return data.map(toVenue).filter(isLgbtq);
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

/**
 * A venue's tags: hand tags, plus Claude's tags once Claude has tagged it, or else the
 * keyword tags from the import. Claude's replace the keyword ones, which are crude
 * ("lounge" made 97 pubs glamorous). A hand tag written "-glamorous" blocks that tag.
 * (LEARNINGS.md, L-004.)
 */
function tagsOf(hand: string[], keyword: string[], ai: string[] | null, aiTagged: boolean): string[] {
  const blocked = new Set(hand.filter((t) => t.startsWith("-")).map((t) => t.slice(1)));
  const all = [...hand.filter((t) => !t.startsWith("-")), ...(aiTagged ? (ai ?? []) : keyword)];
  return [...new Set(all.filter((t) => !blocked.has(t)))];
}

/** Claude's spec 7.5 judgements, once 20261215000100_ai_venue_details.sql is applied and the venue is tagged. */
function judgement(r: VenueRow): VenueJudgement | undefined {
  if (r.ai_cuisine === undefined) return undefined; // the migration isn't applied yet
  const energies = ["chilled", "buzzy", "dancing"] as const;
  const bookings = ["bookable", "walk-in", "unknown"] as const;
  return {
    cuisine: r.cuisine ? undefined : (r.ai_cuisine ?? undefined), // a hand-set cuisine wins
    chain: r.ai_chain ?? undefined,
    solo: r.ai_solo_friendly ?? undefined,
    celebration: r.ai_celebration ?? undefined,
    energy: energies.find((e) => e === r.ai_energy),
    maxGroup: r.ai_max_group ?? undefined,
    bookings: bookings.find((b) => b === r.ai_bookings),
  };
}


/** Foursquare's category or taste says so, or someone tagged it by hand ("lgbtq" in vibe_tags; "-lgbtq" blocks it). */
function lgbtqEvidence(r: VenueRow): boolean {
  if (r.vibe_tags.includes("-lgbtq")) return false;
  return r.vibe_tags.includes("lgbtq") || [...r.fsq_categories, ...(r.fsq_tastes ?? [])].some((c) => lgbtqWords.test(c));
}

const dead = new Set(deadLinks);
/** The link, unless it's missing or known to lead nowhere (npm run check:links). */
const working = (link: string | null | undefined) => (link && !dead.has(link) ? link : undefined);

function toVenue(r: VenueRow): Venue {
  const aiTagged = r.ai_tagged_at != null;
  const fit = usingFit() ? fits.get(r.slug)?.fit : undefined;
  const fromFit = fit && tagsFromFit(fit);
  const ai = fit ? { ...judgementFromFit(fit), ...(r.cuisine ? { cuisine: undefined } : {}) } : aiTagged ? judgement(r) : undefined;
  // A chain is never a hidden gem (L-004), whatever a keyword rule said.
  const vibes = tagsOf(r.vibe_tags, r.auto_vibe_tags, fromFit?.vibes ?? r.ai_tags, Boolean(fit) || aiTagged).filter((t) => !(t === "hidden" && ai?.chain));
  return {
    slug: r.slug,
    name: r.name,
    type: r.type,
    areaSlug: shownArea(r.area_slug),
    address: r.address ?? "",
    lat: r.lat,
    lng: r.lng,
    nearestTube: r.nearest_tube ?? undefined,
    priceBand: r.price_band ?? ((fit?.price || undefined) as Venue["priceBand"]) ?? r.ai_price_band ?? undefined,
    priceEstimated: r.price_band == null && Boolean(fit?.price || r.ai_price_band),
    pricePerHeadGbp: r.price_per_head_gbp ?? undefined,
    // "views" only counts with real evidence of a rooftop or high floor; Foursquare's
    // "scenic views" taste alone tagged pubs and cafés with no view at all.
    vibeTags: [
      ...vibes.filter((t) => t !== "views" && t !== "lgbtq"),
      ...(rooftopEvidence(r) ? ["views"] : []),
      ...(lgbtqEvidence(r) ? ["lgbtq"] : []),
    ],
    rooftop: rooftopEvidence(r),
    musicTags: tagsOf(r.music_tags, r.auto_music_tags, fromFit?.music ?? r.ai_music_tags, Boolean(fit) || aiTagged),
    categories: r.fsq_categories,
    tastes: r.fsq_tastes ?? [],
    aiSetting: r.ai_setting && r.ai_setting !== "unknown" ? (r.ai_setting as Venue["aiSetting"]) : undefined,
    aiSummary: fit?.summary || r.ai_summary || undefined,
    cuisine: r.cuisine ?? (r.type === "restaurant" ? cuisineFrom(r.fsq_categories) : undefined),
    dressCode: r.dress_code ?? undefined,
    doorPolicy: r.door_policy ?? undefined,
    bookingUrl: working(r.booking_url),
    bookingPlatform: isBookingPlatform(r.booking_platform) ? r.booking_platform : undefined,
    // A walk-in someone has checked beats what Google says (L-008).
    acceptsReservations: fitCorrections[r.slug]?.bookings === "walk-in" ? false : (r.accepts_reservations ?? undefined),
    popularTimes: r.popular_times ?? undefined,
    websiteUrl: working(r.website_url),
    phone: r.phone ?? undefined,
    websiteGone: r.website_url ? dead.has(r.website_url) : undefined,
    instagramHandle: instagramHandle(r.instagram_handle),
    menuUrl: r.menu_url?.startsWith("http") ? working(r.menu_url) : undefined,
    fit,
    ai,
    description: r.description ?? (fit?.summary || r.ai_summary) ?? describeFromCategories(r),
    rating: r.rating ?? undefined,
    verified: r.verified,
    source: r.source,
    hours: wholeNights((r.venue_hours ?? []).map((h) => ({ weekday: h.weekday, opens: h.opens.slice(0, 5), closes: h.closes.slice(0, 5) }))),
  };
}

/**
 * Foursquare stores some late nights in two halves: Friday 22:00 to 00:00, then Saturday
 * 00:00 to 03:00. Joined into one Friday night, or a club looks shut at midnight (L-021).
 */
function wholeNights(hours: OpeningPeriod[]): OpeningPeriod[] {
  const earlyHalf = (h: OpeningPeriod) => h.opens === "00:00" && h.closes > "00:00" && h.closes <= "12:00";
  const startOf = (h: OpeningPeriod) => hours.find((x) => x.closes === "00:00" && x.opens !== "00:00" && x.weekday === (h.weekday + 6) % 7);
  const joined = new Map(hours.filter(earlyHalf).flatMap((h) => {
    const start = startOf(h);
    return start ? [[start, h] as const] : [];
  }));
  const used = new Set(joined.values());
  return hours.filter((h) => !used.has(h)).map((h) => ({ ...h, closes: joined.get(h)?.closes ?? h.closes }));
}

// Rooftop or a high floor in a name or address, or a building that's all high floors.
const highUp =
  /\bthe shard\b|\bsky garden\b|\b20 fenchurch\b|\bcentre point\b|\btower 42\b|\b(roof|rooftop)\b|\bsky ?(garden|bar|pod|lounge|terrace|light)\b|\b(level|floor)\s*([5-9]|\d{2,})\b|\b([5-9]|\d{2,})(st|nd|rd|th)\s+floor\b/i;

/**
 * A rooftop or a high floor: set by hand, judged by Claude's tagging, a Foursquare
 * rooftop category or taste, or "rooftop" / a high floor in the name or address.
 */
function rooftopEvidence(r: VenueRow): boolean {
  if (r.vibe_tags.includes("-views")) return false; // blocked by hand
  return (
    r.vibe_tags.includes("views") ||
    (usingFit() && ["rooftop", "upper-floor"].includes(fits.get(r.slug)?.fit.setting ?? "")) ||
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
  const area = getArea(shownArea(r.area_slug))?.name ?? "London";
  if (kinds.length === 0) return `In ${area}.`;
  const text = `${kinds.join(" and ")} in ${area}.`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
