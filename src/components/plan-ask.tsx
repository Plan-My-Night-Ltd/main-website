"use client";

import { askChat, SparkIcon, useChatStarted } from "@/components/plan-chat";
import type { Answers, Stop } from "@/lib/plan/answers";
import type { Venue } from "@/lib/types";

// The way into the chat, at the end of the plan, with example asks built from this night.

/** Example asks for this night: the kinds of thing the chat can do, in a guest's words. */
export function chatSuggestions(answers: Answers, venues: Venue[]): string[] {
  const out: string[] = [];
  const has = (s: Stop) => answers.stops.includes(s);
  if (has("drinks")) out.push("Somewhere livelier for drinks");
  else if (has("dinner")) out.push("A different cuisine for dinner");
  if (answers.budget > 1) out.push("Make it a bit cheaper");
  const start = Number(answers.start.slice(0, 2));
  out.push(start >= 20 ? "Start an hour earlier" : "Start an hour later");
  if (!has("club") && has("drinks")) out.push("End up dancing");
  else if (!answers.vibes.includes("rooftop")) out.push("Somewhere with a rooftop");
  const first = venues[0];
  if (first) out.push(`What's ${first.name} like?`);
  return out.slice(0, 4);
}

/**
 * "Ask AI to change your night" (spec 13.3): full width at the bottom of the plan, in
 * both states. It opens the chat as a sheet with chips for this night; once a
 * conversation has started it reads "Back to your chat".
 */
export function AskAiButton({ suggestions }: { suggestions: string[] }) {
  const started = useChatStarted();
  return (
    <button
      type="button"
      onClick={() => askChat({ suggestions })}
      className="inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-full bg-white px-6 text-[0.9375rem] tracking-wide text-black transition-colors hover:bg-stone"
    >
      <SparkIcon className="size-5" />
      {started ? "Back to your chat" : "Ask AI to change your night"}
    </button>
  );
}
