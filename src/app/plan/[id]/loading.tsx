"use client";

import { useEffect, useState } from "react";
import { hasBooted } from "@/components/booted";
import { CocktailGlass } from "@/components/plan-loader";
import { isQuiet, isUpdating } from "@/lib/plan/handoff";

// Shown while a plan loads in place (spec 12.2):
//   opened from My nights or a link      the glass, "Opening your night…", only after about a second
//   the chat's change coming in          the glass, "Updating your night…", only after about a second
//   a refresh, or arriving from sign-in  never: the page was loaded from scratch, so nothing shows
// A brand new plan has the glass from the /plan layout instead (plan-loader.tsx), on top of this.
const delayMs = 1000;

export default function Loading() {
  const [show, setShow] = useState(false);
  const [fill, setFill] = useState(0.1);

  useEffect(() => {
    // The first render after a full page load (refresh, sign-in redirect) isn't a navigation.
    if (!hasBooted() || isQuiet()) return;
    const t = setTimeout(() => setShow(true), delayMs);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!show) return;
    const tick = setInterval(() => setFill((f) => f + (0.9 - f) * 0.06), 100);
    return () => clearInterval(tick);
  }, [show]);

  if (!show) return <div className="min-h-[60dvh]" aria-busy="true" />;
  const text = isUpdating() ? "Updating your night…" : "Opening your night…";
  return (
    <div className="fixed inset-0 z-[55] flex flex-col items-center justify-center bg-black px-6 motion-safe:animate-[pmn-line-in_300ms_ease-out]">
      <CocktailGlass fill={fill} className="w-32 sm:w-36" />
      <p role="status" className="mt-10 text-lg font-light text-white/90">
        {text}
      </p>
    </div>
  );
}
