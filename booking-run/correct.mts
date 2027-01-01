// Corrects three links saved earlier today, only where they're still exactly what was saved.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const saved = JSON.parse(readFileSync("booking-run/checked.json", "utf8")) as { slug: string; name: string; url: string }[];
const was = new Map((JSON.parse(readFileSync("booking-run/before.json", "utf8")).rows as { slug: string; accepts_reservations: boolean | null }[]).map((r) => [r.slug, r.accepts_reservations]));
for (const v of saved.filter((x) => x.name === "The Real Greek" || x.slug === "the-old-crown")) {
  const to = v.slug === "the-old-crown" ? { booking_url: "https://www.theoldcrownpublichouse.com/reservations" } : { booking_url: null, accepts_reservations: was.get(v.slug) ?? null };
  const { data, error } = await db.from("venues").update({ ...to, booking_platform: null, booking_platform_id: null }).eq("slug", v.slug).eq("booking_url", v.url).select("slug");
  if (error) throw new Error(error.message);
  console.log(v.slug, data.length === 1 ? "corrected" : "NOT CHANGED", JSON.stringify(to));
}
