"use client";

import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { endUpdate } from "@/lib/plan/handoff";
import { slowLine } from "@/lib/plan/loader-lines";

// The branded loading screen after "Plan my night" (spec 8.1): a cocktail glass that
// fills as the night is put together, with lines from the guest's answers underneath.
//
// It lives in the /plan layout, which stays mounted from the form to the plan, so it
// can cover the whole trip and finish once the plan is really on screen:
//   start()  the form was sent                       15%
//   mark()   a step finished (Claude's picks stored) e.g. 65%
//   ...      while waiting it creeps towards 92% and never sits full
//   ready()  the plan page has mounted (<PlanReady />): fills up, then fades away,
//            but never before minimumMs, so people see their night being made.
//
// Only "Plan my night" starts it (spec 12.2). Sign-in, a refresh, Mark as booked and
// the chat never do: a plan loading in place shows plan/[id]/loading.tsx instead.

const minimumMs = 3500; // spec 12.2: a new plan always shows the glass for at least 3.5 seconds
const lineEveryMs = 2000;
const slowAfterMs = 8000;
const giveUpAfterMs = 25_000; // e.g. the plan page failed: never trap anyone behind the glass
const waitingCeiling = 0.92;

type Loader = {
  start: (lines: string[]) => void;
  mark: (progress: number) => void;
  ready: () => void;
};

const LoaderContext = createContext<Loader | null>(null);

/** The loading screen's controls, or null outside the /plan layout. */
export function usePlanLoader(): Loader | null {
  return useContext(LoaderContext);
}

/** Rendered by the plan page: tells the loading screen the plan is on screen. */
export function PlanReady() {
  const loader = usePlanLoader();
  useEffect(() => {
    loader?.ready();
    endUpdate();
  }, [loader]);
  return null;
}

type Run = { lines: string[]; startedAt: number };

export function PlanLoaderProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [run, setRun] = useState<Run | null>(null);
  const [fill, setFill] = useState(0);
  const [lineIndex, setLineIndex] = useState(0);
  const [slow, setSlow] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const target = useRef(0);
  const readyAt = useRef<number | null>(null);

  const start = useCallback((lines: string[]) => {
    target.current = 0.15;
    readyAt.current = null;
    setFill(0);
    setLineIndex(0);
    setSlow(false);
    setLeaving(false);
    setRun({ lines, startedAt: Date.now() });
  }, []);
  const mark = useCallback((progress: number) => {
    target.current = Math.max(target.current, Math.min(progress, waitingCeiling));
  }, []);
  const ready = useCallback(() => {
    readyAt.current ??= Date.now();
  }, []);
  const loader = useMemo(() => ({ start, mark, ready }), [start, mark, ready]);

  // Leaving /plan altogether (the logo, Back past the form) hides it.
  const onPlanRoute = pathname === "/plan" || pathname.startsWith("/plan/");
  const active = onPlanRoute ? run : null;

  useEffect(() => {
    const run = active;
    if (!run) return;
    let finishing = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const tick = setInterval(() => {
      const elapsed = Date.now() - run.startedAt;
      if (finishing) return;
      if ((readyAt.current !== null && elapsed >= minimumMs) || elapsed >= giveUpAfterMs) {
        finishing = true;
        setFill(1);
        timers.push(setTimeout(() => setLeaving(true), 700));
        timers.push(setTimeout(() => setRun(null), 1100));
        return;
      }
      // Creep towards the ceiling: quickly at first, ever more slowly, never arriving.
      target.current += (waitingCeiling - target.current) * 0.035;
      setFill(target.current);
      setLineIndex(Math.min(Math.floor(elapsed / lineEveryMs), run.lines.length - 1));
      setSlow(elapsed >= slowAfterMs && readyAt.current === null);
    }, 100);
    // Nothing scrolls underneath while the glass is up.
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => {
      clearInterval(tick);
      timers.forEach(clearTimeout);
      document.body.style.overflow = overflow;
    };
  }, [active]);

  const line = slow ? slowLine : active?.lines[lineIndex];

  return (
    <LoaderContext.Provider value={loader}>
      {children}
      {active && (
        <div
          className={`fixed inset-0 z-[60] flex flex-col items-center justify-center bg-black px-6 transition-opacity duration-400 ${
            leaving ? "opacity-0" : "opacity-100"
          }`}
        >
          <p className="text-xs tracking-[0.3em] text-ash">PLANNING YOUR NIGHT</p>
          <CocktailGlass fill={fill} className="mt-10 w-32 sm:w-36" />
          <p role="status" aria-live="polite" className="mt-10 h-14 max-w-xs text-center text-lg font-light text-white/90">
            <span key={line} className="inline-block motion-safe:animate-[pmn-line-in_400ms_ease-out]">
              {line}
            </span>
          </p>
        </div>
      )}
    </LoaderContext.Provider>
  );
}

/**
 * A martini glass, filled to `fill` (0 to 1). The surface moves and bubbles rise
 * while it fills. Monochrome, like the rest of the site.
 */
export function CocktailGlass({ fill, className = "" }: { fill: number; className?: string }) {
  const clip = useId();
  // The inside of the bowl runs from y = 71 (empty) up to y = 18 (full).
  const level = 71 - Math.min(Math.max(fill, 0), 1) * 53;
  return (
    <svg viewBox="0 0 120 150" className={className} aria-hidden fill="none">
      <defs>
        <clipPath id={clip}>
          <path d="M12.5 16.5 H107.5 L60 71.5 Z" />
        </clipPath>
      </defs>

      <g clipPath={`url(#${clip})`}>
        <g style={{ transform: `translateY(${level}px)`, transition: "transform 700ms cubic-bezier(.2,.7,.2,1)" }}>
          <path
            className="fill-white motion-safe:animate-[pmn-wave_2.4s_linear_infinite]"
            d="M-120 0 Q-105 -3.5 -90 0 T-60 0 T-30 0 T0 0 T30 0 T60 0 T90 0 T120 0 T150 0 T180 0 T210 0 T240 0 V80 H-120 Z"
          />
          {[
            { x: 52, delay: "0s" },
            { x: 63, delay: "0.9s" },
            { x: 58, delay: "1.7s" },
          ].map((b) => (
            <circle
              key={b.x}
              cx={b.x}
              cy={26}
              r={1.6}
              className="fill-black opacity-0 motion-safe:animate-[pmn-bubble_2.6s_ease-in_infinite]"
              style={{ animationDelay: b.delay }}
            />
          ))}
        </g>
      </g>

      {/* Olive on a pick, in front of the drink. */}
      <path d="M86 2 L50 58" className="stroke-white" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx="56.5" cy="48" r="5.5" className="fill-black stroke-white" strokeWidth="1.6" />

      {/* The glass. */}
      <path d="M8 14 H112 L60 75 Z" className="stroke-white" strokeWidth="2" strokeLinejoin="round" />
      <path d="M60 75 V134" className="stroke-white" strokeWidth="2" />
      <path d="M36 137 Q60 131 84 137" className="stroke-white" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}
