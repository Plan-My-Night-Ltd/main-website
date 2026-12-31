// Finding our venues on Google Maps, for the scripts that ask it about them
// (enrich-booking.mts, check-closed.mts): matching a place to a venue, and running
// Apify's Google Maps Scraper.

const ACTOR = "compass~crawler-google-places";
const APIFY = "https://api.apify.com/v2";
export const MAX_MATCH_KM = 0.15;

export function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const filler = new Set(["the", "and", "restaurant", "bar", "london", "kitchen", "cafe", "club", "soho", "mayfair"]);
function words(name: string): Set<string> {
  return new Set(
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[\u0300-\u036f'’‘`]/g, "") // "Amazónico" is Amazonico, "Queen's" is Queens
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9 ]+/g, " ")
      .split(/\s+/)
      .filter((w) => w && !filler.has(w)),
  );
}

// Same place if most of the shorter name's words are in the other ("Dishoom" vs "Dishoom Covent Garden").
export function similarNames(a: string, b: string): boolean {
  const [x, y] = [words(a), words(b)];
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  if (small.size === 0) return a.trim().toLowerCase() === b.trim().toLowerCase();
  return [...small].filter((w) => big.has(w)).length / small.size >= 0.6;
}

export function searchFor(v: { name: string; address: string | null }): string {
  return v.address ? `${v.name}, ${v.address}` : v.name;
}

async function apify(path: string, init?: RequestInit): Promise<unknown> {
  const token = process.env.APIFY_TOKEN;
  if (!token) throw new Error("APIFY_TOKEN isn't set.");
  // Long runs see the odd dropped connection; retry those and Apify's 5xx/429s.
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${APIFY}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init?.headers },
      });
      if (res.ok) return await res.json();
      if ((res.status < 500 && res.status !== 429) || attempt >= 4) throw new Error(`Apify ${res.status} on ${path}: ${await res.text()}`);
    } catch (e) {
      if (attempt >= 4 || (e instanceof Error && e.message.startsWith("Apify "))) throw e;
    }
    await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
  }
}

type Run = { id: string; status: string; defaultDatasetId: string; usageTotalUsd?: number; chargedEventCounts?: Record<string, number> };

/** Runs the scraper and returns what it found. maxTotalChargeUsd caps what the run can spend on its paid events. */
export async function runActor<T>(input: object, capUsd: number): Promise<{ items: T[]; usd: number }> {
  let run = ((await apify(`/acts/${ACTOR}/runs?maxTotalChargeUsd=${capUsd.toFixed(2)}`, { method: "POST", body: JSON.stringify(input) })) as { data: Run }).data;
  while (!["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"].includes(run.status)) {
    run = ((await apify(`/actor-runs/${run.id}?waitForFinish=60`)) as { data: Run }).data;
  }
  const usd = run.usageTotalUsd ?? 0;
  console.log(`  Apify run ${run.id}: ${run.status}, $${usd.toFixed(3)}`, run.chargedEventCounts ?? "");
  if (run.status !== "SUCCEEDED") throw new Error(`Apify run ${run.id} ended ${run.status}.`);
  return { items: (await apify(`/datasets/${run.defaultDatasetId}/items?clean=true`)) as T[], usd };
}
