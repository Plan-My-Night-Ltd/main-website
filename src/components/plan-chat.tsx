"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { logEvent } from "@/lib/events";
import { useUser } from "@/lib/supabase/use-user";

// The chat on a signed-in guest's plan: ask for changes in plain words, or ask about
// the venues. Lives in the /plan layout so the conversation carries on when the chat
// (or a swap) moves the page to a new plan id. Kept in sessionStorage for the tab.

type Message = { role: "user" | "assistant"; content: string };
type StreamEvent = { t: "text" | "status" | "error"; v: string } | { t: "plan"; key: string } | { t: "reset" } | { t: "done" };

const storageKey = "pmn-chat";

// What the chat can do, shown before the first message so nobody has to guess.
const abilities: { title: string; example: string }[] = [
  { title: "Swap a venue", example: "Somewhere livelier for drinks" },
  { title: "Change the budget, area or time", example: "Start at 8 and keep it under £50 each" },
  { title: "Change the mood", example: "Make it more of a celebration" },
  { title: "Ask about a place", example: "Which of these is best for a birthday?" },
];

// The plan page talks to the chat (which lives in the layout) through two window
// events: one to open it, with a message to send, and one saying whether the chat box
// in the page is on screen, so the floating button can step aside while it is.
const askEvent = "pmn-chat-ask";
const inlineEvent = "pmn-chat-inline";

/** Opens the chat, sending `text` straight away when given. */
export function askChat(text?: string) {
  window.dispatchEvent(new CustomEvent(askEvent, { detail: text ?? "" }));
}

export function chatInlineVisible(visible: boolean) {
  window.dispatchEvent(new CustomEvent(inlineEvent, { detail: visible }));
}

export function SparkIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className={className} fill="currentColor">
      <path d="M10 1.5c.4 3.9 2.6 6.1 6.5 6.5-3.9.4-6.1 2.6-6.5 6.5-.4-3.9-2.6-6.1-6.5-6.5 3.9-.4 6.1-2.6 6.5-6.5Z" />
      <path d="M15.5 12.5c.2 1.8 1.2 2.8 3 3-1.8.2-2.8 1.2-3 3-.2-1.8-1.2-2.8-3-3 1.8-.2 2.8-1.2 3-3Z" opacity=".7" />
    </svg>
  );
}

function load(): Message[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = sessionStorage.getItem(storageKey);
    const parsed = raw ? (JSON.parse(raw) as Message[]) : [];
    return Array.isArray(parsed) ? parsed.filter((m) => m && typeof m.content === "string") : [];
  } catch {
    return [];
  }
}

function save(messages: Message[]) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(messages.slice(-30)));
  } catch {}
}

