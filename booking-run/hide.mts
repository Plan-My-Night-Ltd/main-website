// Applies the 30 December results of check:closed the way its --apply does: published = false.
// Uses docs/recommendations/closed-check-2026-12-30.csv. Checked (`verified`) venues are only listed.
import { readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { closedVenues } from "../src/lib/data/closed-venues.ts";
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
const live = async () => (await db.from("venues").select("id", { count: "exact", head: true }).eq("published", true)).count;
const slugs = readFileSync("docs/recommendations/closed-check-2026-12-30.csv", "utf8").split("\n").filter((l) => l.startsWith('"1 Closed for good"')).map((l) => /\/venues\/([a-z0-9-]+)/.exec(l)![1]).filter((s) => !closedVenues.has(s));
const rows: { id: string; slug: string; name: string; type: string; verified: boolean }[] = [];
for (let i = 0; i < slugs.length; i += 50) { const { data, error } = await db.from("venues").select("id, slug, name, type, verified").eq("published", true).in("slug", slugs.slice(i, i + 50)); if (error) throw new Error(error.message); rows.push(...data); }
const before = await live(); const hide = rows.filter((r) => !r.verified); const skipped = rows.filter((r) => r.verified);
if (hide.length > 169) throw new Error(`More than agreed: ${hide.length}`);
let hidden = 0;
for (let i = 0; i < hide.length; i += 50) { const { data, error } = await db.from("venues").update({ published: false }).in("id", hide.slice(i, i + 50).map((r) => r.id)).select("id"); if (error) throw new Error(error.message); hidden += data.length; }
writeFileSync("booking-run/hide.json", JSON.stringify({ asked: slugs.length, hidden, before, after: await live(), skipped: skipped.map((r) => r.name), hiddenSlugs: hide.map((r) => r.slug) }, null, 1));
