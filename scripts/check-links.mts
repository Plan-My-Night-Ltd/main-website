// Finds venue links that lead nowhere (a 404, or a web address that no longer exists)
// and lists them in src/lib/data/dead-links.ts, which the app reads so no button ever
// opens one (src/lib/venues.ts). Kept as a file, not in the database, because the monthly
// import writes Foursquare's links back each time. Reads the database only.
//
//   npm run check:links        (run it after each import, and commit the file)
//
// Only certain failures count: 404, 410 or no such domain, seen twice. A site that times
// out, blocks robots (403, 429) or has a bad certificate may still work for a person.
// The booking platforms block robots, so their links aren't checked.

import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

// Address lookups run on Node's thread pool, four at a time by default, so the npm script
// raises UV_THREADPOOL_SIZE; without it this takes over three minutes.
const PARALLEL = 60;
const TIMEOUT_MS = 8000;
const platforms = /(^|\.)(opentable\.[a-z.]+|sevenrooms\.com|resy\.com|resdiary\.com|thefork\.[a-z.]+|exploretock\.com|google\.[a-z.]+|instagram\.com|facebook\.com)$/i;
const userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.");
const db = createClient(url, key, { auth: { persistSession: false } });

const links = new Set<string>();
for (let from = 0; ; from += 1000) {
  const { data, error } = await db
    .from("venues")
    .select("website_url, booking_url, menu_url")
    .eq("published", true)
    .order("id")
    .range(from, from + 999);
  if (error) throw new Error(`Reading venues: ${error.message}`);
  for (const v of data) for (const link of [v.website_url, v.booking_url, v.menu_url]) if (link && checkable(link)) links.add(link);
  if (data.length < 1000) break;
}

function checkable(link: string): boolean {
  try {
    return !platforms.test(new URL(link).hostname);
  } catch {
    return false;
  }
}

async function dead(link: string): Promise<boolean> {
  try {
    const res = await fetch(link, {
      headers: { "User-Agent": userAgent, Accept: "text/html" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await res.body?.cancel();
    return res.status === 404 || res.status === 410;
  } catch (e) {
    return ((e as Error).cause as { code?: string } | undefined)?.code === "ENOTFOUND";
  }
}

async function filterDead(list: string[]): Promise<string[]> {
  const queue = [...list];
  const out: string[] = [];
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let link = queue.pop(); link; link = queue.pop()) if (await dead(link)) out.push(link);
    }),
  );
  return out;
}

const suspects = await filterDead([...links]);
// This computer being offline would make every address "not found": never record that.
if (suspects.length > links.size / 4) throw new Error(`${suspects.length} of ${links.size} links failed. Check the connection; nothing was written.`);
const gone = (await filterDead(suspects)).sort();
writeFileSync(new URL("../src/lib/data/dead-links.ts", import.meta.url), `// Written by scripts/check-links.mts (npm run check:links): venue links that lead nowhere.\nexport const deadLinks: string[] = ${JSON.stringify(gone, null, 2)};\n`);
console.log(`${gone.length} of ${links.size} links lead nowhere. Saved to src/lib/data/dead-links.ts.`);
