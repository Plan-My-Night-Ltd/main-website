"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { setBooked, sharePathFor } from "@/app/plan/actions";
import { DidYouBook, ModifyBooking, ShiftWarning } from "@/components/booking-sheets";
import { CopyLinkButton } from "@/components/copy-link-button";
import { HeartButton } from "@/components/heart-button";
import { OutboundLink } from "@/components/outbound-link";
import { ChangeNightButton, chatSuggestions } from "@/components/plan-ask";
import { askChat } from "@/components/plan-chat";
import { SavePlan } from "@/components/save-plan";
import { wordmark } from "@/components/logo";
import { DoneLabel, InstagramButton, OwnPlaceCard, StopCard, SwapTiles } from "@/components/stop-card";
import { button } from "@/components/ui";
import { VenueSheet, type SheetVenue } from "@/components/venue-sheet";
import { isWalkIn, stopBooking, walkInTip } from "@/lib/booking/links";
import { logEvent } from "@/lib/events";
import { clock, friendlyTime, longDate, nightTotalLine, weekdayNames, weekdayOf } from "@/lib/format";
import { encodeAnswers, impliedTags, wantedTags, type Answers, type Slot, type Stop } from "@/lib/plan/answers";
import { publishPlan, takeUpdate } from "@/lib/plan/handoff";
import { browserSupabase } from "@/lib/supabase/client";
import { closingTimeIfOpen, earliestAfter, hasLiveMusic, liveMusicStop, pinnedVenues, retime, type TimedStop } from "@/lib/plan/build";
import { holidayOn } from "@/lib/plan/holidays";
import { googleCalendarUrl, nightEvent, outlookCalendarUrl, type CalendarStop } from "@/lib/plan/calendar";
import type { Venue } from "@/lib/types";

// The plan page (spec 13): a finished night, not a list to choose from. One card per
// stop, in time order. Swapping turns a card into tiles in place; the times, travel and
// total follow straight away, worked out here in the browser. Once the guest settles,
// the address, share link and saved plan catch up with what they chose.
//
// Two states, worked out from the stops (13.2). Planned: at least one bookable stop
// isn't booked yet, with a progress bar. All set: every stop is booked or a walk-in;
// the heading, ticks and borders turn gold and Add to calendar and Share appear. There's
// no "Confirm my night". A stop is marked booked when the guest comes back from the
// booking page and says so ("Did you book it?"), with the time they booked: a booked stop
// keeps that time and the rest of the night moves around it (D-50).

export type StopData = {
  stop: Slot;
  kind: Stop; // what sort of stop it is; the same as `stop` unless the guest added it in the chat
  label: string; // its heading, e.g. "Drinks" or "Pub"
  options: Venue[]; // the top pick first, then the alternatives; empty when nothing fits
  reasons: Record<string, string>; // venue slug -> why it suits this night
  note?: { line: string; venue?: Venue };
};

export type PlanInit = {
  planKey: string; // the id in the address when the page opened
  shareToken?: string; // the ?s= signature, when opened from a valid shared link
  sharePath: string; // the signed share link for the night as first shown
  answers: Answers;
  searchKey: string;
  weekday: number;
  stops: StopData[];
  booked: string[];
  favourites: string[]; // venue slugs the guest has hearted
  signedIn: boolean;
  over: boolean; // the night has been: shown as it was, with nothing left to book or change
  chat: boolean; // the AI chat is on for this guest (signed in, and an API key set)
};

/** Where a stop stands (spec 13.4): sorted means booked, or a walk-in (known, or the guest's choice; D-57). */
export type StopStatus = "to-book" | "booked" | "walk-in";

const settleMs = 600;

type PlanState = {
  init: PlanInit;
  selected: Record<string, number>;
  select: (stop: Slot, i: number) => void;
  chosen: { stop: Slot; venue: Venue | null }[];
  timed: (TimedStop | null)[];
  key: string; // the plan's key once the guest has settled on their choice
  answers: Answers; // with the chosen venues pinned
  saved: { key: string; answers: Answers }; // for My nights: the venues pinned from the start
  sharePath: string;
  isFavourite: (slug: string) => boolean;
  toggleFavourite: (slug: string) => void;
  favouriteFailed: boolean;
  booked: Set<string>; // venue slugs marked as booked for this night
  bookAt: (stop: Slot, venue: Venue, hhmm: string) => Promise<boolean>; // books it, or moves a booking
  unbook: (stop: Slot, venue: Venue) => Promise<boolean>;
  problemsAt: (stop: Slot, hhmm: string) => number[]; // the other stops that would stop working
  walkIns: Partial<Record<Slot, string>>;
  setWalkIn: (stop: Slot, venue: Venue | null) => void;
  statusOf: (stop: Slot, venue: Venue | null) => StopStatus | null;
  isSorted: (i: number) => boolean;
  sorted: number; // stops booked or walk-in
  filled: number; // stops with a venue
  allSet: boolean;
  repickHref: (stop: Slot) => string; // this night with that stop chosen again, to fit the times
};

const without = <T,>(of: Partial<Record<Slot, T>>, stop: Slot) =>
  Object.fromEntries(Object.entries(of).filter(([k]) => k !== stop)) as Partial<Record<Slot, T>>;
/** Not open long enough, or no time left at the stop before. */
const wrong = (t: TimedStop | null | undefined) => Boolean(t && (!t.fits || t.clash));

const PlanContext = createContext<PlanState | null>(null);

function usePlan(): PlanState {
  const ctx = useContext(PlanContext);
  if (!ctx) throw new Error("usePlan() outside <PlanStateProvider>");
  return ctx;
}

