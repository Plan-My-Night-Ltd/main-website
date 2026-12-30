"use client";

import { askChat, useChatStarted } from "@/components/plan-chat";
import { nightMinutes } from "@/lib/format";
import { activeStops, nightOrder, slotStop, type Answers, type Stop } from "@/lib/plan/answers";
import { minutesUntil } from "@/lib/plan/past";
import type { Venue } from "@/lib/types";

// The way into the chat, at the end of the plan, with example asks built from this night.

/** Example asks for this night: the kinds of thing the chat can do, in a guest's words. */
export function chatSuggestions(answers: Answers, venues: Venue[]): string[] {
  // Out already: what people need on the night, not planning ideas.
  if (minutesUntil(answers.date, nightMinutes(answers.start)) < 0) {
    return ["We're running half an hour late", "It's full here, what's close by?", "Somewhere to eat near here", "What's open late for one more?"];
  }
  const out: string[] = [];
  const has = (s: Stop) => activeStops(answers).includes(s);
  const order = nightOrder(answers).map((s) => slotStop(answers, s));
  if (order.includes("club") && order.length > 1) out.push("Add a quick drink before dancing");
  else if (has("drinks")) out.push("Add another bar after drinks");
  if (has("drinks")) out.push("Somewhere livelier for drinks");
  else if (has("dinner")) out.push("A different cuisine for dinner");
  if (answers.budget > 1) out.push("Make it a bit cheaper");
  // Never an hour earlier than now (D-51), and never past midnight.
  const start = nightMinutes(answers.start);
  if (start >= 20 * 60 && minutesUntil(answers.date, start - 60) > 0) out.push("Start an hour earlier");
  else if (start <= 23 * 60 && minutesUntil(answers.date, start + 60) > 0) out.push("Start an hour later");
  if (!has("club") && has("drinks")) out.push("End up dancing");
  else if (!answers.vibes.includes("rooftop")) out.push("Somewhere with a rooftop");
  const first = venues[0];
  if (first) out.push(`What's ${first.name} like?`);
  return out.slice(0, 5);
}

/**
 * "Change your night" (spec 13.3, D-54): full width at the bottom of the plan, in
 * both states. It opens the chat as a sheet with chips for this night; once a
 * conversation has started it reads "Back to your chat".
 */
export function ChangeNightButton({ suggestions }: { suggestions: string[] }) {
  const started = useChatStarted();
  return (
    <button
      type="button"
      onClick={() => askChat({ suggestions })}
      className="inline-flex min-h-14 w-full items-center justify-center rounded-full bg-white px-6 text-[0.9375rem] tracking-wide text-black transition-colors hover:bg-stone"
    >
      {started ? "Back to your chat" : "Change your night"}
    </button>
  );
}
