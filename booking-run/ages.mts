// Reads only. Counts, no venue details: how old our Foursquare and Google data is.
import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const rows: any[] = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await db.from("venues").select("source, published, verified, type, last_seen_at, fsq_id, google_place_id, popular_times, accepts_reservations, booking_enriched_at").order("id").range(from, from + 999);
  if (error) throw new Error(error.message);
  rows.push(...data);
  if (data.length < 1000) break;
}
const t: Record<string, number> = {};
const add = (k: string) => (t[k] = (t[k] ?? 0) + 1);
for (const r of rows) {
  const live = r.published ? "live" : "hidden";
  add(`refreshed ${r.last_seen_at?.slice(0, 10) ?? "never"} | ${r.source} | ${live}${r.verified ? " | checked by hand" : ""}`);
  if (r.google_place_id) add(`google place id | ${live}`);
  if (r.popular_times) add(`busy times | ${live} | ${r.accepts_reservations === false ? "walk-in" : "other"}`);
  if (r.booking_enriched_at) add(`asked google ${r.booking_enriched_at.slice(0, 10)} | ${live}`);
  if (!r.fsq_id) add(`no foursquare id | ${live}`);
}
console.log(Object.entries(t).sort().map(([k, n]) => `${k}: ${n}`).join("\n"));
