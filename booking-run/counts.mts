// Reads only. Counts, no venue details.
import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const rows: any[] = [];
for (let from = 0; ; from += 1000) {
  const { data, error } = await db.from("venues").select("type, booking_url, instagram_handle, website").eq("published", true).order("id").range(from, from + 999);
  if (error) throw new Error(error.message);
  rows.push(...data);
  if (data.length < 1000) break;
}
for (const t of ["restaurant", "bar", "club"]) {
  const r = rows.filter((x) => x.type === t);
  console.log(t, "live", r.length, "| booking link", r.filter((x) => x.booking_url).length, "| instagram", r.filter((x) => x.instagram_handle).length);
}
