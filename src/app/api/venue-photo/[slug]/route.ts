import { GooglePlacesError, placesConfigured, venuePhoto } from "@/lib/google/places";
import { publicSupabase } from "@/lib/supabase/public";
import { getVenue, usingSampleData } from "@/lib/venues";

// A venue's photo from Google Places, as JSON (VenuePhotoResult in photo-match.ts), or
// 204 when it has none. Pages ask for it from the browser after they've loaded, so
// Google is never in the way of a page showing.
//
// The answer is kept for an hour (browser and CDN), so a busy venue costs one Google
// photo call an hour rather than one per view. Google doesn't allow storing photo
// names, and photo links expire, so don't raise this much. Set it to 0 to never keep it.
const keepSeconds = 3600;

export async function GET(_request: Request, ctx: RouteContext<"/api/venue-photo/[slug]">) {
  const { slug } = await ctx.params;
  if (usingSampleData) {
    // Sample venues aren't on Google: their neighbourhood's photo stands in, so tiles can be judged.
    const area = (await getVenue(slug))?.areaSlug;
    return area ? Response.json({ src: `/images/${area}.jpg`, match: "place", author: { name: "a stand-in" } }) : none(60);
  }
  if (!placesConfigured) return none(60); // short, so photos appear soon after the key is set

  const venue = await venueFor(slug);
  if (!venue) return none(keepSeconds);

  let photo;
  try {
    photo = await venuePhoto(venue);
  } catch (e) {
    if (!(e instanceof GooglePlacesError)) throw e;
    // Google refused or failed: say "no photo" now, but don't keep it, so the photo
    // appears as soon as the key or Google is working again.
    console.error(e.message);
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }
  if (!photo) return none(keepSeconds);
  return Response.json(photo, { headers: { "Cache-Control": `public, max-age=${keepSeconds}, s-maxage=${keepSeconds}` } });
}

function none(seconds: number) {
  return new Response(null, { status: 204, headers: { "Cache-Control": `public, max-age=${seconds}, s-maxage=${seconds}` } });
}

async function venueFor(slug: string) {
  if (usingSampleData) {
    const v = await getVenue(slug);
    return v && { name: v.name, address: v.address, lat: v.lat, lng: v.lng };
  }
  const { data } = await publicSupabase()!
    .from("venues")
    .select("name, address, lat, lng, google_place_id")
    .eq("slug", slug)
    .eq("published", true)
    .maybeSingle<{ name: string; address: string | null; lat: number; lng: number; google_place_id: string | null }>();
  return data && { name: data.name, address: data.address ?? undefined, lat: data.lat, lng: data.lng, placeId: data.google_place_id };
}