export function PlanChat({ enabled }: { enabled: boolean }) {
  const { id } = useParams<{ id?: string }>();
  const router = useRouter();
  const user = useUser();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Message[]>(load);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inlineShown, setInlineShown] = useState(false);
  const planKey = useRef(id);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // A new search (back on the questionnaire) starts a new conversation.
  const [prevId, setPrevId] = useState(id);
  if (id !== prevId) {
    setPrevId(id);
    if (!id) setMessages([]);
  }
  useEffect(() => {
    planKey.current = id;
    if (!id) {
      try {
        sessionStorage.removeItem(storageKey);
      } catch {}
    }
  }, [id]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages, status, open]);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  // The latest send(), for the event listener below (it only needs adding once).
  const sendRef = useRef<(text: string) => void>(() => {});
  useEffect(() => {
    const onAsk = (e: Event) => {
      setOpen(true);
      logEvent("chat_open", planKey.current);
      const text = (e as CustomEvent<string>).detail;
      if (text) sendRef.current(text);
    };
    const onInline = (e: Event) => setInlineShown((e as CustomEvent<boolean>).detail);
    window.addEventListener(askEvent, onAsk);
    window.addEventListener(inlineEvent, onInline);
    return () => {
      window.removeEventListener(askEvent, onAsk);
      window.removeEventListener(inlineEvent, onInline);
    };
  }, []);
  useEffect(() => {
    sendRef.current = (text) => void send(text);
  });

  if (!enabled || !id || !user) return null;

  async function send(text: string) {
    const content = text.trim();
    if (!content || busy || !planKey.current) return;
    setError(null);
    setDraft("");
    logEvent("chat_send", planKey.current);
    const history: Message[] = [...messages, { role: "user", content }];
    setMessages([...history, { role: "assistant", content: "" }]);
    setBusy(true);
    setStatus("Thinking…");

    let reply = "";
    let newPlan: string | null = null;
    const update = (text: string) => {
      reply = text;
      setMessages([...history, { role: "assistant", content: text }]);
    };

    try {
      const res = await fetch("/api/plan-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planKey: planKey.current, messages: history }),
      });
      if (!res.ok || !res.body) {
        const body = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error ?? "The chat didn't answer. Try again in a moment.");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const e = JSON.parse(line) as StreamEvent;
          if (e.t === "text") {
            setStatus(null);
            update(reply + e.v);
          } else if (e.t === "status") setStatus(e.v);
          else if (e.t === "reset") update("");
          else if (e.t === "plan") {
            planKey.current = e.key;
            newPlan = e.key;
          } else if (e.t === "error") throw new Error(e.v);
        }
      }
      const final: Message[] = [
        ...history,
        {
          role: "assistant",
          content: reply.trim() || "Done. Your plan is updated.",
        },
      ];
      setMessages(final);
      save(final);
      // One navigation per reply, to the plan as it ended up.
      if (newPlan) router.push(`/plan/${newPlan}`, { scroll: false });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      setMessages(history);
      save(history);
    } finally {
      setBusy(false);
      setStatus(null);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void send(draft);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(draft);
    }
  }

  if (!open) {
    if (inlineShown && messages.length === 0) return null; // the box in the page is the way in
    return (
      <button
        type="button"
        onClick={() => askChat()}
        className="fixed right-4 bottom-[calc(var(--bottom-nav)+1rem)] z-20 inline-flex animate-[pmn-fade-in_0.3s_ease-out] items-center gap-2.5 rounded-full bg-white py-3 pr-6 pl-5 text-left text-black shadow-[0_8px_30px_rgba(0,0,0,0.5)] transition-colors hover:bg-stone sm:right-8 sm:bottom-8"
      >
        <SparkIcon className="size-5 shrink-0" />
        <span className="leading-tight">
          <span className="block text-[0.9375rem]">{messages.length ? "Back to your chat" : "Ask AI to change your night"}</span>
          {messages.length === 0 && <span className="hidden text-xs text-black/60 sm:block">Just type what you want different</span>}
        </span>
      </button>
    );
  }

  return (
    <section
      aria-label="Chat about your night"
      className="fixed inset-x-0 bottom-0 z-30 flex h-[min(85dvh,40rem)] flex-col overflow-hidden rounded-t-3xl border-t border-line bg-raised shadow-[0_12px_48px_rgba(0,0,0,0.6)] sm:inset-x-auto sm:right-8 sm:bottom-8 sm:w-[26rem] sm:rounded-3xl sm:border"
    >
      <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-light">
            <SparkIcon />
            Change your night with AI
          </h2>
          <p className="text-sm text-ash">Say what you want in your own words. The plan updates as we go.</p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="-mr-2 rounded-full px-3 py-1 text-sm text-ash hover:bg-white/10 hover:text-white"
        >
          Close
        </button>
      </header>

      <div ref={scroller} className="flex-1 space-y-4 overflow-y-auto px-5 py-5" aria-live="polite">
        {messages.length === 0 && (
          <div>
            <p className="text-[0.9375rem] leading-relaxed font-light text-white/90">
              Tell me what you&apos;d change, like you would a friend, and I&apos;ll rework the plan. I can:
            </p>
            <ul className="mt-4 space-y-2">
              {abilities.map((a) => (
                <li key={a.title}>
                  <button
                    type="button"
                    onClick={() => void send(a.example)}
                    className="w-full rounded-2xl border border-white/15 px-4 py-3 text-left transition-colors hover:border-white/60"
                  >
                    <span className="block text-sm text-ash">{a.title}</span>
                    <span className="mt-0.5 block text-[0.9375rem]">&ldquo;{a.example}&rdquo;</span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-sm text-ash">Tap one to try it, or type your own below.</p>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === "user" ? (
            <p key={i} className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-sm bg-white px-4 py-2.5 text-[0.9375rem] text-black">
              {m.content}
            </p>
          ) : m.content ? (
            <p key={i} className="max-w-[92%] whitespace-pre-wrap text-[0.9375rem] leading-relaxed font-light text-white/90">
              {m.content}
            </p>
          ) : null,
        )}
        {status && <p className="animate-pulse text-sm text-ash">{status}</p>}
        {error && (
          <p className="text-sm text-danger" role="alert">
            {error}
          </p>
        )}
      </div>

      <form onSubmit={onSubmit} className="px-3 pt-1 pb-3">
        <div className="flex items-end gap-2 rounded-3xl border border-white/20 bg-black/30 py-1.5 pr-1.5 pl-4 transition-colors focus-within:border-white/50">
          <label className="sr-only" htmlFor="plan-chat-input">
            Message
          </label>
          <textarea
            id="plan-chat-input"
            ref={input}
            rows={1}
            maxLength={1000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="e.g. somewhere cheaper for drinks"
            className="max-h-32 min-h-10 flex-1 resize-none border-0 bg-transparent py-2 text-white placeholder:text-ash focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !draft.trim()}
            className="shrink-0 rounded-full bg-white px-4 py-2 text-sm text-black transition-colors hover:bg-stone disabled:opacity-40"
          >
            Send
          </button>
        </div>
      </form>
    </section>
  );
}