export function PlanStateProvider({ init, children }: { init: PlanInit; children: ReactNode }) {
  const [selected, setSelected] = useState<Record<string, number>>({});
  const select = useCallback((stop: Slot, i: number) => setSelected((s) => (s[stop] === i ? s : { ...s, [stop]: i })), []);

  const chosen = useMemo(
    () => init.stops.map((s) => ({ stop: s.stop, venue: s.options[selected[s.stop] ?? 0] ?? null })),
    [init.stops, selected],
  );
  const [times, setTimes] = useState(init.answers.times);
  const [walkIns, setWalkIns] = useState(init.answers.walkIns);
  const setWalkIn = useCallback(
    (stop: Slot, venue: Venue | null) => setWalkIns((w) => (venue ? { ...w, [stop]: venue.slug } : without(w ?? {}, stop))),
    [],
  );
  const timedAnswers = useMemo(() => ({ ...init.answers, times, walkIns }), [init.answers, times, walkIns]);
  const timed = useMemo(() => retime(timedAnswers, chosen, init.weekday), [timedAnswers, chosen, init.weekday]);

  // The chosen venues pinned in the answers, so the link shows this exact night.
  const pinned = useMemo<Answers>(
    () => ({
      ...timedAnswers,
      swaps: pinnedVenues(chosen),
    }),
    [timedAnswers, chosen],
  );
  const pinnedKey = useMemo(() => encodeAnswers(pinned), [pinned]);
  // What's saved to My nights always names the venues, so the card there and the plan
  // show the same night whatever changes in our data or Claude's picks later.
  const [opened] = useState(() => ({ key: pinnedKey, answers: pinned }));

  // Nothing changes until the guest has swapped or moved a time; after that, wait for them to settle.
  const swiped = Object.keys(selected).length > 0 || times !== init.answers.times || walkIns !== init.answers.walkIns;
  const [settled, setSettled] = useState<{ key: string; answers: Answers } | null>(null);
  useEffect(() => {
    if (!swiped) return;
    const t = setTimeout(() => setSettled({ key: pinnedKey, answers: pinned }), settleMs);
    return () => clearTimeout(t);
  }, [swiped, pinnedKey, pinned]);

  const [sharePath, setSharePath] = useState(init.sharePath);
  useEffect(() => {
    if (!settled) return;
    let cancelled = false;
    sharePathFor(settled.key, init.planKey, init.shareToken)
      .catch(() => null)
      .then((path) => {
        if (cancelled) return;
        if (path) setSharePath(path);
        // Keep the address on this night, so a refresh or the chat sees the same venues.
        // A friend on a shared link keeps a signed link, or a refresh would lock them out.
        const url = new URL(window.location.href);
        url.pathname = `/plan/${settled.key}`;
        url.searchParams.delete("s");
        if (!init.signedIn && path) {
          const token = new URL(path, url.origin).searchParams.get("s");
          if (token) url.searchParams.set("s", token);
        }
        window.history.replaceState(window.history.state, "", url);
      });
    return () => {
      cancelled = true;
    };
  }, [settled, init.planKey, init.shareToken, init.signedIn]);

  // A friend opening a shared plan without an account, counted once per visit.
  useEffect(() => {
    if (init.shareToken && !init.signedIn) logEvent("shared_open", init.planKey);
  }, [init.shareToken, init.signedIn, init.planKey]);

  // Hearts: shown straight away, put back if saving fails.
  const [favourites, setFavourites] = useState(() => new Set(init.favourites));
  const [favouriteFailed, setFavouriteFailed] = useState(false);
  const toggleFavourite = useCallback(
    (slug: string) => {
      const supabase = browserSupabase();
      if (!supabase) return;
      const adding = !favourites.has(slug);
      const flip = (prev: Set<string>, add: boolean) => {
        const next = new Set(prev);
        if (add) next.add(slug);
        else next.delete(slug);
        return next;
      };
      setFavourites((prev) => flip(prev, adding));
      setFavouriteFailed(false);
      const request = adding
        ? supabase.from("favourites").insert({ venue_slug: slug })
        : supabase.from("favourites").delete().eq("venue_slug", slug);
      Promise.resolve(request).then(({ error }) => {
        if (!error) return;
        setFavouriteFailed(true);
        setFavourites((prev) => flip(prev, !adding));
      });
    },
    [favourites],
  );
  const isFavourite = useCallback((slug: string) => favourites.has(slug), [favourites]);

  const key = settled?.key ?? init.planKey;

  // Booked venues: shown straight away (the stop locks), put back if saving fails.
  const [booked, setBookedVenues] = useState(() => new Set(init.booked));
  const saveBooking = useCallback(
    async (stop: Slot, venue: Venue, on: boolean, nextTimes: Partial<Record<Slot, string>>) => {
      const before = { booked: booked.has(venue.slug), time: times?.[stop] };
      const flip = (add: boolean) =>
        setBookedVenues((prev) => {
          const next = new Set(prev);
          if (add) next.add(venue.slug);
          else next.delete(venue.slug);
          return next;
        });
      flip(on);
      setTimes(nextTimes);
      const planKey = encodeAnswers({ ...pinned, times: nextTimes });
      const kind = init.stops.find((s) => s.stop === stop)?.kind ?? "drinks";
      const input = { venueSlug: venue.slug, nightDate: init.answers.date, stop: kind, partySize: init.answers.partySize, planKey };
      const ok = await setBooked(input, on).catch(() => false);
      if (!ok) {
        flip(before.booked);
        setTimes((t) => (before.time ? { ...t, [stop]: before.time } : without(t ?? {}, stop)));
      }
      return ok;
    },
    [init.answers.date, init.answers.partySize, init.stops, booked, times, pinned],
  );
  const bookAt = useCallback(
    (stop: Slot, venue: Venue, hhmm: string) => saveBooking(stop, venue, true, { ...times, [stop]: hhmm }),
    [saveBooking, times],
  );
  const unbook = useCallback(
    (stop: Slot, venue: Venue) => saveBooking(stop, venue, false, without(times ?? {}, stop)),
    [saveBooking, times],
  );
  const problemsAt = useCallback(
    (stop: Slot, hhmm: string) =>
      retime({ ...timedAnswers, times: { ...times, [stop]: hhmm } }, chosen, init.weekday).flatMap((t, i) =>
        t && t.stop !== stop && wrong(t) && !wrong(timed[i]) ? [i] : [],
      ),
    [timedAnswers, times, chosen, init.weekday, timed],
  );
  const repickHref = useCallback(
    (stop: Slot) => `/plan/${encodeAnswers({ ...pinned, swaps: without(pinned.swaps ?? {}, stop) })}`,
    [pinned],
  );

  const statusOf = useCallback(
    (stop: Slot, venue: Venue | null): StopStatus | null =>
      !venue ? null : booked.has(venue.slug) ? "booked" : isWalkIn(venue, stop, { walkIns }) ? "walk-in" : "to-book",
    [booked, walkIns],
  );
  // A walk-in that won't be open at its new time isn't sorted; a booking is, whatever our hours say.
  const isSorted = (i: number) => {
    const status = statusOf(chosen[i].stop, chosen[i].venue);
    return status === "booked" || (status === "walk-in" && !wrong(timed[i]));
  };
  const filled = chosen.filter((c) => c.venue).length;
  const sorted = chosen.filter((_, i) => isSorted(i)).length;
  const allSet = filled > 0 && sorted === filled;

  // Reaching All set scrolls to the top, where the gold heading and Add to calendar are (spec 13.2).
  const wasAllSet = useRef(allSet);
  useEffect(() => {
    if (allSet && !wasAllSet.current) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    }
    wasAllSet.current = allSet;
  }, [allSet]);

  // What's on screen, for the chat in the layout: its check before changing a booked
  // stop, and which stops to highlight after a change.
  useEffect(() => {
    publishPlan({
      planKey: key,
      venues: Object.fromEntries(chosen.flatMap((c) => (c.venue ? [[c.stop, c.venue.slug]] : []))),
      booked: [...booked],
      nightDate: init.answers.date,
      partySize: init.answers.partySize,
    });
  }, [key, chosen, booked, init.answers.date, init.answers.partySize]);

  const value: PlanState = {
    init,
    selected,
    select,
    chosen,
    timed,
    key,
    answers: settled?.answers ?? init.answers,
    saved: settled ?? opened,
    sharePath,
    isFavourite,
    toggleFavourite,
    favouriteFailed,
    booked,
    bookAt,
    unbook,
    problemsAt,
    walkIns: walkIns ?? {},
    setWalkIn,
    statusOf,
    isSorted,
    sorted,
    filled,
    allSet,
    repickHref,
  };
  return <PlanContext.Provider value={value}>{children}</PlanContext.Provider>;
}

