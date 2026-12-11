"use client";

import { useState } from "react";
import { button } from "@/components/ui";
import { logEvent } from "@/lib/events";
import { useUser } from "@/lib/supabase/use-user";

/**
 * "Share this plan" (spec 9). On phones it opens the phone's own share menu (WhatsApp,
 * Messages, Instagram and so on) with the plan as an invite; elsewhere it copies the
 * link. `path` is the signed share link, so the friend opening it doesn't need an account.
 */
export function CopyLinkButton({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  const user = useUser();
  const first = ((user?.user_metadata?.full_name || user?.user_metadata?.name || "") as string).trim().split(/\s+/)[0];
  const text = first ? `${first}'s planned our night on Plan My Nights. See the plan.` : "Our night's planned on Plan My Nights. See the plan.";

  async function share() {
    const url = new URL(path, window.location.origin).href;
    logEvent("share", path.split("?")[0].replace(/^\/plan\//, ""));
    if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
      await navigator.share({ title: "Our night out", text, url }).catch(() => {});
      return;
    }
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <button type="button" onClick={share} className={button.light}>
      <span aria-live="polite">{copied ? "Link copied" : "Share this plan"}</span>
    </button>
  );
}
