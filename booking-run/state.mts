// Writes what the database holds for the checked venues, and the totals, to the file named.
import { readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const slugs: string[] = ["booking-run/checked.json", "booking-run/own-checked.json"].flatMap((f) => JSON.parse(readFileSync(f, "utf8")).map((l: { slug: string }) => l.slug));
const rows: unknown[] = [];
for (let i = 0; i < slugs.length; i += 50) {
  const { data, error } = await db.from("venues").select("slug, type, booking_url, booking_platform, booking_platform_id, accepts_reservations").in("slug", slugs.slice(i, i + 50));
  if (error) throw new Error(error.message);
  rows.push(...data);
}
const totals: Record<string, number | null> = {};
for (const type of ["restaurant", "bar", "club"]) {
  const { count, error } = await db.from("venues").select("id", { count: "exact", head: true }).eq("published", true).eq("type", type).not("booking_url", "is", null);
  if (error) throw new Error(error.message);
  totals[type] = count;
}
writeFileSync(process.argv[2], JSON.stringify({ totals, rows }, null, 1));