/** "Share", always for the night as the guest has it now. */
export function PlanShareButton({ className, label }: { className?: string; label?: string }) {
  const { sharePath, init } = usePlan();
  return <CopyLinkButton path={sharePath} date={init.answers.date} className={className} label={label} />;
}

/** Keeps the night in the guest's account as they change it. */
export function PlanSaver() {
  const { saved, init } = usePlan();
  return <SavePlan planKey={saved.key} searchKey={init.searchKey} answers={saved.answers} />;
}

/**
 * The whole plan (spec 13.3): the heading and progress, one card per stop with the
 * travel between, then the route link and "Change your night". `blurb` is the
 * personalised line under the heading; `top` sits under "Saved to My nights" (e.g. Join
 * this night) and `bottom` closes the page (the footer note).
 */
export function PlanItinerary({
  blurb: openingBlurb,
  plainBlurb,
  top,
  bottom,
  admin,
}: {
  blurb?: string;
  plainBlurb?: string; // once they've swapped a venue, a line that's still true
  top?: ReactNode;
  bottom?: ReactNode;
  admin?: boolean;
}) {
  const plan = usePlan();
  const { init, chosen, timed, selected, select, key, allSet } = plan;
  const blurb = Object.values(selected).some((i) => i > 0) ? plainBlurb : openingBlurb;
  const holiday = holidayOn(init.answers.date);
  const [sheet, setSheet] = useState<SheetVenue | null>(null);
  const closeSheet = useCallback(() => setSheet(null), []);
  const [swapping, setSwapping] = useState<Slot | null>(null);
  const [modifying, setModifying] = useState<Slot | null>(null);
  const tags = useMemo(() => [...wantedTags(init.answers), ...impliedTags(init.answers)], [init.answers]);
  const asking = useDidYouBook(init.searchKey);
  const [shifted, setShifted] = useState<{ title: string; problems: number[] } | null>(null);
  const [toast, setToast] = useState<{ id: number; text: string } | null>(null);

  const openSwap = (stop: Slot) => {
    setSwapping(stop);
    requestAnimationFrame(() => document.getElementById(`stop-${stop}`)?.scrollIntoView({ block: "start" }));
  };
  /** Books a stop at a time, or moves its booking, then says what that did to the rest of the night. */
  async function bookStop(stop: Slot, venue: Venue, hhmm: string): Promise<boolean> {
    const i = chosen.findIndex((c) => c.stop === stop);
    const moved = timed[i] !== null && clock(timed[i].arrive) !== hhmm;
    const problems = plan.problemsAt(stop, hhmm);
    const ok = await plan.bookAt(stop, venue, hhmm);
    if (!ok) return false;
    const title = `Booked for ${friendlyTime(hhmm)}`;
    if (problems.length) setShifted({ title, problems });
    else if (moved && chosen.slice(i + 1).some((c) => c.venue)) setToast({ id: Date.now(), text: `${title}. The rest of your night has moved to fit.` });
    return true;
  }
  /** The earliest this stop can be booked for, so there's time at the one before. */
  const earliestFor = (i: number) => {
    const before = timed.slice(0, i).findLast((t) => t !== null);
    return before ? earliestAfter(before, timed[i]?.travel?.minutes ?? 0) : 15 * 60;
  };
  const problemLine = (i: number): string => {
    const { stop, venue } = chosen[i];
    const t = timed[i];
    if (!venue || !t) return "";
    const at = friendlyTime(clock(t.arrive));
    const before = chosen.slice(0, i).findLast((c) => c.venue)?.venue;
    if (t.clash) return `${venue.name} is booked for ${at}, which leaves too little time at ${before?.name ?? "the stop before"}.`;
    return plan.statusOf(stop, venue) === "booked"
      ? `Our hours say ${venue.name} won't be open long enough at ${at}. Check with them.`
      : `${venue.name} isn't open long enough at ${at}.`;
  };

  // Just changed through the chat (spec 12.8): the chat has closed, so point at what
  // changed. The highlight and the chat's reply fade out by themselves.
  const [changed, setChanged] = useState<{ stops: Slot[]; reply?: string } | null>(null);
  useEffect(() => {
    const update = takeUpdate();
    if (!update) return;
    const stops = chosen.flatMap((c) => (c.venue && update.from[c.stop] !== c.venue.slug ? [c.stop] : []));
    setChanged({ stops, reply: update.reply }); // eslint-disable-line react-hooks/set-state-in-effect
    if (stops[0]) {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      requestAnimationFrame(() =>
        document.getElementById(`stop-${stops[0]}`)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" }),
      );
    }
    // Once, as the changed plan opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filled = timed.filter((t): t is TimedStop => t !== null);
  const total = nightTotalLine(chosen.flatMap((c) => (c.venue ? [c.venue] : [])));
  const first = filled[0];
  const last = filled[filled.length - 1];
  const span = first ? `${friendlyTime(clock(first.arrive))} until ${last.untilLate ? "late" : friendlyTime(clock(last.leave))}` : "";
  const stopsLine = `${filled.length} ${filled.length === 1 ? "stop" : "stops"}`;
  const editHref = `/plan?edit=${init.planKey}`;
  const loginHref = `/signup?next=${encodeURIComponent(`/plan/${key}`)}`;
  const day = weekdayNames[weekdayOf(init.answers.date)];
  const heart = (v: Venue, size: "sm" | "lg" = "sm") => (
    <HeartButton
      name={v.name}
      saved={plan.isFavourite(v.slug)}
      onToggle={() => plan.toggleFavourite(v.slug)}
      signedIn={init.signedIn}
      loginHref={loginHref}
      size={size}
    />
  );
  /** What sits on a venue's photo: its Instagram, when we have it, and the heart. */
  const onPhoto = (v: Venue) => (
    <>
      <InstagramButton venue={v} click={{ source: "plan", nightDate: init.answers.date, partySize: init.answers.partySize, planKey: key }} />
      {heart(v)}
    </>
  );
  const swapHref = (stop: Slot, slug: string) =>
    `/plan/${encodeAnswers({ ...plan.answers, swaps: { ...plan.answers.swaps, [stop]: slug } })}`;
  const dataOf = (stop: Slot) => init.stops.find((s) => s.stop === stop);
  const nameOf = (stop: Slot) => (dataOf(stop)?.label ?? "").toLowerCase();
  const isClub = (stop: Slot) => dataOf(stop)?.kind === "club";
  const indexOf = (stop: Slot, slug: string) => init.stops.find((s) => s.stop === stop)?.options.findIndex((v) => v.slug === slug) ?? -1;
  const bookedText = (stop: Slot, t: TimedStop | null) =>
    isClub(stop)
      ? `Booked · tickets for ${init.answers.partySize}${t && plan.answers.times?.[stop] ? ` at ${friendlyTime(clock(t.arrive))}` : ""}`
      : `Booked · table for ${init.answers.partySize}${t ? ` at ${friendlyTime(clock(t.arrive))}` : ""}`;
  const walkInText = (stop: Slot, venue: Venue) => (venue.own ? "Added by you" : plan.walkIns[stop] === venue.slug ? "Walking in" : "Walk-in · no booking needed");
  /** "Dinner at 9pm, table for 4", for the venue pop-up. */
  const whenLine = (stop: Slot, t: TimedStop | null) => {
    if (!t) return undefined;
    const n = init.answers.partySize;
    const who = n === 1 ? "just you" : isClub(stop) ? `${n} of you` : `table for ${n}`;
    return `${dataOf(stop)?.label ?? "Your stop"} at ${friendlyTime(clock(t.arrive))}, ${who}`;
  };
  const openSheet = (stop: Slot, venue: Venue, reason?: string) => {
    const status = plan.statusOf(stop, venue);
    const t = timed[init.stops.findIndex((s) => s.stop === stop)];
    setSheet({
      venue,
      reason,
      when: whenLine(stop, t),
      status:
        status === "booked" && chosen.some((c) => c.venue?.slug === venue.slug)
          ? { kind: "booked", text: bookedText(stop, t) }
          : status === "walk-in"
            ? { kind: "walk-in", text: walkInText(stop, venue) }
            : null,
      arrive: t?.arrive,
      onBook: () => asking.opened(stop, venue),
    });
  };

  const asked = asking.question;
  const askedIndex = init.stops.findIndex((s) => s.stop === asked?.stop);
  const askedAt = timed[askedIndex];

  const gold = allSet ? "text-gold" : "";
  return (
    <>
      {/* 1–5: date, heading, blurb, saved, progress (spec 13.3). */}
      <header className="pt-10 sm:pt-16">
        {allSet && <DoorStamp />}
        <p className={`text-xs tracking-[0.3em] ${allSet ? "mt-5 text-gold" : "text-ash"}`}>{longDate(init.answers.date).toUpperCase()}</p>
        <h1 className={`mt-3 text-title font-light ${gold}`}>{allSet ? `You're all set for ${day}` : "Your night is planned"}</h1>
        {allSet ? (
          <p className="mt-4 max-w-xl text-lg font-light text-white/85">
            Every stop is sorted. {stopsLine}
            {span && ` · ${span}`}.
          </p>
        ) : (
          <>
            {blurb && <p className="mt-4 max-w-xl text-lg font-light text-white/85">{blurb}</p>}
            {filled.length > 0 && (
              <p className="mt-3 text-sm text-ash" aria-live="polite">
                {stopsLine}
                {span && ` · ${span}`}
                {total && ` · ${total}`}
              </p>
            )}
          </>
        )}
        <div className="mt-5 min-h-6">
          {admin ? <p className="text-sm text-white/70">Viewing as admin. This plan isn&apos;t saved to your account.</p> : <PlanSaver />}
        </div>
        {top}
        {holiday && (
          <div role="note" className="mt-6 max-w-xl rounded-2xl border border-white/40 px-5 py-4">
            <p className="text-sm">This night is {holiday.name}</p>
            <p className="mt-1 text-sm leading-relaxed text-white/80">{holiday.line}</p>
          </div>
        )}
        {init.over ? (
          <Link href={editHref} className={`${button.ghost} mt-7`}>
            Plan again
          </Link>
        ) : allSet ? (
          <AllSetActions />
        ) : (
          filled.length > 0 && <Progress />
        )}
      </header>

      {/* 6: one card per stop, in time order, with the travel between. */}
      <ol className="mt-12">
        {init.stops.map((s, i) => {
          const t = timed[i];
          const venue = chosen[i].venue;
          const index = selected[s.stop] ?? 0;
          const status = plan.statusOf(s.stop, venue);
          const highlighted = changed?.stops.includes(s.stop) ?? false;
          // Swaps that are open at this stop's time, which a booking elsewhere may have moved.
          const others = venue
            ? s.options.filter((v) => v.slug !== venue.slug && (!t || closingTimeIfOpen(v, init.weekday, t.arrive, 60) !== null)).slice(0, 2)
            : [];
          const tip = venue && t && status === "walk-in" && !init.over ? walkInTip(venue, init.weekday, t.arrive, t.leave) : undefined;
          const swapLabel = `Swap ${s.label.toLowerCase()}`;
          // Top right of the stop: swap it, or change the booking once there is one.
          const corner = "shrink-0 py-1 text-sm text-white/80 transition-colors hover:text-white";
          const change =
            !venue || venue.own || init.over || swapping === s.stop ? null : status === "booked" ? (
              <button type="button" onClick={() => setModifying(s.stop)} className={corner}>
                Modify booking
              </button>
            ) : others.length > 0 ? (
              <button type="button" onClick={() => setSwapping(s.stop)} className={corner}>
                {swapLabel} <span aria-hidden>→</span>
              </button>
            ) : null;
          const details = venue && (
            <button
              type="button"
              onClick={() => openSheet(s.stop, venue, s.reasons[venue.slug])}
              className="min-h-10 text-sm text-white underline underline-offset-4 hover:no-underline"
            >
              View details
            </button>
          );
          const booking = venue ? stopBooking(venue, t ? { date: init.answers.date, arrive: t.arrive, partySize: init.answers.partySize } : undefined) : null;
          return (
            <li key={s.stop}>
              {t?.travel ? <TravelLink travel={t.travel} /> : i > 0 && <div className="h-12" />}
              <section id={`stop-${s.stop}`} aria-label={s.label} className="relative scroll-mt-24 pb-2">
                {highlighted && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -inset-x-3 -top-3 bottom-0 animate-[pmn-highlight_4.5s_ease-out_forwards] rounded-3xl sm:-inset-x-5"
                  />
                )}
                <header className="mb-3 flex items-baseline justify-between gap-4">
                  <p className="flex flex-wrap items-baseline gap-x-3">
                    <span className="text-xl font-light">
                      {s.label}
                      {t && ` at ${friendlyTime(clock(t.arrive))}`}
                    </span>
                    {highlighted && (
                      <span className="animate-[pmn-toast_4.5s_ease-out_forwards] text-xs tracking-[0.25em] text-white">UPDATED</span>
                    )}
                  </p>
                  {change}
                </header>

                {s.note && index === 0 && status === "to-book" && (
                  <div className="mb-4 rounded-2xl border border-line bg-white/[0.03] px-5 py-4">
                    <p className="text-sm leading-relaxed text-white/80">{s.note.line}</p>
                    {s.note.venue &&
                      (indexOf(s.stop, s.note.venue.slug) >= 0 ? (
                        <button
                          type="button"
                          onClick={() => select(s.stop, indexOf(s.stop, s.note!.venue!.slug))}
                          className="mt-2 text-sm text-white underline underline-offset-4 hover:no-underline"
                        >
                          Go for {s.note.venue.name} anyway
                        </button>
                      ) : (
                        <Link
                          href={swapHref(s.stop, s.note.venue.slug)}
                          scroll={false}
                          className="mt-2 inline-block text-sm text-white underline underline-offset-4 hover:no-underline"
                        >
                          Go for {s.note.venue.name} anyway
                        </Link>
                      ))}
                  </div>
                )}

                {!venue ? (
                  <p className="max-w-md text-ash">
                    We couldn&apos;t find a good fit for this stop.{" "}
                    <Link href={editHref} className="text-white underline underline-offset-4">
                      Try another area or budget
                    </Link>
                    .
                  </p>
                ) : venue.own ? (
                  <OwnPlaceCard name={venue.name} />
                ) : swapping === s.stop && status !== "booked" && others.length > 0 ? (
                  <SwapTiles
                    current={venue}
                    others={others}
                    reasons={s.reasons}
                    onKeep={() => setSwapping(null)}
                    onChoose={(v) => {
                      select(s.stop, indexOf(s.stop, v.slug));
                      setSwapping(null);
                    }}
                    onOpen={(v) => openSheet(s.stop, v, s.reasons[v.slug])}
                    heart={onPhoto}
                  />
                ) : (
                  <StopCard
                    venue={venue}
                    reason={s.reasons[venue.slug]}
                    done={status !== "to-book"}
                    onOpen={() => openSheet(s.stop, venue, s.reasons[venue.slug])}
                    heart={onPhoto(venue)}
                    footer={
                      status === "booked" ? (
                        <>
                          {details}
                          <DoneLabel>{bookedText(s.stop, t)}</DoneLabel>
                        </>
                      ) : status === "walk-in" || !booking ? (
                        <>
                          {details}
                          <span className="flex flex-wrap items-center gap-4">
                            <DoneLabel>{walkInText(s.stop, venue)}</DoneLabel>
                            {plan.walkIns[s.stop] === venue.slug && !init.over && (
                              <button
                                type="button"
                                onClick={() => plan.setWalkIn(s.stop, null)}
                                className="text-sm text-ash underline underline-offset-4 hover:text-white"
                              >
                                Undo
                              </button>
                            )}
                          </span>
                        </>
                      ) : (
                        <>
                          {details}
                          {!init.over && (
                              <OutboundLink
                                href={booking.href}
                                onOpen={() => asking.opened(s.stop, venue)}
                                className="inline-flex min-h-10 items-center rounded-full bg-white px-5 text-sm text-black transition-colors hover:bg-stone"
                                click={
                                  booking.kind === "phone"
                                    ? undefined
                                    : {
                                        venueSlug: venue.slug,
                                        kind: booking.kind,
                                        platform: booking.platform,
                                        source: "plan",
                                        stop: s.kind,
                                        nightDate: init.answers.date,
                                        partySize: init.answers.partySize,
                                        planKey: key,
                                      }
                                }
                              >
                                {booking.card}
                                <span className="sr-only">
                                  {" "}
                                  at {venue.name}
                                  {booking.kind === "phone" ? "" : " (opens in a new tab)"}
                                </span>
                              </OutboundLink>
                          )}
                        </>
                      )
                    }
                  />
                )}
                {tip && <p className="mt-3 text-sm text-white/85">{tip}</p>}
                {venue && status === "to-book" && booking && !booking.sure && s.kind !== "club" && swapping !== s.stop && !init.over && (
                  <p className="mt-3 text-sm text-ash">
                    We don&apos;t know if they take bookings.{" "}
                    <button
                      type="button"
                      onClick={() => plan.setWalkIn(s.stop, venue)}
                      className="text-white underline underline-offset-4 hover:no-underline"
                    >
                      We&apos;ll just walk in
                    </button>
                  </p>
                )}
                {venue && swapping === s.stop && status !== "booked" && others.length === 0 && (
                  <p role="status" className="mt-3 text-sm text-white/85">
                    We couldn&apos;t find another good fit nearby that&apos;s open then.{" "}
                    {init.chat ? (
                      <button
                        type="button"
                        onClick={() => askChat({ text: `Find me somewhere other than ${venue.name} for ${s.label.toLowerCase()}` })}
                        className="text-white underline underline-offset-4 hover:no-underline"
                      >
                        Look further
                      </button>
                    ) : (
                      <Link href={editHref} className="text-white underline underline-offset-4">
                        Try another area or budget
                      </Link>
                    )}
                  </p>
                )}
                {wrong(t) && !init.over && (
                  <p className="mt-3 text-sm text-danger">
                    {problemLine(i)}
                    {!t!.clash &&
                      status !== "booked" &&
                      (others.length > 0 ? (
                        " Swap it for another."
                      ) : (
                        <>
                          {" "}
                          <Link href={plan.repickHref(s.stop)} scroll={false} className="underline underline-offset-4 hover:no-underline">
                            Find somewhere open then
                          </Link>
                        </>
                      ))}
                  </p>
                )}
                {venue && !venue.own && s.kind === "club" && <p className="mt-3 text-sm text-ash">Music can vary by night.</p>}
                {venue && s.stop === liveMusicStop(init.answers) && hasLiveMusic(venue) && (
                  <p className="mt-3 text-sm text-ash">Known for live music. Check who&apos;s on that night before you go.</p>
                )}
              </section>
            </li>
          );
        })}
      </ol>

      {/* 7–9: the line, the route, the chat. */}
      {!allSet && !init.over && filled.length > 0 && <p className="mt-8 text-ash">Book the remaining stops and your night is set.</p>}
      <RouteLink chosen={chosen} timed={timed} planKey={key} />
      {init.chat && (
        <div className="mt-10">
          <ChangeNightButton suggestions={chatSuggestions(init.answers, chosen.flatMap((c) => (c.venue && !c.venue.own ? [c.venue] : [])))} />
        </div>
      )}
      {bottom}

      <VenueSheet
        open={sheet}
        onClose={closeSheet}
        weekday={init.weekday}
        date={init.answers.date}
        partySize={init.answers.partySize}
        wantedTags={tags}
        click={{ source: "plan", nightDate: init.answers.date, partySize: init.answers.partySize, planKey: key }}
        heart={(v) => heart(v, "lg")}
      />
      {asked && askedAt && !sheet && !init.over && (
        <DidYouBook
          stop={isClub(asked.stop) ? "club" : "drinks"}
          venue={asked.venue}
          date={init.answers.date}
          arrive={askedAt.arrive}
          earliest={earliestFor(askedIndex)}
          signedIn={init.signedIn}
          loginHref={loginHref}
          onBooked={async (hhmm) => {
            const ok = await bookStop(asked.stop, asked.venue, hhmm);
            if (!ok) return false;
            // Booked from one of the swap tiles: that's the pick now.
            const i = indexOf(asked.stop, asked.venue.slug);
            if (i >= 0 && chosen[askedIndex]?.venue?.slug !== asked.venue.slug) select(asked.stop, i);
            asking.dismiss();
            return ok;
          }}
          onWalkIn={
            !isClub(asked.stop) && (asked.venue.type === "bar" || stopBooking(asked.venue)?.sure === false)
              ? () => {
                  plan.setWalkIn(asked.stop, asked.venue);
                  asking.dismiss();
                }
              : undefined
          }
          onNoTable={() => {
            asking.dismiss();
            openSwap(asked.stop);
          }}
          onClose={asking.dismiss}
        />
      )}
      {shifted &&
        (() => {
          // The first stop that needs swapping. A booked one is for the guest and the venue to sort out.
          const fix = shifted.problems.find((i) => !timed[i]?.clash && plan.statusOf(chosen[i].stop, chosen[i].venue) !== "booked");
          const stop = fix === undefined ? undefined : chosen[fix].stop;
          return (
            <ShiftWarning
              title={shifted.title}
              lines={shifted.problems.map(problemLine)}
              action={
                stop && (
                  <button
                    type="button"
                    onClick={() => {
                      setShifted(null);
                      openSwap(stop);
                    }}
                    className={button.light}
                  >
                    Swap {nameOf(stop)}
                  </button>
                )
              }
              onClose={() => setShifted(null)}
            />
          );
        })()}
      {modifying &&
        (() => {
          const i = init.stops.findIndex((s) => s.stop === modifying);
          const venue = chosen[i]?.venue;
          const t = timed[i];
          if (!venue || !t) return null;
          return (
            <ModifyBooking
              what={nameOf(modifying)}
              venue={venue}
              date={init.answers.date}
              arrive={t.arrive}
              earliest={earliestFor(i)}
              chat={init.chat}
              onTime={async (hhmm) => {
                const ok = await bookStop(modifying, venue, hhmm);
                if (ok) setModifying(null);
                return ok;
              }}
              onCancelled={async () => {
                setModifying(null);
                if (await plan.unbook(modifying, venue)) openSwap(modifying);
              }}
              onClose={() => setModifying(null)}
            />
          );
        })()}
      {(toast ?? changed?.reply) && (
        <p
          key={toast?.id}
          role="status"
          className="pointer-events-none fixed inset-x-4 bottom-[calc(var(--bottom-nav)+1rem)] z-[55] mx-auto max-w-sm animate-[pmn-toast_7s_ease-out_forwards] rounded-3xl bg-white px-5 py-3 text-center text-sm text-black opacity-0 shadow-[0_8px_30px_rgba(0,0,0,0.5)] sm:bottom-8"
        >
          {toast?.text ?? changed?.reply}
        </p>
      )}
      {plan.favouriteFailed && (
        <p role="alert" className="fixed inset-x-4 bottom-24 z-[55] mx-auto max-w-sm rounded-full bg-white px-5 py-3 text-center text-sm text-black">
          Couldn&apos;t update your favourites. Try again.
        </p>
      )}
    </>
  );
}

/** "1 of 3 sorted", with a segment per stop that turns gold once it's sorted (spec 13.3). */
function Progress() {
  const { chosen, isSorted, sorted, filled } = usePlan();
  return (
    <div className="mt-8">
      <p className="text-sm text-white/85">
        {sorted} of {filled} sorted
      </p>
      <div className="mt-2.5 flex gap-1.5" aria-hidden>
        {chosen.map(
          (c, i) =>
            c.venue && (
              <span
                key={c.stop}
                className={`h-1 flex-1 rounded-full transition-colors duration-500 ${isSorted(i) ? "bg-gold" : "bg-white/15"}`}
              />
            ),
        )}
      </div>
    </div>
  );
}

/** The All set mark: the stamp you get on the door, with the logo's glass, in gold. It lands once. */
function DoorStamp() {
  return (
    <svg viewBox="0 0 96 96" aria-hidden className="w-[4.75rem] -rotate-[9deg] text-gold motion-safe:animate-[pmn-stamp_420ms_ease-out]" fill="none">
      {/* Small breaks in the rings, where the ink didn't take. */}
      <circle cx="48" cy="48" r="44" stroke="currentColor" strokeWidth="2.25" strokeDasharray="118 3 74 2 61 4 14.5" />
      <circle cx="48" cy="48" r="39" stroke="currentColor" strokeWidth="0.9" strokeDasharray="60 2 101 3 79" opacity="0.8" />
      <path transform="translate(-218.3 20.5) scale(1.7)" d={wordmark.glass} fill="currentColor" fillRule="evenodd" />
      <text x="49.2" y="70.5" textAnchor="middle" fill="currentColor" fontSize="9" letterSpacing="2.4" className="font-sans">
        SORTED
      </text>
    </svg>
  );
}

// "Did you book it?" (spec 13.4): the booking button opens the venue's page in a new
// tab; when the guest comes back to the plan, ask, and mark the stop booked on a yes.
// Remembered for the tab, in case the phone reloads the page on the way back.
const askKey = "pmn-did-you-book";
const askForMs = 2 * 60 * 60_000;

function useDidYouBook(searchKey: string) {
  const { init } = usePlan();
  const pending = useRef<{ stop: Slot; slug: string } | null>(null);
  const [question, setQuestion] = useState<{ stop: Slot; venue: Venue } | null>(null);
  const venueFor = useCallback(
    (stop: Slot, slug: string) => init.stops.find((s) => s.stop === stop)?.options.find((v) => v.slug === slug) ?? null,
    [init.stops],
  );

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(askKey) ?? "null") as { key: string; stop: Slot; slug: string; at: number } | null;
      if (saved && saved.key === searchKey && Date.now() - saved.at < askForMs) {
        const venue = venueFor(saved.stop, saved.slug);
        if (venue) setQuestion({ stop: saved.stop, venue }); // eslint-disable-line react-hooks/set-state-in-effect
      }
    } catch {}
    const onBack = () => {
      if (document.visibilityState !== "visible" || !pending.current) return;
      const venue = venueFor(pending.current.stop, pending.current.slug);
      if (venue) setQuestion({ stop: pending.current.stop, venue });
      pending.current = null;
    };
    document.addEventListener("visibilitychange", onBack);
    return () => document.removeEventListener("visibilitychange", onBack);
  }, [searchKey, venueFor]);

  return {
    question,
    opened: (stop: Slot, venue: Venue) => {
      pending.current = { stop, slug: venue.slug };
      try {
        sessionStorage.setItem(askKey, JSON.stringify({ key: searchKey, stop, slug: venue.slug, at: Date.now() }));
      } catch {}
    },
    dismiss: () => {
      setQuestion(null);
      try {
        sessionStorage.removeItem(askKey);
      } catch {}
    },
  };
}

