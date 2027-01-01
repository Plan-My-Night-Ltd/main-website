// The Cuckoo Club reopened in October 2026 as NinetyNine Regent Street. Name, website and hours from its own site.
import { readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const read = async () => (await db.from("venues").select("id, slug, name, verified, website_url, phone, instagram_handle, menu_url, booking_url, description, door_policy, dress_code, published, venue_hours (weekday, opens, closes)").eq("slug", "the-cuckoo-club").single()).data!;
const before = await read();
// How many on Google's closed-for-good list are still on the site. Reads only.
const list = readFileSync("docs/recommendations/closed-check-2026-12-30.csv", "utf8").split("\n").filter((l) => l.startsWith('"1 Closed')).map((l) => /\/venues\/([a-z0-9-]+)/.exec(l)![1]);
const on: { slug: string; name: string; type: string; rating: number | null }[] = [];
for (let i = 0; i < list.length; i += 50) on.push(...(await db.from("venues").select("slug, name, type, rating").eq("published", true).in("slug", list.slice(i, i + 50))).data!);
let after = before;
if (before.name === "The Cuckoo Club") {
  const { error } = await db.from("venues").update({ name: "NinetyNine Regent Street", website_url: "https://www.99regentstreet.com/", instagram_handle: /cuckoo/i.test(before.instagram_handle ?? "") ? null : before.instagram_handle, phone: null, verified: true }).eq("id", before.id);
  if (error) throw new Error(error.message);
  const { error: d } = await db.from("venue_hours").delete().eq("venue_id", before.id);
  if (d) throw new Error(d.message);
  const { error: h } = await db.from("venue_hours").insert([2, 3, 4, 5].map((weekday) => ({ venue_id: before.id, weekday, opens: "23:00", closes: "03:30" })));
  if (h) throw new Error(h.message);
  after = await read();
}
writeFileSync("booking-run/rename.json", JSON.stringify({ before, after, closedList: list.length, stillOn: on }, null, 1));
