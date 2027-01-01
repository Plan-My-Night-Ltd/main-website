import { createClient } from "@supabase/supabase-js";
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
const { data } = await db.from("venues").select("slug, name, area_slug").or("name.ilike.%no.41%,name.ilike.%mahiki%,name.ilike.%wyld%,name.ilike.%la club%,name.ilike.%amika%,name.ilike.%dstrkt%,name.ilike.%aquum%,name.ilike.%rumour%");
console.log(JSON.stringify(data));
