"use client";

import { useState } from "react";
import { button } from "@/components/ui";
import { logEvent } from "@/lib/events";
import { londonToday, nightName } from "@/lib/format";

/** The message sent with the link, in the guest's own name, so it sounds like them: "Saturday's sorted. Here's the plan." */
function shareText(date: string): string {
  if (date < londonToday()) return "Here's the plan from our night out.";
  const name = nightName(date);
  const night = name.charAt(0).toUpperCase() + name.slice(1);
  return `${night}${name.includes(" ") ? " is" : "'s"} sorted. Here's the plan.`;
}

/**
 * "Share this plan" (spec 9). On phones it opens the phone's own share menu (WhatsApp,
 * Messages, Instagram and so on) with the plan as an invite; elsewhere it copies the
 * link. `path` is the signed share link, so the friend opening it doesn't need an account.
 */
export function CopyLinkButton({
  path,
  date,
  className = button.light,
  label = "Share this plan",
}: {
  path: string;
  date: string; // the night's date, YYYY-MM-DD
  className?: string;
  label?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function share() {
    const url = new URL(path, window.location.origin).href;
    logEvent("share", path.split("?")[0].replace(/^\/plan\//, ""));
    if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
      await navigator.share({ title: "Our night out", text: shareText(date), url }).catch(() => {});
      return;
    }
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <button type="button" onClick={share} className={className}>
      <span aria-live="polite">{copied ? "Link copied" : label}</span>
    </button>
  );
}
