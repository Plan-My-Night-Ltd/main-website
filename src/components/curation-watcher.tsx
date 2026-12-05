"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { curationStatus } from "@/app/plan/actions";

// Shown when Claude is still choosing a signed-in guest's venues as the plan opens.
// Checks every 1.5 seconds and refreshes the plan in place once the picks are stored,
// so nobody waits on a blank page. Gives up quietly after 25 seconds.
export function CurationWatcher({ planKey }: { planKey: string }) {
  const router = useRouter();
  const [done, setDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const started = Date.now();
    const tick = async () => {
      if (cancelled) return;
      const status = await curationStatus(planKey).catch(() => "none" as const);
      if (cancelled) return;
      if (status === "done") {
        router.refresh();
        return;
      }
      if (status === "none" || Date.now() - started > 25_000) {
        setDone(true);
        return;
      }
      setTimeout(tick, 1500);
    };
    const first = setTimeout(tick, 1500);
    return () => {
      cancelled = true;
      clearTimeout(first);
    };
  }, [planKey, router]);

  if (done) return null;
  return (
    <p className="mb-8 flex items-center gap-3 text-sm text-ash" role="status">
      <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-white" />
      Fine-tuning your picks…
    </p>
  );
}
