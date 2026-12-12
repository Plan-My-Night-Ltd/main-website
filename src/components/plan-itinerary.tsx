"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { confirmNight, setBooked, sharePathFor } from "@/app/plan/actions";
import { BookedToggle } from "@/components/booked-toggle";
import { CopyLinkButton } from "@/components/copy-link-button";
import { HeartButton } from "@/components/heart-button";
import { OutboundLink } from "@/components/outbound-link";
import { chatSuggestions, PlanAsk } from "@/components/plan-ask";
import { SavePlan } from "@/components/save-plan";
import { LockedStop, StopRow } from "@/components/stop-row";
import { button } from "@/components/ui";
import { VenueSheet, type SheetVenue } from "@/components/venue-sheet";
import { bookingFact, bookingTarget } from "@/lib/booking/links";
import { logEvent } from "@/lib/events";
import { clock, friendlyTime, longDate, nightTotalLine } from "@/lib/format";
import { encodeAnswers, impliedTags, stopLabel, wantedTags, type Answers, type Stop } from "@/lib/plan/answers";
import { publishPlan, takeUpdate } from "@/lib/plan/handoff";
import { browserSupabase } from "@/lib/supabase/client";
import { retime, type ExtraCard, type TimedStop } from "@/lib/plan/build";
import { googleCalendarUrl, nightEvent, outlookCalendarUrl, type CalendarStop } from "@/lib/plan/calendar";
import type { Venue } from "@/lib/types";

// The plan page's itinerary (spec 8.2): each stop a row of swipeable tiles. Whichever
// tile is showing is that stop in the plan, and the times, travel and total follow it
// straight away, worked out here in the browser. Once the guest stops swiping, the
// address, share link and saved plan catch up with what they chose.
//
// Booking and confirming (spec 12.6): a stop marked as booked locks to its venue. The
// button at the end is "Confirm my night", which checks for stops not booked yet, and
// then the confirmed view, where Add to calendar is the main button.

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
  extra?: ExtraCard;
  booked: string[];
  favourites: string[]; // venue slugs the guest has hearted
  signedIn: boolean;
  chat: boolean; // the AI chat is on for this guest (signed in, and an API key set)
  canConfirm: boolean; // signed in, and not the admin looking at someone's plan
  confirmed: boolean; // this exact plan was confirmed
};

const settleMs = 600;

type PlanState = {
  init: PlanInit;
  selected: Record<string, number>;
  select: (stop: Stop, i: number) => void;
  chosen: { stop: Stop; venue: Venue | null }[];
  timed: (TimedStop | null)[];
  key: string; // the plan's key once the guest has settled on their choice
  answers: Answers; // with the chosen venues pinned
  sharePath: string;
  isFavourite: (slug: string) => boolean;
  toggleFavourite: (slug: string) => void;
  favouriteFailed: boolean;
  booked: Set<string>; // venue slugs marked as booked for this night
  markBooked: (stop: Stop, venue: Venue, booked: boolean) => Promise<boolean>;
  confirmed: boolean;
  setConfirmed: (confirmed: boolean) => void;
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
  const timed = useMemo(() => retime(init.answers, chosen, init.weekday), [init.answers, chosen, init.weekday]);

  // The chosen venues pinned in the answers, so the link shows this exact night.
  const pinned = useMemo<Answers>(
    () => ({
      ...init.answers,
      swaps: Object.fromEntries(chosen.filter((c) => c.venue).map((c) => [c.stop, c.venue!.slug])),
    }),
    [init.answers, chosen],
  );
  const pinnedKey = useMemo(() => encodeAnswers(pinned), [pinned]);

  // Nothing changes until the guest has swiped; after that, wait for them to settle.
  const swiped = Object.keys(selected).length > 0;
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
  const [confirmed, setConfirmed] = useState(init.confirmed);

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
    sharePath,
    isFavourite,
    toggleFavourite,
    favouriteFailed,
    booked,
    markBooked,
    confirmed,
    setConfirmed,
  };
  return <PlanContext.Provider value={value}>{children}</PlanContext.Provider>;
}

