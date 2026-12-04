import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { supabaseUrl } from "@/lib/supabase/env";

// Service-role client for tables the browser must never touch (plan_curations,
// ai_usage). Bypasses row level security, so only import this from server code:
// route handlers, server actions and server components. Null when not configured.

let client: SupabaseClient | null = null;

export function serviceSupabase(): SupabaseClient | null {
  if (typeof window !== "undefined") throw new Error("serviceSupabase() is server-only.");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !key) return null;
  client ??= createClient(supabaseUrl, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}
