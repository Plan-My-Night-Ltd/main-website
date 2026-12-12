"use client";

import { isUpdating } from "@/lib/plan/handoff";

// Shown while a plan loads in place: opened from My nights or a link, after a refresh
// or sign-in, or while the chat's change comes in. Never the cocktail glass (spec 12.2):
// that's only for a brand new plan, and the /plan layout covers this screen with it then.
export default function Loading() {
  const text = isUpdating() ? "Updating your night…" : "Opening your night…";
  return (
    <div className="flex min-h-[60dvh] items-center justify-center px-6" role="status">
      <p className="flex items-center gap-3 text-ash">
        <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-white" />
        {text}
      </p>
    </div>
  );
}
