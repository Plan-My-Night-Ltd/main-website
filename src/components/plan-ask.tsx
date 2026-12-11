"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { askChat, chatInlineVisible, SparkIcon } from "@/components/plan-chat";
import type { Answers, Stop } from "@/lib/plan/answers";
import type { Venue } from "@/lib/types";

// The way into the chat that sits at the end of the plan, under Add to calendar: it looks like what it is, a box
// to type a change into, with examples built from this night. Sending opens the chat
// with the message already on its way. While it's on screen the floating chat button
// steps aside, so there's one way in at a time.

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

export function PlanAsk({ suggestions }: { suggestions: string[] }) {
  const [draft, setDraft] = useState("");
  const [example, setExample] = useState(0);
  const [focused, setFocused] = useState(false);
  const box = useRef<HTMLFormElement>(null);

  // Rotate the examples in the box until the guest starts typing.
  const rotating = !focused && !draft && suggestions.length > 1;
  useEffect(() => {
    if (!rotating) return;
    const t = setInterval(() => setExample((i) => (i + 1) % suggestions.length), 3000);
    return () => clearInterval(t);
  }, [rotating, suggestions.length]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => chatInlineVisible(e.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    return () => {
      io.disconnect();
      chatInlineVisible(false);
    };
  }, []);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return askChat();
    askChat(text);
    setDraft("");
  }

  const placeholder = suggestions.length ? `“${suggestions[example % suggestions.length]}”` : "Tell us what to change";

  return (
    <div className="rounded-3xl border border-line bg-white/[0.03] p-5 sm:p-6">
      <p className="flex items-center gap-2 text-[0.9375rem]">
        <SparkIcon className="size-4" />
        Not quite right? Just say what to change.
      </p>
      <p className="mt-1 text-sm text-ash">Type it like you&apos;d tell a friend. We&apos;ll rework the plan and you&apos;ll see it update.</p>
      <form ref={box} onSubmit={onSubmit} className="mt-4">
        <div className="flex items-center gap-2 rounded-full border border-white/25 bg-black/40 py-1.5 pr-1.5 pl-5 transition-colors focus-within:border-white/60">
          <label htmlFor="plan-ask" className="sr-only">
            What would you change about this night?
          </label>
          <input
            id="plan-ask"
            value={draft}
            maxLength={1000}
            autoComplete="off"
            onChange={(e) => setDraft(e.target.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder={placeholder}
            className="min-w-0 flex-1 border-0 bg-transparent py-2 text-white placeholder:text-ash focus:outline-none"
          />
          <button
            type="submit"
            className="shrink-0 rounded-full bg-white px-4 py-2 text-sm text-black transition-colors hover:bg-stone"
          >
            Ask
          </button>
        </div>
      </form>
      {suggestions.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => askChat(s)}
              className="rounded-full border border-white/20 px-3.5 py-1.5 text-left text-sm text-white/80 transition-colors hover:border-white hover:text-white"
            >
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
