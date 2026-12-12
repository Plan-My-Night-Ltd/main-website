import { pickPhoto, type PlacePhoto, type VenuePhotoResult } from "@/lib/google/photo-match";

// Google Places API (New), server only: the key must never reach the browser.
//
// Cost per venue photo: finding the place (Text Search, IDs only) and listing its photos
// (Place Details, photos only) are both on Google's free "IDs Only" SKUs. Only fetching
// the photo itself is billed ("Place Details Photos", about $7 per 1,000 after 1,000
// free a month). Google doesn't allow storing photo names, so every call starts fresh.

const apiKey = process.env.GOOGLE_MAPS_API_KEY;
const base = "https://places.googleapis.com/v1";

export const placesConfigured = Boolean(apiKey);

type VenueForPhoto = { name: string; address?: string; lat: number; lng: number; placeId?: string | null };

/** The photo to show for a venue (see photo-match.ts for which), or null when there's none. */
export async function venuePhoto(venue: VenueForPhoto, maxWidthPx = 1200): Promise<VenuePhotoResult | null> {
  if (!apiKey) return null;
  const placeId = venue.placeId || (await findPlaceId(venue));
  if (!placeId) return null;

  const details = await google<{ photos?: PlacePhoto[] }>(`${base}/places/${encodeURIComponent(placeId)}`, {
    headers: { "X-Goog-FieldMask": "photos" },
  });
  const pick = pickPhoto(venue.name, details?.photos ?? []);
  if (!pick) return null;

  const media = await google<{ photoUri?: string }>(
    // Google's docs give the key as a parameter here, not the header. Logs drop the query.
    `${base}/${pick.photo.name}/media?maxWidthPx=${maxWidthPx}&skipHttpRedirect=true&key=${apiKey}`,
  );
  if (!media?.photoUri) return null;

  const author = pick.photo.authorAttributions?.find((a) => a.displayName);
  return {
    src: media.photoUri,
    match: pick.match,
    author: author?.displayName ? { name: author.displayName, url: author.uri } : undefined,
    mapsUrl: pick.photo.googleMapsUri,
  };
}

// For venues the Google Maps enrichment hasn't reached: the nearest place by that name.
async function findPlaceId(venue: VenueForPhoto): Promise<string | undefined> {
  const found = await google<{ places?: { id: string }[] }>(`${base}/places:searchText`, {
    method: "POST",
    headers: { "X-Goog-FieldMask": "places.id", "Content-Type": "application/json" },
    body: JSON.stringify({
      textQuery: venue.address ? `${venue.name}, ${venue.address}` : `${venue.name}, London`,
      locationBias: { circle: { center: { latitude: venue.lat, longitude: venue.lng }, radius: 150 } },
    }),
  });
  return found?.places?.[0]?.id;
}

async function google<T>(url: string, init: RequestInit = {}): Promise<T | null> {
  try {
    const res = await fetch(url, {
      ...init,
      headers: { ...init.headers, "X-Goog-Api-Key": apiKey! },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      console.error(`Google Places ${res.status} for ${url.split("?")[0]}: ${(await res.text()).slice(0, 300)}`);
      return null;
    }
    return (await res.json()) as T;
  } catch (e) {
    console.error(`Google Places failed for ${url.split("?")[0]}:`, e);
    return null;
  }
}
