// Picks which Google Places photo to show for a venue. Google doesn't say whether a
// photo came from the venue or a guest, but a venue uploading through its Business
// Profile appears as the author under its own name. So, best first:
//   1. "owner": the author's name is the venue's name.
//   2. "near": the closest author name that still clearly resembles the venue's.
//   3. "other": nobody's name resembles it, so Google's own first choice.
// Within each group, a wide photo of a decent size beats Google's order, because the
// tile and pop-up crop to landscape.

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

export function pickPhoto(venueName: string, photos: PlacePhoto[]): { photo: PlacePhoto; match: PhotoMatch } | undefined {
  if (photos.length === 0) return undefined;
  const scored = photos.map((photo) => ({ photo, score: Math.max(0, ...authors(photo).map((a) => nameMatch(a, venueName))) }));
  const best = Math.max(...scored.map((s) => s.score));

  const [group, match]: [PlacePhoto[], PhotoMatch] =
    best === 1
      ? [scored.filter((s) => s.score === 1).map((s) => s.photo), "owner"]
      : best >= nearEnough
        ? [scored.filter((s) => s.score === best).map((s) => s.photo), "near"]
        : [photos, "other"];
  return { photo: group.find(wellShaped) ?? group[0], match };
}

function authors(photo: PlacePhoto): string[] {
  return (photo.authorAttributions ?? []).flatMap((a) => (a.displayName ? [a.displayName] : []));
}

// Landscape and at least 800px wide, so it fills a 16:9 tile without looking soft.
function wellShaped(p: PlacePhoto): boolean {
  return p.widthPx >= 800 && p.widthPx >= p.heightPx * 1.1;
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