// The dotted line between two stops, with how they get there.
// "View the whole route" (spec 8.4): every stop, in order, as one set of directions in
// Google Maps. A plain link, so no API key and no cost. Google can't do Tube directions
// through a stop in the middle, so a Tube night of three stops lets Google pick the mode.
function routeUrl(venues: Venue[], legs: TimedStop["travel"][]): string {
  const place = (v: Venue) => `${v.name}, ${v.address || "London"}`;
  const modes = new Set(legs.flatMap((t) => (t ? [t.mode] : [])));
  const middle = venues.slice(1, -1);
  const travelmode = modes.has("cab")
    ? "driving"
    : modes.has("tube")
      ? middle.length === 0
        ? "transit"
        : null
      : "walking";
  const q = new URLSearchParams({ api: "1", origin: place(venues[0]), destination: place(venues[venues.length - 1]) });
  if (middle.length) q.set("waypoints", middle.map(place).join("|"));
  if (travelmode) q.set("travelmode", travelmode);
  return `https://www.google.com/maps/dir/?${q}`;
}

function RouteLink({
  chosen,
  timed,
  planKey,
}: {
  chosen: { venue: Venue | null }[];
  timed: (TimedStop | null)[];
  planKey: string;
}) {
  const venues = chosen.flatMap((c) => (c.venue ? [c.venue] : []));
  if (venues.length < 2) return null;
  const legs = timed.slice(1).map((t) => t?.travel);
  return (
    <a
      href={routeUrl(venues, legs)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => logEvent("route_open", planKey)}
      className="mt-6 inline-flex items-center gap-2 text-sm text-white underline underline-offset-4 hover:no-underline"
    >
      <RouteIcon />
      View the whole route on Google Maps
      <span aria-hidden>↗</span>
    </a>
  );
}

