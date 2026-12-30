"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Answers } from "@/lib/plan/answers";
import { flagNewNight } from "@/lib/new-night";
import { browserSupabase } from "@/lib/supabase/client";
import { useUser } from "@/lib/supabase/use-user";

// Saves the plan to the signed-in person's history (one row per search; swaps
// update it). Signed-out guests get a prompt to create an account and keep it. A plan saved
// for the first time puts a dot on the My nights tab (spec 12.7).
export function SavePlan({ planKey, searchKey, answers }: { planKey: string; searchKey: string; answers: Answers }) {
  const user = useUser();
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const supabase = browserSupabase();
    if (!user || !supabase) return;
    let cancelled = false;
    (async () => {
      const { data: existing } = await supabase.from("saved_plans").select("id").eq("search_key", searchKey).maybeSingle();
      const { error } = await supabase.from("saved_plans").upsert(
        {
          user_id: user.id,
          search_key: searchKey,
          plan_key: planKey,
          answers,
          night_date: answers.date,
          area: answers.area,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id,search_key" },
      );
      // Even if the guest has swiped on since: this was the night's first save.
      if (!error && !existing) flagNewNight();
      if (cancelled) return;
      setSaved(!error);
    })();
    return () => {
      cancelled = true;
    };
  }, [user, planKey, searchKey, answers]);

  if (user === undefined) return null;
  if (!user) {
    return (
      <p className="text-sm text-white/70">
        <Link
          href={`/signup?next=${encodeURIComponent(`/plan/${planKey}`)}`}
          className="text-white underline underline-offset-4"
        >
          Create an account
        </Link>{" "}
        to keep this night in your account.
      </p>
    );
  }
  // A white tick in a circle, never gold: saving isn't booking (spec 13.7).
  return saved ? (
    <p className="inline-flex items-center gap-2 text-sm text-white/85">
      <span aria-hidden className="inline-flex size-5 items-center justify-center rounded-full border border-white">
        <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
          <path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <span>
        Saved to{" "}
        <Link href="/account" className="text-white underline underline-offset-4">
          My nights
        </Link>
      </span>
    </p>
  ) : null;
}
