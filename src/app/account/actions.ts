"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { contactEmail } from "@/lib/contact";
import { serverSupabase } from "@/lib/supabase/server";
import { serviceSupabase } from "@/lib/supabase/service";

export async function signOut() {
  const supabase = await serverSupabase();
  await supabase?.auth.signOut();
  redirect("/");
}

export async function removeSavedPlan(formData: FormData) {
  const supabase = await serverSupabase();
  const id = formData.get("id");
  if (!supabase || typeof id !== "string") return;
  // Row level security limits this to the signed-in person's own plans.
  await supabase.from("saved_plans").delete().eq("id", id);
  revalidatePath("/account");
}

export type DeleteAccountState = { error: string } | null;

/**
 * Deletes the signed-in person's account and their data (UK GDPR right to erasure).
 * Deleting the auth user takes their profile, saved nights, places, bookings,
 * favourites and AI picks with it (on delete cascade). Link taps, plan events and AI
 * usage counts stay, with nothing linking them to the person (on delete set null).
 * See supabase/migrations/20261215000000_privacy_consent.sql.
 */
export async function deleteAccount(): Promise<DeleteAccountState> {
  const supabase = await serverSupabase();
  const user = supabase ? (await supabase.auth.getUser()).data.user : null;
  if (!supabase || !user) redirect("/login?next=/account");

  const failed = { error: `We couldn't delete your account just now. Try again in a moment, or email ${contactEmail}.` };
  const admin = serviceSupabase();
  if (!admin) return failed;

  // Booking requests hold a name, email and phone number, and would otherwise only lose
  // their link to the account (on delete set null), so they're deleted first.
  const { error: enquiriesError } = await admin.from("enquiries").delete().eq("user_id", user.id);
  if (enquiriesError) {
    console.error("[account] deleting enquiries failed", enquiriesError.message);
    return failed;
  }
  const { error } = await admin.auth.admin.deleteUser(user.id);
  if (error) {
    console.error("[account] deleting user failed", error.message);
    return failed;
  }
  // The account is gone; this only clears the session cookies in this browser.
  await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  redirect("/account-deleted");
}