function RouteIcon() {
  return (
    <svg aria-hidden viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth={1.5}>
      <circle cx="4.5" cy="15.5" r="2" />
      <circle cx="15.5" cy="4.5" r="2" />
      <path d="M6.5 15.5h5a3 3 0 0 0 0-6h-3a3 3 0 0 1 0-6h5" strokeDasharray="2 2" />
    </svg>
  );
}

function TravelLink({ travel }: { travel: NonNullable<TimedStop["travel"]> }) {
  return (
    <div className="flex items-center gap-4 py-4 pl-2" aria-label="Travel">
      <span
        aria-hidden
        className={travel.mode === "walk" ? "h-12 border-l border-dashed border-white/40" : "h-12 w-px bg-white/60"}
      />
      <span className="text-sm text-ash">
        {travel.mode === "walk"
          ? `${travel.minutes} minute walk`
          : `About ${travel.minutes} minutes by ${travel.mode === "cab" ? "cab" : "Tube"}`}
      </span>
    </div>
  );
}

// All set (spec 13.3): Add to calendar (gold, filled) and Share, side by side. The
// calendar is the whole night as one event (spec 8.5); it remembers which version of the
// night was added, so after a change it becomes "Update calendar".
function AllSetActions() {
  const { init, chosen, timed, sharePath } = usePlan();
  const [open, setOpen] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const storeKey = `pmn-calendar:${init.searchKey}`;
  useEffect(() => {
    // Read after hydration: localStorage only exists in the browser.
    const stored = window.localStorage.getItem(storeKey);
    if (stored) setAdded(stored); // eslint-disable-line react-hooks/set-state-in-effect
  }, [storeKey]);

  // The share link pins the venues on show, so it names this exact night.
  const [path, query = ""] = sharePath.split("?");
  const needsUpdate = added !== null && added !== path;
  const stops: CalendarStop[] = chosen.flatMap((c, i) => {
    const t = timed[i];
    return c.venue && t ? [{ label: init.stops[i].label, venue: c.venue, arrive: t.arrive, leave: t.leave, untilLate: t.untilLate }] : [];
  });
  const event = () => nightEvent(init.answers.date, stops, new URL(sharePath, window.location.origin).href);

  function remember(provider: "apple" | "google" | "outlook") {
    logEvent("calendar_add", path.replace(/^\/plan\//, ""), { provider });
    window.localStorage.setItem(storeKey, path);
    setAdded(path);
    setOpen(false);
  }

  const option = "inline-flex min-h-11 items-center justify-center rounded-full border border-white/35 px-5 text-[0.9375rem] hover:border-white";
  const pill = "inline-flex min-h-12 items-center justify-center rounded-full px-5 text-[0.9375rem] tracking-wide transition-colors";
  return (
    <div className="mt-7">
      <div className="grid grid-cols-2 gap-3 sm:max-w-md">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className={`${pill} bg-gold text-black hover:bg-gold/85`}
        >
          {needsUpdate ? "Update calendar" : added ? "Added to calendar" : "Add to calendar"}
        </button>
        <PlanShareButton label="Share" className={`${pill} border border-white/35 text-white hover:border-white`} />
      </div>
      {open && (
        <div className="mt-5 motion-safe:animate-[drop-in_160ms_ease-out]">
          <div className="flex flex-wrap gap-2.5">
            <a href={`${path}/calendar.ics${query ? `?${query}` : ""}`} onClick={() => remember("apple")} className={option}>
              Apple Calendar
            </a>
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                window.open(googleCalendarUrl(event()), "_blank", "noopener");
                remember("google");
              }}
              className={option}
            >
              Google Calendar
            </a>
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                window.open(outlookCalendarUrl(event()), "_blank", "noopener");
                remember("outlook");
              }}
              className={option}
            >
              Outlook
            </a>
          </div>
          {needsUpdate && (
            <p className="mt-3 max-w-md text-sm text-ash">
              Apple Calendar replaces the event you added before. In Google or Outlook, delete the old one.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** "Join this night" (spec 9): a friend on a shared plan signs up and keeps the night. */
export function JoinNight({ href }: { href: string }) {
  const { init } = usePlan();
  return (
    <Link href={href} onClick={() => logEvent("join_tap", init.planKey)} className={button.light}>
      Join this night
    </Link>
  );
}

/** At the bottom of a shared plan: the friend's way into planning their own. */
export function PlanYourOwn() {
  return (
    <aside className="mt-16 rounded-2xl border border-line p-6 sm:p-8">
      <p className="text-xs tracking-[0.3em] text-ash">PLAN MY NIGHTS</p>
      <h2 className="mt-3 font-display text-2xl font-light">Plan your own night</h2>
      <p className="mt-2 max-w-md text-ash">Tell us where, when and who&apos;s coming. Your plan&apos;s ready in a minute.</p>
      <Link href="/plan" className={`${button.light} mt-6`}>
        Plan your own night
      </Link>
    </aside>
  );
}
