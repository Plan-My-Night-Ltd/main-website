// Picks which Google Places photo to show for a venue. Google doesn't say whether a
// photo came from the venue or a guest, but a venue uploading through its Business
// Profile appears as the author under the name its Google listing has, which isn't always
// the name we have ("Charlies Clapham" for Charlie's Fish Bar). So, best first:
//   1. "owner": the author's name is the venue's, as we have it or as Google does.
//   2. "near": the closest author name that still clearly resembles the venue's.
//   3. "other": a guest's photo, only when the venue has none of its own, and only if
//      Google's place is really this venue and not, say, the flats at its address.
// Within each group, the photo whose shape and size best suit our frames comes first
// (see shape), then Google's order.

export type PlacePhoto = {
  name: string; // "places/<id>/photos/<ref>": can't be stored, and expires
  widthPx: number;
  heightPx: number;
  authorAttributions?: { displayName?: string; uri?: string; photoUri?: string }[];
  googleMapsUri?: string;
};

export type PhotoMatch = "owner" | "near" | "other";

/** What /api/venue-photo/[slug] answers with, and what the photo component shows. */
export type VenuePhotoResult = {
  src: string;
  match: PhotoMatch;
  author?: { name: string; url?: string };
  mapsUrl?: string; // the photo on Google Maps
};

const nearEnough = 0.6;

/**
 * placeName is what Google calls the place, when it's been asked. Without it, a photo
 * that isn't an "owner" match is a weaker guess.
 */
export function pickPhoto(venueName: string, photos: PlacePhoto[], placeName?: string): { photo: PlacePhoto; match: PhotoMatch } | undefined {
  if (photos.length === 0) return undefined;
  const names = placeName ? [venueName, placeName] : [venueName];
  const scored = photos.map((photo) => ({
    photo,
    score: Math.max(0, ...authors(photo).flatMap((a) => names.map((n) => authorMatch(a, n)))),
  }));
  const best = Math.max(...scored.map((s) => s.score));
  const from = (group: PlacePhoto[], match: PhotoMatch) => ({ photo: bestShaped(group), match });

  if (best >= nearEnough) return from(scored.filter((s) => s.score === best).map((s) => s.photo), best === 1 ? "owner" : "near");
  if (placeName && nameMatch(placeName, venueName) < nearEnough) return undefined;
  return from(photos, "other");
}

// Short of the same name, one word in common isn't enough: a guest called Megan isn't Megan's.
function authorMatch(author: string, name: string): number {
  const score = nameMatch(author, name);
  if (score === 1) return 1;
  const w = words(name);
  return new Set(words(author).filter((x) => w.includes(x))).size >= 2 ? score : 0;
}

function authors(photo: PlacePhoto): string[] {
  return (photo.authorAttributions ?? []).flatMap((a) => (a.displayName ? [a.displayName] : []));
}

// Every frame crops to landscape (16:9 to 4:3), so the best photo is close to that shape,
// losing little to the crop, and wide enough to stay sharp. Banners and portraits lose
// most of the picture, so they're the last resort.
function shape(p: PlacePhoto): number {
  const ratio = p.widthPx / p.heightPx;
  if (ratio >= 1.25 && ratio <= 2.1 && p.widthPx >= 1000) return 3;
  if (ratio >= 1.1 && ratio <= 2.4 && p.widthPx >= 800) return 2;
  if (ratio >= 0.95 && p.widthPx >= 600) return 1;
  return 0;
}

function bestShaped(photos: PlacePhoto[]): PlacePhoto {
  return photos.reduce((best, p) => (shape(p) > shape(best) ? p : best));
}

// Words that say nothing about which venue it is.
const filler = new Set(["the", "and", "london", "ltd", "limited", "uk", "co"]);

function words(s: string): string[] {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !filler.has(w));
}

/**
 * How closely a photo author's name matches the venue's, from 0 to 1. 1 means the same
 * name, give or take "The", "&", accents, spacing and punctuation.
 */
export function nameMatch(author: string, venue: string): number {
  const a = words(author);
  const v = words(venue);
  if (a.length === 0 || v.length === 0) return 0;
  const joinedA = a.join("");
  const joinedV = v.join("");
  if (joinedA === joinedV) return 1;

  // One name is the other plus a branch or a word: "The Ivy" posting for "The Ivy
  // Chelsea Garden", or "Dishoom Covent Garden" for "Dishoom".
  const [short, long] = a.length <= v.length ? [a, v] : [v, a];
  if (short.every((w) => long.includes(w))) return 0.6 + 0.3 * (short.length / long.length);

  // Otherwise the share of words in common, or near-identical spelling for typos.
  const shared = v.filter((w) => a.includes(w)).length;
  return Math.max((2 * shared) / (a.length + v.length), 0.8 * dice(joinedA, joinedV));
}

// Sørensen–Dice similarity of two strings' letter pairs.
function dice(x: string, y: string): number {
  if (x.length < 2 || y.length < 2) return 0;
  const pairs = new Map<string, number>();
  for (let i = 0; i < x.length - 1; i++) {
    const p = x.slice(i, i + 2);
    pairs.set(p, (pairs.get(p) ?? 0) + 1);
  }
  let both = 0;
  for (let i = 0; i < y.length - 1; i++) {
    const p = y.slice(i, i + 2);
    const n = pairs.get(p) ?? 0;
    if (n > 0) {
      both++;
      pairs.set(p, n - 1);
    }
  }
  return (2 * both) / (x.length - 1 + (y.length - 1));
}
