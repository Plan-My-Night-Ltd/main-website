"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useUser } from "@/lib/supabase/use-user";

// The chat on a signed-in guest's plan: ask for changes in plain words, or ask about
// the venues. Lives in the /plan layout so the conversation carries on when the chat
// (or a swap) moves the page to a new plan id. Kept in sessionStorage for the tab.

type Message = { role: "user" | "assistant"; content: string };
type Event = { t: "text" | "status" | "error"; v: string } | { t: "plan"; key: string } | { t: "done" };

const storageKey = "pmn-chat";
const suggestions = [
  "Make it more of a lads' night",
  "Somewhere cheaper for drinks",
  "Can we end up dancing?",
  "Is dinner good for vegetarians?",
];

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

  if (!enabled || !id || !user) return null;

  async function send(text: string) {
    const content = text.trim();
    if (!content || busy || !planKey.current) return;
    setError(null);
    setDraft("");
    const history: Message[] = [...messages, { role: "user", content }];
    setMessages([...history, { role: "assistant", content: "" }]);
    setBusy(true);
    setStatus("Thinking…");

    let reply = "";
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
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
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
          const e = JSON.parse(line) as Event;
          if (e.t === "text") {
            setStatus(null);
            update(reply + e.v);
          } else if (e.t === "status") setStatus(e.v);
          else if (e.t === "plan") {
            planKey.current = e.key;
            router.push(`/plan/${e.key}`, { scroll: false });
          } else if (e.t === "error") throw new Error(e.v);
        }
      }
      const final: Message[] = [...history, { role: "assistant", content: reply.trim() || "Done. Your plan is updated." }];
      setMessages(final);
      save(final);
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
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed right-4 bottom-4 z-20 inline-flex items-center gap-2.5 rounded-full bg-white px-6 py-3.5 text-[0.9375rem] tracking-wide text-black shadow-[0_8px_30px_rgba(0,0,0,0.5)] transition-colors hover:bg-stone sm:right-8 sm:bottom-8"
      >
        <span aria-hidden className="size-2 rounded-full bg-black" />
        Change anything about your night
      </button>
    );
  }

  return (
    <section
      aria-label="Chat about your night"
      className="fixed inset-x-0 bottom-0 z-30 flex h-[min(85dvh,40rem)] flex-col border-t border-line bg-raised sm:inset-x-auto sm:right-8 sm:bottom-8 sm:w-[26rem] sm:border"
    >
      <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
        <div>
          <h2 className="text-lg font-light">Your night, your way</h2>
          <p className="text-sm text-ash">Ask for changes or about any venue.</p>
        </div>
        <button type="button" onClick={() => setOpen(false)} className="-mr-1 px-1 py-1 text-sm text-ash hover:text-white">
          Close
        </button>
      </header>

      <div ref={scroller} className="flex-1 space-y-4 overflow-y-auto px-5 py-5" aria-live="polite">
        {messages.length === 0 && (
          <div>
            <p className="text-ash">Try something like:</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void send(s)}
                  className="rounded-full border border-white/30 px-4 py-2 text-left text-sm hover:border-white"
                >
                  {s}
                </button>
              ))}
            </div>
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

      <form onSubmit={onSubmit} className="flex items-end gap-2 border-t border-line px-4 py-3">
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
          placeholder="Make it more of a night out with the boys…"
          className="max-h-32 min-h-11 flex-1 resize-none border-0 bg-transparent px-1 py-2.5 text-white placeholder:text-ash focus:outline-none"
        />
        <button
          type="submit"
          disabled={busy || !draft.trim()}
          className="shrink-0 rounded-full bg-white px-5 py-2.5 text-sm text-black transition-colors hover:bg-stone disabled:opacity-40"
        >
          Send
        </button>
      </form>
    </section>
  );
}