/** "Share this plan", always for the night as the guest has it now. */
export function PlanShareButton() {
  return <CopyLinkButton path={usePlan().sharePath} />;
}

/** Keeps the night in the guest's account as they change it. */
export function PlanSaver() {
  const { key, init, answers } = usePlan();
  return <SavePlan planKey={key} searchKey={init.searchKey} answers={answers} />;
}

export function PlanItinerary() {
  const plan = usePlan();
  const { init, chosen, timed, selected, select, key } = plan;
  const [sheet, setSheet] = useState<SheetVenue | null>(null);
  const closeSheet = useCallback(() => setSheet(null), []);
  const tags = useMemo(() => [...wantedTags(init.answers), ...impliedTags(init.answers)], [init.answers]);
  const { booked, confirmed } = plan;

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
  const last = filled[filled.length - 1];
  const editHref = `/plan?edit=${init.planKey}`;
  const loginHref = `/login?next=${encodeURIComponent(`/plan/${key}`)}`;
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

  // Picks a venue for a stop: by swiping to it when it's one of the tiles, otherwise by
  // re-planning around it (e.g. a rooftop over budget the tiles don't include).
  const indexOf = (stop: Stop, slug: string) => init.stops.find((s) => s.stop === stop)?.options.findIndex((v) => v.slug === slug) ?? -1;

  return (
    <>
      {filled.length > 0 && (
        <p className="text-sm text-ash">
          {filled.length} {filled.length === 1 ? "stop" : "stops"} · {friendlyTime(clock(filled[0].arrive))} until{" "}
          {last.untilLate ? "late" : friendlyTime(clock(last.leave))}
          {confirmed && <span className="text-white"> · Confirmed</span>}
          {total && (
            <>
              {" · "}
              <span className="text-white" aria-live="polite">
                {total}
              </span>
            </>
          )}
        </p>
      )}
      <RouteLink chosen={chosen} timed={timed} planKey={key} />
      <div className="mb-10" />

      <ol>
        {init.stops.map((s, i) => {
          const t = timed[i];
          const venue = chosen[i].venue;
          const index = selected[s.stop] ?? 0;
          const isBooked = venue ? booked.has(venue.slug) : false;
          const locked = isBooked || confirmed; // no swiping (spec 12.6)
          const highlighted = changed?.stops.includes(s.stop) ?? false;
          return (
            <li key={s.stop}>
              {t?.travel && <TravelLink travel={t.travel} />}
              <section id={`stop-${s.stop}`} aria-label={stopLabel[s.stop]} className="relative scroll-mt-24 pb-4">
                {highlighted && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -inset-x-3 -top-3 bottom-1 animate-[pmn-highlight_4.5s_ease-out_forwards] rounded-3xl sm:-inset-x-5"
                  />
                )}
                <header className="mb-4">
                  {t ? (
                    <p className="flex flex-wrap items-baseline gap-x-3">
                      <time className="text-2xl font-light tabular-nums">{friendlyTime(clock(t.arrive))}</time>
                      <span className="text-ash">
                        {stopLabel[s.stop]} until {t.untilLate ? "late" : friendlyTime(clock(t.leave))}
                      </span>
                      {highlighted && (
                        <span className="animate-[pmn-toast_4.5s_ease-out_forwards] text-xs tracking-[0.25em] text-white">UPDATED</span>
                      )}
                    </p>
                  ) : (
                    <p className="text-ash">{stopLabel[s.stop]}</p>
                  )}
                </header>

                {s.note && index === 0 && !locked && (
                  <div className="mb-5 rounded-2xl border border-line bg-white/[0.03] px-5 py-4">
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

                {venue ? (
                  <>
                    {locked ? (
                      <LockedStop
                        venue={venue}
                        booked={isBooked}
                        reason={s.reasons[venue.slug]}
                        onOpen={() => setSheet({ venue, reason: s.reasons[venue.slug] })}
                        extra={heart(venue)}
                      />
                    ) : (
                      <StopRow
                        label={`Swap ${stopLabel[s.stop].toLowerCase()}`}
                        options={s.options}
                        index={index}
                        onIndex={(n) => select(s.stop, n)}
                        onOpen={(v) => setSheet({ venue: v, reason: s.reasons[v.slug] })}
                        reasons={s.reasons}
                        tileExtra={(v) => heart(v)}
                      />
                    )}
                    {t && !t.fits && (
                      <p className="mt-3 text-sm text-danger">
                        {venue.name} isn&apos;t open long enough at this time. Swipe for another.
                      </p>
                    )}
                    {s.stop === "club" && init.answers.music !== "any" && (
                      <p className="mt-3 text-sm text-ash">Music can vary by night.</p>
                    )}
                    {/* These follow whichever tile is showing. */}
                    <div className="mt-5 flex flex-wrap items-center gap-3">
                      {!isBooked && <BookingLink venue={venue} stop={s.stop} planKey={key} answers={init.answers} />}
                      <BookedToggle
                        key={venue.slug}
                        booked={isBooked}
                        onChange={(on) => plan.markBooked(s.stop, venue, on)}
                        signedIn={init.signedIn}
                        loginHref={loginHref}
                        canUndo={!confirmed}
                      />
                    </div>
                  </>
                ) : (
                  <p className="max-w-md text-ash">
                    Nothing we&apos;ve checked fits this slot yet.{" "}
                    <Link href={editHref} className="text-white underline underline-offset-4">
                      Try another area or budget
                    </Link>
                    .
                  </p>
                )}
              </section>
            </li>
          );
        })}
      </ol>

      {init.extra && <ExtraCardView extra={init.extra} indexOf={indexOf} swapHref={swapHref} />}

      {filled.length > 0 && <NightEnd />}

      {init.chat && !confirmed && (
        <div className="mt-12">
          <PlanAsk suggestions={chatSuggestions(init.answers, chosen.flatMap((c) => (c.venue ? [c.venue] : [])))} />
        </div>
      )}

      <VenueSheet
        open={sheet}
        onClose={closeSheet}
        weekday={init.weekday}
        wantedTags={tags}
        click={{ source: "plan", nightDate: init.answers.date, partySize: init.answers.partySize, planKey: key }}
        heart={(v) => heart(v, "lg")}
      />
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
      className="mt-4 inline-flex items-center gap-2 text-sm text-white underline underline-offset-4 hover:no-underline"
    >
      <RouteIcon />
      View the whole route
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

// Booking goes straight to the venue. Each tap is counted for the Control Center.
function BookingLink({ venue, answers, stop, planKey }: { venue: Venue; answers: Answers; stop: Stop; planKey: string }) {
  const target = bookingTarget(venue);
  return (
    <OutboundLink
      href={target.href}
      className={target.kind === "maps" ? button.ghost : button.light}
      click={{
        venueSlug: venue.slug,
        kind: target.kind,
        platform: target.platform,
        source: "plan",
        stop,
        nightDate: answers.date,
        partySize: answers.partySize,
        planKey,
      }}
    >
      {target.label}
      <span className="sr-only"> for {venue.name} (opens in a new tab)</span>
    </OutboundLink>
  );
}

// The one optional card at the end of the night: a step up, or a way to save. Shown
// while the stop it's about is still on our pick.
function ExtraCardView({
  extra,
  indexOf,
  swapHref,
}: {
  extra: ExtraCard;
  indexOf: (stop: Stop, slug: string) => number;
  swapHref: (stop: Stop, slug: string) => string;
}) {
  const { chosen, selected, select, init, key, booked, confirmed } = usePlan();
  const current = chosen.find((c) => c.stop === extra.stop)?.venue;
  const locked = confirmed || (current ? booked.has(current.slug) : false);
  const showing = Boolean(current) && (selected[extra.stop] ?? 0) === 0 && !locked;
  useEffect(() => {
    if (showing) logEvent("card_shown", init.planKey, { card: extra.kind });
  }, [showing, init.planKey, extra.kind]);
  if (!current || !showing) return null;
  const tapped = () => logEvent("card_tap", key, { card: extra.kind });
  const sameVenue = current.slug === extra.venue.slug;
  const i = indexOf(extra.stop, extra.venue.slug);
  return (
    <aside className="mt-10 mb-12 max-w-xl rounded-2xl border border-line p-6 sm:p-8">
      <p className="text-xs tracking-[0.3em] text-ash">{extra.kind === "upgrade" ? "MAKE IT BIGGER" : "SAVE A LITTLE"}</p>
      <p className="mt-3 text-lg font-light">{extra.line}</p>
      <div className="mt-5 flex flex-wrap gap-3">
        {sameVenue ? (
          <BookingLink venue={extra.venue} stop={extra.stop} planKey={key} answers={init.answers} />
        ) : i >= 0 ? (
          <button
            type="button"
            onClick={() => {
              tapped();
              select(extra.stop, i);
            }}
            className={button.ghost}
          >
            Swap it in
          </button>
        ) : (
          <Link href={swapHref(extra.stop, extra.venue.slug)} scroll={false} onClick={tapped} className={button.ghost}>
            Swap it in
          </Link>
        )}
      </div>
    </aside>
  );
}

// The end of the plan. Signed in: "Confirm my night", then the confirmed view (spec
// 12.6). A friend on a shared link without an account gets Add to calendar as before.
function NightEnd() {
  const { init, confirmed } = usePlan();
  if (!init.canConfirm) {
    return (
      <div className="mt-12 border-t border-line pt-10">
        <AddToCalendar note="Don't forget to book your tables first." />
      </div>
    );
  }
  return confirmed ? <ConfirmedNight /> : <ConfirmNight />;
}

/** Stops still to book: not marked as booked, and not a walk-in-only place. */
function useUnbooked(): { stop: Stop; venue: Venue }[] {
  const { chosen, booked } = usePlan();
  return chosen.flatMap((c) =>
    c.venue && !booked.has(c.venue.slug) && bookingFact(c.venue) !== "Walk-ins only" ? [{ stop: c.stop, venue: c.venue }] : [],
  );
}

function ConfirmNight() {
  const plan = usePlan();
  const unbooked = useUnbooked();
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const loginHref = `/login?next=${encodeURIComponent(`/plan/${plan.key}`)}`;

  async function confirm() {
    setSaving(true);
    setFailed(false);
    const ok = await confirmNight(plan.key, true).catch(() => false);
    setSaving(false);
    if (ok) plan.setConfirmed(true);
    else setFailed(true);
  }

  const showCheck = checking && unbooked.length > 0;
  return (
    <div className="mt-12 border-t border-line pt-10">
      {showCheck ? (
        <div
          role="group"
          aria-labelledby="unbooked-title"
          className="rounded-3xl border border-white/30 p-5 motion-safe:animate-[drop-in_160ms_ease-out] sm:p-7"
        >
          <h2 id="unbooked-title" className="text-xl font-light">
            {unbooked.length === 1 ? "One stop isn't booked yet" : `${unbooked.length} stops aren't booked yet`}
          </h2>
          <p className="mt-2 text-sm text-ash">
            Book {unbooked.length === 1 ? "it" : "them"} first so you don&apos;t lose the table, then mark{" "}
            {unbooked.length === 1 ? "it" : "them"} as booked. Or confirm the night as it is.
          </p>
          <ul className="mt-5 divide-y divide-line border-y border-line">
            {unbooked.map(({ stop, venue }) => (
              <li key={stop} className="py-4">
                <p className="text-sm text-ash">{stopLabel[stop]}</p>
                <p className="text-lg font-light">{venue.name}</p>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <BookingLink venue={venue} stop={stop} planKey={plan.key} answers={plan.init.answers} />
                  <BookedToggle
                    booked={false}
                    onChange={(on) => plan.markBooked(stop, venue, on)}
                    signedIn={plan.init.signedIn}
                    loginHref={loginHref}
                  />
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-6 flex flex-wrap gap-3">
            <button type="button" onClick={confirm} disabled={saving} className={button.light}>
              {saving ? "Confirming…" : "Confirm anyway"}
            </button>
            <button type="button" onClick={() => setChecking(false)} className={button.ghost}>
              Not yet
            </button>
          </div>
        </div>
      ) : (
        <>
          <button
            type="button"
            onClick={() => (unbooked.length > 0 ? setChecking(true) : void confirm())}
            disabled={saving}
            className={`${button.light} w-full sm:w-auto sm:min-w-64`}
          >
            {saving ? "Confirming…" : "Confirm my night"}
          </button>
          <p className="mt-3 text-sm text-ash">
            {unbooked.length > 0
              ? "Book your tables and mark them as booked, then confirm."
              : "Everything's booked. Confirm it and add the night to your calendar."}
          </p>
        </>
      )}
      {failed && (
        <p role="alert" className="mt-3 text-sm text-danger">
          Couldn&apos;t confirm your night. Try again.
        </p>
      )}
    </div>
  );
}

// The confirmed view: everything locked, and Add to calendar as the main button.
function ConfirmedNight() {
  const plan = usePlan();
  const unbooked = useUnbooked();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const first = plan.timed.find((t): t is TimedStop => t !== null);

  async function makeChanges() {
    setSaving(true);
    setFailed(false);
    const ok = await confirmNight(plan.key, false).catch(() => false);
    setSaving(false);
    if (ok) plan.setConfirmed(false);
    else setFailed(true);
  }

  return (
    <section
      aria-labelledby="confirmed-title"
      className="mt-12 rounded-3xl border border-white/40 bg-white/[0.03] p-6 motion-safe:animate-[drop-in_200ms_ease-out] sm:p-8"
    >
      <p className="flex items-center gap-2 text-xs tracking-[0.3em] text-white">
        <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden>
          <path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        CONFIRMED
      </p>
      <h2 id="confirmed-title" className="mt-3 text-3xl font-light">
        Your night is set
      </h2>
      <p className="mt-2 text-ash">
        {longDate(plan.init.answers.date)}
        {first ? `, from ${friendlyTime(clock(first.arrive))}` : ""}.{" "}
        {unbooked.length === 0 ? "" : `${unbooked.length === 1 ? "One stop is" : `${unbooked.length} stops are`} still to book.`}
      </p>
      <div className="mt-7">
        <AddToCalendar note="The whole night as one event, with every stop and a link back to this plan." />
      </div>
      <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-line pt-6">
        <PlanShareButton />
        <button
          type="button"
          onClick={makeChanges}
          disabled={saving}
          className="min-h-11 text-sm text-ash underline underline-offset-4 hover:text-white disabled:opacity-40"
        >
          Make changes
        </button>
      </div>
      {failed && (
        <p role="alert" className="mt-3 text-sm text-danger">
          That didn&apos;t work. Try again.
        </p>
      )}
    </section>
  );
}

// The whole night as one calendar event (spec 8.5). It remembers which version of the
// night was added, so after a change it becomes "Update calendar".
function AddToCalendar({ note }: { note: string }) {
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
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className={`${button.light} w-full sm:w-auto sm:min-w-64`}
      >
        {needsUpdate ? "Update calendar" : added ? "Added to calendar" : "Add to calendar"}
      </button>
      <p className="mt-3 text-sm text-ash">{note}</p>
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
