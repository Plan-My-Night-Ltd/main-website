"use client";

import { useParams, useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
  type TouchEvent,
} from "react";
import { setBooked } from "@/app/plan/actions";
import type { BookedChange } from "@/lib/ai/chat";
import { logEvent } from "@/lib/events";
import { decodeAnswers, stopLabel } from "@/lib/plan/answers";
import { beginUpdate, shownPlan } from "@/lib/plan/handoff";
import { useUser } from "@/lib/supabase/use-user";

// The chat on a signed-in guest's plan: ask for changes in plain words, or ask about
// the venues. Lives in the /plan layout so the conversation carries on when the chat
// (or a swap) moves the page to a new plan id. Kept in sessionStorage for the tab.
//
// It opens from the "Ask AI to change your night" button at the bottom of the plan
// (spec 13.3); there's no floating button. On a phone (spec 12.8): opening it doesn't
// bring up the keyboard, a swipe down on its top (or on the messages, when they're
// scrolled to the top) closes it, the page behind can't scroll or pull to refresh, and
// after each change it closes by itself so the plan shows, with the changed stop
// highlighted. A change that would replace a stop the guest has booked asks first.
//
// No microphone button: the iPhone keyboard's own dictation key already does voice
// typing, and the browser's speech API isn't reliable enough on iPhone to add another.

type Message = { role: "user" | "assistant"; content: string };
type StreamEvent =
  | { t: "text" | "status" | "error"; v: string }
  | { t: "plan"; key: string; replacesBooked?: BookedChange[] }
  | { t: "reset" }
  | { t: "done" };

/** A change waiting for the guest's OK because it replaces a booked stop. */
type Pending = { key: string; reply: string; booked: BookedChange[] };

const closeDragPx = 100;

const storageKey = "pmn-chat";

// What the chat can do, shown before the first message so nobody has to guess.
const abilities: { title: string; example: string }[] = [
  { title: "Swap a venue", example: "Somewhere livelier for drinks" },
  { title: "Change the budget, area or time", example: "Start at 8 and keep it under £50 each" },
  { title: "Change the mood", example: "Make it more of a celebration" },
  { title: "Ask about a place", example: "Which of these is best for a birthday?" },
];

// The plan page talks to the chat (which lives in the layout) through window events:
// one to open it (with a message to send, or suggestion chips for this night), and one
// the chat sends when its conversation changes, so the page's button can say "Back to
// your chat".
const askEvent = "pmn-chat-ask";
const messagesEvent = "pmn-chat-messages";

type Ask = { text?: string; suggestions?: string[] };

/** Opens the chat, sending `text` straight away when given. */
export function askChat(ask: Ask = {}) {
  window.dispatchEvent(new CustomEvent<Ask>(askEvent, { detail: ask }));
}

