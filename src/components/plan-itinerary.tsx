"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { setBooked, sharePathFor } from "@/app/plan/actions";
import { BottomSheet } from "@/components/bottom-sheet";
import { CopyLinkButton } from "@/components/copy-link-button";
import { HeartButton } from "@/components/heart-button";
import { OutboundLink } from "@/components/outbound-link";
import { AskAiButton, chatSuggestions } from "@/components/plan-ask";
import { askChat } from "@/components/plan-chat";
import { SavePlan } from "@/components/save-plan";
import { DoneLabel, StopCard, SwapTiles } from "@/components/stop-card";
import { button } from "@/components/ui";
import { VenueSheet, type SheetVenue } from "@/components/venue-sheet";
import { stopBooking } from "@/lib/booking/links";
import { logEvent } from "@/lib/events";
import { clock, friendlyTime, longDate, nightTotalLine, weekdayNames, weekdayOf } from "@/lib/format";
import { encodeAnswers, impliedTags, stopLabel, wantedTags, type Answers, type Stop } from "@/lib/plan/answers";
import { publishPlan, takeUpdate } from "@/lib/plan/handoff";
import { browserSupabase } from "@/lib/supabase/client";
import { hasLiveMusic, liveMusicStop, retime, type TimedStop } from "@/lib/plan/build";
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
// booking page and says so ("Did you book it?").

export type StopData = {
  stop: Stop;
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
  chat: boolean; // the AI chat is on for this guest (signed in, and an API key set)
};

/** Where a stop stands (spec 13.4): sorted means booked, or a walk-in with no booking link. */
export type StopStatus = "to-book" | "booked" | "walk-in";

const settleMs = 600;

type PlanState = {
  init: PlanInit;
  selected: Record<string, number>;
  select: (stop: Stop, i: number) => void;
  chosen: { stop: Stop; venue: Venue | null }[];
  timed: (TimedStop | null)[];
  key: string; // the plan's key once the guest has settled on their choice
  answers: Answers; // with the chosen venues pinned
  saved: { key: string; answers: Answers }; // for My nights: the venues pinned from the start
  sharePath: string;
  isFavourite: (slug: string) => boolean;
  toggleFavourite: (slug: string) => void;
  favouriteFailed: boolean;
  booked: Set<string>; // venue slugs marked as booked for this night
  markBooked: (stop: Stop, venue: Venue, booked: boolean) => Promise<boolean>;
  statusOf: (venue: Venue | null) => StopStatus | null;
  sorted: number; // stops booked or walk-in
  filled: number; // stops with a venue
  allSet: boolean;
  setTime: (stop: Stop, hhmm: string) => void; // a booking moved to another time (spec 13.6)
};

const PlanContext = createContext<PlanState | null>(null);

function usePlan(): PlanState {
  const ctx = useContext(PlanContext);
  if (!ctx) throw new Error("usePlan() outside <PlanStateProvider>");
  return ctx;
}

export function PlanStateProvider({ init, children }: { init: PlanInit; children: ReactNode }) {
  const [selected, setSelected] = useState<Record<string, number>>({});
  const select = useCallback((stop: Stop, i: number) => setSelected((s) => (s[stop] === i ? s : { ...s, [stop]: i })), []);

  const chosen = useMemo(
    () => init.stops.map((s) => ({ stop: s.stop, venue: s.options[selected[s.stop] ?? 0] ?? null })),
    [init.stops, selected],
  );
  const [times, setTimes] = useState(init.answers.times);
  const setTime = useCallback((stop: Stop, hhmm: string) => setTimes((t) => ({ ...t, [stop]: hhmm })), []);
  const timedAnswers = useMemo(() => ({ ...init.answers, times }), [init.answers, times]);
  const timed = useMemo(() => retime(timedAnswers, chosen, init.weekday), [timedAnswers, chosen, init.weekday]);

  // The chosen venues pinned in the answers, so the link shows this exact night.
  const pinned = useMemo<Answers>(
    () => ({
      ...timedAnswers,
      swaps: Object.fromEntries(chosen.filter((c) => c.venue).map((c) => [c.stop, c.venue!.slug])),
    }),
    [timedAnswers, chosen],
  );
  const pinnedKey = useMemo(() => encodeAnswers(pinned), [pinned]);
  // What's saved to My nights always names the venues, so the card there and the plan
  // show the same night whatever changes in our data or Claude's picks later.
  const [opened] = useState(() => ({ key: pinnedKey, answers: pinned }));

  // Nothing changes until the guest has swapped or moved a time; after that, wait for them to settle.
  const swiped = Object.keys(selected).length > 0 || times !== init.answers.times;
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
  const markBooked = useCallback(
    async (stop: Stop, venue: Venue, on: boolean) => {
      const flip = (prev: Set<string>, add: boolean) => {
        const next = new Set(prev);
        if (add) next.add(venue.slug);
        else next.delete(venue.slug);
        return next;
      };
      setBookedVenues((prev) => flip(prev, on));
      const input = { venueSlug: venue.slug, nightDate: init.answers.date, stop, partySize: init.answers.partySize, planKey: key };
      const ok = await setBooked(input, on).catch(() => false);
      if (!ok) setBookedVenues((prev) => flip(prev, !on));
      return ok;
    },
    [init.answers.date, init.answers.partySize, key],
  );

  const statusOf = useCallback(
    (venue: Venue | null): StopStatus | null =>
      !venue ? null : booked.has(venue.slug) ? "booked" : stopBooking(venue) ? "to-book" : "walk-in",
    [booked],
  );
  const filled = chosen.filter((c) => c.venue).length;
  const sorted = chosen.filter((c) => c.venue && statusOf(c.venue) !== "to-book").length;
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
    markBooked,
    statusOf,
    sorted,
    filled,
    allSet,
    setTime,
  };
  return <PlanContext.Provider value={value}>{children}</PlanContext.Provider>;
}

