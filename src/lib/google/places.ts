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

/**
 * The photo to show for a venue (see photo-match.ts for which), or null when it has none.
 * Throws GooglePlacesError when Google refuses or fails, so that isn't kept as "no photo".
 */
export async function venuePhoto(venue: VenueForPhoto, maxWidthPx = 1200): Promise<VenuePhotoResult | null> {
  if (!apiKey) return null;
  const placeId = venue.placeId || (await findPlaceId(venue));
  if (!placeId) return null;

  const details = await google<{ photos?: PlacePhoto[] }>(`${base}/places/${encodeURIComponent(placeId)}`, {
    headers: { "X-Goog-FieldMask": "photos" },
  });
  const photos = details?.photos ?? [];
  let pick = pickPhoto(venue.name, photos);
  if (pick && pick.match !== "owner") pick = pickPhoto(venue.name, photos, await placeName(placeId));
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

// What Google calls the place, which is the name its owner's photos are under. Without it
// there's still a photo to show, so a failure here is only logged.
async function placeName(placeId: string): Promise<string | undefined> {
  try {
    const place = await google<{ displayName?: { text?: string } }>(`${base}/places/${encodeURIComponent(placeId)}`, {
      headers: { "X-Goog-FieldMask": "displayName" },
    });
    return place?.displayName?.text;
  } catch (e) {
    if (!(e instanceof GooglePlacesError)) throw e;
    console.error(e.message);
    return undefined;
  }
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

export class GooglePlacesError extends Error {}

// A 404 is an answer (that place or photo is gone); anything else going wrong throws.
async function google<T>(url: string, init: RequestInit = {}): Promise<T | null> {
  const where = url.split("?")[0]; // never log the key
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: { ...init.headers, "X-Goog-Api-Key": apiKey! },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
  } catch (e) {
    throw new GooglePlacesError(`Google Places didn't answer for ${where}: ${e}`);
  }
  if (res.status === 404) return null;
  if (!res.ok) {
    const why = (await res.text()).slice(0, 300);
    const hint = res.status === 403 ? " (check the key allows \"Places API (New)\" and billing is on)" : "";
    throw new GooglePlacesError(`Google Places ${res.status} for ${where}${hint}: ${why}`);
  }
  return (await res.json()) as T;
}