/** Whether this tab has a conversation going, for "Back to your chat". */
export function useChatStarted(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      window.addEventListener(messagesEvent, onChange);
      return () => window.removeEventListener(messagesEvent, onChange);
    },
    () => load().length > 0,
    () => false,
  );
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
  window.dispatchEvent(new Event(messagesEvent));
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
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [drag, setDrag] = useState(0);
  const dragFrom = useRef<number | null>(null);
  const touchFrom = useRef<number | null>(null);
  const planKey = useRef(id);
  const scroller = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // A new search (back on the questionnaire) starts a new conversation.
  const [prevId, setPrevId] = useState(id);
  if (id !== prevId) {
    setPrevId(id);
    if (!id) {
      setMessages([]);
      setPending(null);
    }
  }
  useEffect(() => {
    planKey.current = id;
    if (!id) {
      try {
        sessionStorage.removeItem(storageKey);
      } catch {}
      window.dispatchEvent(new Event(messagesEvent));
    }
  }, [id]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages, status, open, pending]);

  // Opening it never brings up a phone's keyboard: the box is focused only where
  // there's a mouse or trackpad. Elsewhere the panel takes focus, for screen readers.
  // On a phone the page underneath can't scroll, so a swipe inside the chat never
  // pulls the page down to refresh.
  useEffect(() => {
    if (!open) return;
    if (window.matchMedia("(pointer: fine)").matches) input.current?.focus();
    else panel.current?.focus({ preventScroll: true });
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    const phone = window.matchMedia("(max-width: 639px)").matches;
    const { overflow } = document.body.style;
    const html = document.documentElement.style.overscrollBehavior;
    const body = document.body.style.overscrollBehavior;
    if (phone) {
      document.body.style.overflow = "hidden";
      // No pull-to-refresh behind the chat (spec 12.8): a swipe down closes the chat instead.
      document.documentElement.style.overscrollBehavior = "none";
      document.body.style.overscrollBehavior = "none";
    }
    return () => {
      document.removeEventListener("keydown", onKey);
      if (phone) {
        document.body.style.overflow = overflow;
        document.documentElement.style.overscrollBehavior = html;
        document.body.style.overscrollBehavior = body;
      }
    };
  }, [open]);

  // The latest send(), for the event listener below (it only needs adding once).
  const sendRef = useRef<(text: string) => void>(() => {});
  useEffect(() => {
    const onAsk = (e: Event) => {
      const ask = (e as CustomEvent<Ask>).detail ?? {};
      setOpen(true);
      logEvent("chat_open", planKey.current);
      if (ask.suggestions) setSuggestions(ask.suggestions);
      if (ask.text) sendRef.current(ask.text);
    };
    window.addEventListener(askEvent, onAsk);
    return () => window.removeEventListener(askEvent, onAsk);
  }, []);
  useEffect(() => {
    sendRef.current = (text) => void send(text);
  });

  if (!enabled || !id || !user) return null;

  // The plan as the guest has it now, swipes included, falling back to the address.
  function currentKey() {
    return shownPlan()?.planKey ?? planKey.current;
  }

  /** Shows the changed plan: the chat closes and the page highlights what changed. */
  function applyChange(key: string, reply: string) {
    planKey.current = key;
    beginUpdate(reply);
    setOpen(false);
    router.push(`/plan/${key}`, { scroll: false });
  }

  async function changeAnyway() {
    if (!pending) return;
    const { key, reply, booked } = pending;
    const answers = decodeAnswers(key);
    setPending(null);
    // They're not going to those places now: take the bookings off the night.
    if (answers) {
      await Promise.all(
        booked.map((b) =>
          setBooked({ venueSlug: b.slug, nightDate: answers.date, stop: b.stop, partySize: answers.partySize, planKey: key }, false).catch(
            () => false,
          ),
        ),
      );
    }
    applyChange(key, reply);
  }

  function keepBooking() {
    setPending(null);
    const next: Message[] = [...messages, { role: "assistant", content: "No problem. I've kept your night as it was." }];
    setMessages(next);
    save(next);
  }

  async function send(text: string) {
    const content = text.trim();
    const sentFrom = currentKey();
    if (!content || busy || pending || !sentFrom) return;
    planKey.current = sentFrom;
    setError(null);
    setDraft("");
    logEvent("chat_send", planKey.current);
    const history: Message[] = [...messages, { role: "user", content }];
    setMessages([...history, { role: "assistant", content: "" }]);
    setBusy(true);
    setStatus("Thinking…");

    let reply = "";
    let newPlan: string | null = null;
    let replacesBooked: BookedChange[] = [];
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
            // A later update in the same reply may put a booked stop back.
            replacesBooked = e.replacesBooked ?? [];
          } else if (e.t === "error") throw new Error(e.v);
        }
      }
      const replyText = reply.trim() || "Done. Your plan is updated.";
      const final: Message[] = [...history, { role: "assistant", content: replyText }];
      setMessages(final);
      save(final);
      // One navigation per reply, to the plan as it ended up. Replacing a booked stop
      // waits for the guest's OK, and until then the plan stays as it was.
      if (newPlan && replacesBooked.length) {
        planKey.current = sentFrom;
        setPending({ key: newPlan, reply: replyText, booked: replacesBooked });
      } else if (newPlan) applyChange(newPlan, replyText);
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

  // Swipe down on the messages, once they're scrolled to the top, closes it too.
  function onTouchStart(e: TouchEvent<HTMLElement>) {
    touchFrom.current = (scroller.current?.scrollTop ?? 0) <= 0 ? e.touches[0].clientY : null;
  }
  function onTouchMove(e: TouchEvent<HTMLElement>) {
    if (touchFrom.current === null) return;
    const dy = e.touches[0].clientY - touchFrom.current;
    if (dy < 0 && drag === 0) touchFrom.current = null; // scrolling up through the messages
    else setDrag(Math.max(0, dy));
  }
  function onTouchEnd() {
    if (touchFrom.current === null) return;
    touchFrom.current = null;
    if (drag > closeDragPx) setOpen(false);
    setDrag(0);
  }

  // Swipe down on the top of the panel to close it.
  function onPointerDown(e: PointerEvent<HTMLElement>) {
    if ((e.target as Element).closest("button")) return;
    dragFrom.current = e.clientY;
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: PointerEvent<HTMLElement>) {
    if (dragFrom.current !== null) setDrag(Math.max(0, e.clientY - dragFrom.current));
  }
  function onPointerUp() {
    if (dragFrom.current === null) return;
    dragFrom.current = null;
    if (drag > closeDragPx) setOpen(false);
    setDrag(0);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(draft);
    }
  }

  if (!open) return null;

  return (
    <section
      ref={panel}
      tabIndex={-1}
      aria-label="Chat about your night"
      style={{ transform: drag ? `translateY(${drag}px)` : undefined }}
      className={`fixed inset-x-0 bottom-0 z-30 flex h-[min(85dvh,40rem)] flex-col overflow-hidden rounded-t-3xl border-t border-line bg-raised shadow-[0_12px_48px_rgba(0,0,0,0.6)] focus:outline-none motion-safe:animate-[sheet-up_260ms_cubic-bezier(.2,.8,.2,1)] sm:inset-x-auto sm:right-8 sm:bottom-8 sm:w-[26rem] sm:rounded-3xl sm:border sm:motion-safe:animate-[drop-in_200ms_ease-out] ${
        drag ? "" : "transition-transform duration-200"
      }`}
    >
      {/* The top of the panel is its handle: swipe it down to close. */}
      <header
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="relative flex touch-none items-start justify-between gap-4 border-b border-line px-5 pt-6 pb-4 sm:pt-4"
      >
        <span aria-hidden className="absolute top-2.5 left-1/2 h-1 w-10 -translate-x-1/2 rounded-full bg-white/25 sm:hidden" />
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

      <div
        ref={scroller}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-5"
        aria-live="polite"
      >
        {messages.length === 0 && suggestions.length > 0 && (
          <div>
            <p className="text-[0.9375rem] leading-relaxed font-light text-white/90">
              Tell me what you&apos;d change, like you would a friend, and I&apos;ll rework the plan.
            </p>
            <ul className="mt-4 flex flex-wrap gap-2">
              {suggestions.map((text) => (
                <li key={text}>
                  <button
                    type="button"
                    onClick={() => void send(text)}
                    className="rounded-full border border-white/25 px-4 py-2 text-left text-sm transition-colors hover:border-white/70"
                  >
                    {text}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {messages.length === 0 && suggestions.length === 0 && (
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
        {pending && <BookedWarning pending={pending} onChange={() => void changeAnyway()} onKeep={keepBooking} />}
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
            enterKeyHint="send"
            disabled={Boolean(pending)}
            placeholder="e.g. somewhere cheaper for drinks"
            className="max-h-32 min-h-10 flex-1 resize-none border-0 bg-transparent py-2 text-white placeholder:text-ash focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || Boolean(pending) || !draft.trim()}
            className="shrink-0 rounded-full bg-white px-4 py-2 text-sm text-black transition-colors hover:bg-stone disabled:opacity-40"
          >
            Send
          </button>
        </div>
      </form>
    </section>
  );
}

// Before a change replaces a stop the guest has booked (spec 12.6).
function BookedWarning({ pending, onChange, onKeep }: { pending: Pending; onChange: () => void; onKeep: () => void }) {
  const names = pending.booked.map((b) => `${b.name} (${stopLabel[b.stop].toLowerCase()})`);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];
  const one = pending.booked.length === 1;
  return (
    <div role="alert" className="rounded-2xl border border-white/40 p-4">
      <p className="text-[0.9375rem] leading-relaxed">
        You&apos;ve marked {list} as booked. This change replaces {one ? "it" : "them"}, so you&apos;d need to cancel with the{" "}
        {one ? "venue" : "venues"} yourself.
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={onChange} className="rounded-full bg-white px-4 py-2 text-sm text-black hover:bg-stone">
          Change it anyway
        </button>
        <button
          type="button"
          onClick={onKeep}
          className="rounded-full border border-white/35 px-4 py-2 text-sm text-white hover:border-white"
        >
          Keep my booking
        </button>
      </div>
    </div>
  );
}