/** "Share", always for the night as the guest has it now. */
export function PlanShareButton({ className, label }: { className?: string; label?: string }) {
  return <CopyLinkButton path={usePlan().sharePath} className={className} label={label} />;
}

/** Keeps the night in the guest's account as they change it. */
export function PlanSaver() {
  const { saved, init } = usePlan();
  return <SavePlan planKey={saved.key} searchKey={init.searchKey} answers={saved.answers} />;
}

/**
 * The whole plan (spec 13.3): the heading and progress, one card per stop with the
 * travel between, then the route link and "Ask AI to change your night". `blurb` is the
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
  const [swapping, setSwapping] = useState<Stop | null>(null);
  const [modifying, setModifying] = useState<Stop | null>(null);
  const tags = useMemo(() => [...wantedTags(init.answers), ...impliedTags(init.answers)], [init.answers]);
  const asking = useDidYouBook(init.searchKey);

  // Just changed through the chat (spec 12.8): the chat has closed, so point at what
  // changed. The highlight and the chat's reply fade out by themselves.
  const [changed, setChanged] = useState<{ stops: Stop[]; reply?: string } | null>(null);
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
  const loginHref = `/login?next=${encodeURIComponent(`/plan/${key}`)}`;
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
  const swapHref = (stop: Stop, slug: string) =>
    `/plan/${encodeAnswers({ ...plan.answers, swaps: { ...plan.answers.swaps, [stop]: slug } })}`;
  const indexOf = (stop: Stop, slug: string) => init.stops.find((s) => s.stop === stop)?.options.findIndex((v) => v.slug === slug) ?? -1;
  const bookedText = (stop: Stop, t: TimedStop | null) =>
    stop === "club"
      ? `Booked · tickets for ${init.answers.partySize}`
      : `Booked · table for ${init.answers.partySize}${t ? ` at ${friendlyTime(clock(t.arrive))}` : ""}`;
  const walkInText = "Walk-in · no booking needed";
  const openSheet = (stop: Stop, venue: Venue, reason?: string) => {
    const status = plan.statusOf(venue);
    const t = timed[init.stops.findIndex((s) => s.stop === stop)];
    setSheet({
      venue,
      reason,
      status:
        status === "booked" && chosen.some((c) => c.venue?.slug === venue.slug)
          ? { kind: "booked", text: bookedText(stop, t) }
          : status === "walk-in"
            ? { kind: "walk-in", text: walkInText }
            : null,
      arrive: t?.arrive,
      onBook: () => asking.opened(stop, venue),
    });
  };

  const gold = allSet ? "text-gold" : "";
  return (
    <>
      {/* 1–5: date, heading, blurb, saved, progress (spec 13.3). */}
      <header className="pt-10 sm:pt-16">
        {allSet && <GoldGlass />}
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
        {allSet ? <AllSetActions /> : filled.length > 0 && <Progress />}
      </header>

      {/* 6: one card per stop, in time order, with the travel between. */}
      <ol className="mt-12">
        {init.stops.map((s, i) => {
          const t = timed[i];
          const venue = chosen[i].venue;
          const index = selected[s.stop] ?? 0;
          const status = plan.statusOf(venue);
          const highlighted = changed?.stops.includes(s.stop) ?? false;
          const others = venue ? s.options.filter((v) => v.slug !== venue.slug).slice(0, 2) : [];
          const swapLabel = `Swap ${stopLabel[s.stop].toLowerCase()}`;
          const swap =
            others.length > 0 ? (
              <button type="button" onClick={() => setSwapping(s.stop)} className="text-sm text-white/80 transition-colors hover:text-white">
                {swapLabel} <span aria-hidden>→</span>
              </button>
            ) : (
              <span />
            );
          const booking = venue ? stopBooking(venue, t ? { date: init.answers.date, arrive: t.arrive, partySize: init.answers.partySize } : undefined) : null;
          return (
            <li key={s.stop}>
              {t?.travel && <TravelLink travel={t.travel} />}
              <section id={`stop-${s.stop}`} aria-label={stopLabel[s.stop]} className="relative scroll-mt-24 pb-2">
                {highlighted && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -inset-x-3 -top-3 bottom-0 animate-[pmn-highlight_4.5s_ease-out_forwards] rounded-3xl sm:-inset-x-5"
                  />
                )}
                <header className="mb-3 flex items-baseline justify-between gap-4">
                  <p className="flex flex-wrap items-baseline gap-x-3">
                    <span className="text-xl font-light">
                      {stopLabel[s.stop]}
                      {t && ` at ${friendlyTime(clock(t.arrive))}`}
                    </span>
                    {highlighted && (
                      <span className="animate-[pmn-toast_4.5s_ease-out_forwards] text-xs tracking-[0.25em] text-white">UPDATED</span>
                    )}
                  </p>
                  {t && <span className="shrink-0 text-sm text-ash">until {t.untilLate ? "late" : friendlyTime(clock(t.leave))}</span>}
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
                    Nothing we&apos;ve checked fits this slot yet.{" "}
                    <Link href={editHref} className="text-white underline underline-offset-4">
                      Try another area or budget
                    </Link>
                    .
                  </p>
                ) : swapping === s.stop && status !== "booked" ? (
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
                    heart={(v) => heart(v)}
                  />
                ) : (
                  <StopCard
                    venue={venue}
                    reason={s.reasons[venue.slug]}
                    done={status !== "to-book"}
                    onOpen={() => openSheet(s.stop, venue, s.reasons[venue.slug])}
                    heart={heart(venue)}
                    footer={
                      status === "booked" ? (
                        <>
                          <DoneLabel>{bookedText(s.stop, t)}</DoneLabel>
                          <button
                            type="button"
                            onClick={() => setModifying(s.stop)}
                            className="text-sm text-white/80 transition-colors hover:text-white"
                          >
                            Modify booking
                          </button>
                        </>
                      ) : status === "walk-in" || !booking ? (
                        <>
                          <DoneLabel>{walkInText}</DoneLabel>
                          {swap}
                        </>
                      ) : (
                        <>
                          <span className="flex flex-wrap items-center gap-4">
                            <button
                              type="button"
                              onClick={() => openSheet(s.stop, venue, s.reasons[venue.slug])}
                              className="text-sm text-white underline underline-offset-4 hover:no-underline"
                            >
                              View details
                            </button>
                            <OutboundLink
                              href={booking.href}
                              onOpen={() => asking.opened(s.stop, venue)}
                              className="inline-flex min-h-10 items-center rounded-full bg-white px-5 text-sm text-black transition-colors hover:bg-stone"
                              click={{
                                venueSlug: venue.slug,
                                kind: booking.kind,
                                platform: booking.platform,
                                source: "plan",
                                stop: s.stop,
                                nightDate: init.answers.date,
                                partySize: init.answers.partySize,
                                planKey: key,
                              }}
                            >
                              {booking.card}
                              <span className="sr-only"> at {venue.name} (opens in a new tab)</span>
                            </OutboundLink>
                          </span>
                          {swap}
                        </>
                      )
                    }
                  />
                )}
                {venue && t && !t.fits && (
                  <p className="mt-3 text-sm text-danger">{venue.name} isn&apos;t open long enough at this time. Swap it for another.</p>
                )}
                {venue && s.stop === "club" && <p className="mt-3 text-sm text-ash">Music can vary by night.</p>}
                {venue && s.stop === liveMusicStop(init.answers) && hasLiveMusic(venue) && (
                  <p className="mt-3 text-sm text-ash">Known for live music. Check who&apos;s on that night before you go.</p>
                )}
              </section>
            </li>
          );
        })}
      </ol>

      {/* 7–9: the line, the route, the chat. */}
      {!allSet && filled.length > 0 && <p className="mt-8 text-ash">Book the remaining stops and your night is set.</p>}
      <RouteLink chosen={chosen} timed={timed} planKey={key} />
      {init.chat && (
        <div className="mt-10">
          <AskAiButton suggestions={chatSuggestions(init.answers, chosen.flatMap((c) => (c.venue ? [c.venue] : [])))} />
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
      {asking.question && !sheet && (
        <DidYouBook
          venue={asking.question.venue}
          text={bookedText(asking.question.stop, timed[init.stops.findIndex((s) => s.stop === asking.question!.stop)])}
          signedIn={init.signedIn}
          loginHref={loginHref}
          onYes={() => plan.markBooked(asking.question!.stop, asking.question!.venue, true)}
          onClose={asking.dismiss}
        />
      )}
      {modifying &&
        (() => {
          const i = init.stops.findIndex((s) => s.stop === modifying);
          const venue = chosen[i]?.venue;
          const t = timed[i];
          if (!venue || !t) return null;
          return (
            <ModifyBooking
              stop={modifying}
              venue={venue}
              arrive={t.arrive}
              chat={init.chat}
              onTime={(hhmm) => {
                plan.setTime(modifying, hhmm);
                setModifying(null);
              }}
              onCancelled={async () => {
                setModifying(null);
                await plan.markBooked(modifying, venue, false);
                setSwapping(modifying);
                requestAnimationFrame(() => document.getElementById(`stop-${modifying}`)?.scrollIntoView({ block: "start" }));
              }}
              onClose={() => setModifying(null)}
            />
          );
        })()}
      {changed?.reply && (
        <p
          role="status"
          className="pointer-events-none fixed inset-x-4 bottom-[calc(var(--bottom-nav)+1rem)] z-[55] mx-auto max-w-sm animate-[pmn-toast_5s_ease-out_forwards] rounded-full bg-white px-5 py-3 text-center text-sm text-black opacity-0 shadow-[0_8px_30px_rgba(0,0,0,0.5)] sm:bottom-8"
        >
          {changed.reply}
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
  const { chosen, statusOf, sorted, filled } = usePlan();
  return (
    <div className="mt-8">
      <p className="text-sm text-white/85">
        {sorted} of {filled} sorted
      </p>
      <div className="mt-2.5 flex gap-1.5" aria-hidden>
        {chosen
          .filter((c) => c.venue)
          .map((c) => (
            <span
              key={c.stop}
              className={`h-1 flex-1 rounded-full transition-colors duration-500 ${statusOf(c.venue) === "to-book" ? "bg-white/15" : "bg-gold"}`}
            />
          ))}
      </div>
    </div>
  );
}

/** The All set icon: a cocktail glass, in gold. */
function GoldGlass() {
  return (
    <svg viewBox="0 0 120 150" aria-hidden className="w-9 text-gold motion-safe:animate-[pmn-pop_420ms_ease-out]" fill="none">
      <path d="M12.5 16.5 H107.5 L60 71.5 Z" fill="currentColor" opacity="0.35" />
      <path d="M8 14 H112 L60 75 Z" stroke="currentColor" strokeWidth="5" strokeLinejoin="round" />
      <path d="M60 75 V134" stroke="currentColor" strokeWidth="5" />
      <path d="M36 137 Q60 131 84 137" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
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
  const pending = useRef<{ stop: Stop; slug: string } | null>(null);
  const [question, setQuestion] = useState<{ stop: Stop; venue: Venue } | null>(null);
  const venueFor = useCallback(
    (stop: Stop, slug: string) => init.stops.find((s) => s.stop === stop)?.options.find((v) => v.slug === slug) ?? null,
    [init.stops],
  );

  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(askKey) ?? "null") as { key: string; stop: Stop; slug: string; at: number } | null;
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
    opened: (stop: Stop, venue: Venue) => {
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

function DidYouBook({
  venue,
  text,
  signedIn,
  loginHref,
  onYes,
  onClose,
}: {
  venue: Venue;
  text: string;
  signedIn: boolean;
  loginHref: string;
  onYes: () => Promise<boolean>;
  onClose: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function yes() {
    setSaving(true);
    setFailed(false);
    const ok = await onYes();
    setSaving(false);
    if (ok) onClose();
    else setFailed(true);
  }
  return (
    <BottomSheet label={`Did you book ${venue.name}?`} onClose={onClose}>
      <h2 className="pr-10 text-2xl font-light">Did you book {venue.name}?</h2>
      <p className="mt-2 text-ash">We&apos;ll mark it on your plan: {text.replace(/^Booked · /, "")}.</p>
      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {signedIn ? (
          <button type="button" onClick={yes} disabled={saving} className={button.light}>
            {saving ? "Saving…" : "Yes, it's booked"}
          </button>
        ) : (
          <Link href={loginHref} className={button.light}>
            Sign in to mark it booked
          </Link>
        )}
        <button type="button" onClick={onClose} className={button.ghost}>
          Not yet
        </button>
      </div>
      {failed && (
        <p role="alert" className="mt-3 text-sm text-danger">
          Didn&apos;t save. Try again.
        </p>
      )}
    </BottomSheet>
  );
}

/**
 * Modify booking (spec 13.6): changes are made with the venue; here the guest tells us
 * the new time (quick buttons around the booked time, or a message to the AI), or that
 * they cancelled, which unbooks the stop and opens its swap tiles.
 */
function ModifyBooking({
  stop,
  venue,
  arrive,
  chat,
  onTime,
  onCancelled,
  onClose,
}: {
  stop: Stop;
  venue: Venue;
  arrive: number;
  chat: boolean;
  onTime: (hhmm: string) => void;
  onCancelled: () => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState("");
  const options = [-60, -30, 30, 60].map((d) => arrive + d).filter((m) => m >= 15 * 60);
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    onClose();
    askChat({ text: `I've changed my ${stopLabel[stop].toLowerCase()} booking at ${venue.name}: ${text}` });
  }
  return (
    <BottomSheet label={`Modify booking at ${venue.name}`} onClose={onClose}>
      <p className="text-xs tracking-[0.25em] text-ash">MODIFY BOOKING</p>
      <p className="mt-3 pr-8 text-[1.0625rem] leading-relaxed font-light text-white/90">
        Booking changes are made with {venue.name} directly. Once you have changed it with them, tell me the new time and I will update
        your plan.
      </p>
      <p className="mt-6 text-sm text-ash">Booked for {friendlyTime(clock(arrive))}. New time:</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {options.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => onTime(clock(m))}
            className="inline-flex min-h-11 items-center rounded-full border border-white/35 px-5 text-[0.9375rem] hover:border-white"
          >
            {friendlyTime(clock(m))}
          </button>
        ))}
      </div>
      {chat && (
        <form onSubmit={onSubmit} className="mt-5">
          <div className="flex items-center gap-2 rounded-full border border-white/25 bg-black/40 py-1.5 pr-1.5 pl-5 focus-within:border-white/60">
            <label htmlFor="modify-booking" className="sr-only">
              Tell us what changed
            </label>
            <input
              id="modify-booking"
              value={draft}
              maxLength={500}
              autoComplete="off"
              onChange={(e) => setDraft(e.target.value)}
              placeholder="e.g. moved to 9.15pm"
              className="min-w-0 flex-1 border-0 bg-transparent py-2 text-white placeholder:text-ash focus:outline-none"
            />
            <button type="submit" className="shrink-0 rounded-full bg-white px-4 py-2 text-sm text-black hover:bg-stone">
              Send
            </button>
          </div>
        </form>
      )}
      <button type="button" onClick={onCancelled} className="mt-6 text-sm text-white underline underline-offset-4 hover:no-underline">
        I cancelled it, pick somewhere else
      </button>
    </BottomSheet>
  );
}

// The dotted line between two stops, with how they get there.
// "View the whole route" (spec 8.4): every stop, in order, as one set of directions in
// Google Maps. A plain link, so no API key and no cost. Google can't do Tube directions
// through a stop in the middle, so a Tube night of three stops lets Google pick the mode.
function routeUrl(venues: Venue[], legs: TimedStop["travel"][]): string {
  const place = (v: Venue) => `${v.name}, ${v.address}`;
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
    return c.venue && t ? [{ stop: c.stop, venue: c.venue, arrive: t.arrive, leave: t.leave, untilLate: t.untilLate }] : [];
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
      <h2 className="mt-3 text-2xl font-light">Plan your own night</h2>
      <p className="mt-2 max-w-md text-ash">Seven quick taps: where, when, who and the mood. We&apos;ll put the night together, in order.</p>
      <Link href="/plan" className={`${button.light} mt-6`}>
        Plan your own night
      </Link>
    </aside>
  );
}
