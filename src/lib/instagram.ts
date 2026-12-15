// A venue's Instagram account. Handles come from Foursquare (scripts/import-venues.mts
// and scripts/fetch-instagram.mts) or are set by hand, in whatever form: "name",
// "@name" or a profile link. An empty string in the database means Foursquare had
// none when we last looked.

/** The bare username, or undefined if the value isn't a valid Instagram username. */
export function instagramHandle(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const handle = raw
    .trim()
    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, "")
    .replace(/^@/, "")
    .split(/[/?#]/)[0];
  return /^[A-Za-z0-9._]{1,30}$/.test(handle) ? handle : undefined;
}

export function instagramUrl(handle: string): string {
  return `https://www.instagram.com/${handle}/`;
}
