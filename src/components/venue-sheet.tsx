"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { OutboundLink } from "@/components/outbound-link";
import { button } from "@/components/ui";
import { VenuePhoto } from "@/components/venue-photo";
import { stopBooking } from "@/lib/booking/links";
import { areaName } from "@/lib/data/areas";
import { instagramUrl } from "@/lib/instagram";
import { hoursLine, priceLine, venueTypeLabel, weekdayNames } from "@/lib/format";
import { holidayOn } from "@/lib/plan/holidays";
import { venueTagLabels } from "@/lib/plan/venue-tags";
import type { OutboundClick } from "@/lib/tracking";
import type { Venue } from "@/lib/types";

// The venue pop-up (spec 8.3): a card that slides up over the plan and closes back to
// it, never a separate page. Swipe down from the grab bar, tap outside, the X, Escape or
// the phone's back gesture close it. In order: the venue's photo, name, when
// it's for and price, vibe,
// why we picked it, dress code, that night's opening hours, the address (a choice of
// Apple or Google Maps), then the buttons (spec 13.4): a row of small outlined buttons
// (Menu, Instagram, and Website for walk-in bars) with the heart, then one full-width
// main button, the booking, or a gold bar once the stop is booked or is a walk-in.

const closeDragPx = 120;

export type SheetVenue = {
  venue: Venue;
  reason?: string;
  /** Which stop it's for, so nobody closes this to check: "Dinner at 9pm, table for 4". */
  when?: string;
  /** Where the stop stands on the plan: a gold bar replaces the booking button once it's sorted. */
  status?: { kind: "booked" | "walk-in"; text: string } | null;
  /** The booking link was opened (for "Did you book it?" on return). */
  onBook?: () => void;
  /** When they arrive, in minutes on the night, to open the booking page at that time. */
  arrive?: number;
};

export function VenueSheet({
  open,
  onClose,
  weekday,
  date,
  partySize,
  wantedTags,
  click,
  heart,
}: {
  open: SheetVenue | null;
  onClose: () => void;
  weekday: number;
  date: string; // the night, YYYY-MM-DD
  partySize: number;
  wantedTags: string[];
  click: Omit<OutboundClick, "venueSlug" | "kind" | "platform">; // the plan's details for tracking taps
  heart?: (venue: Venue) => ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState(0);
  const dragFrom = useRef<number | null>(null);
  const venue = open?.venue;

  // While open: Escape closes it, the page underneath doesn't scroll, and a history
  // entry means the phone's back gesture closes the card instead of leaving the plan.
  useEffect(() => {
    if (!venue) return;
    panel.current?.focus();
    if (!window.history.state?.pmnSheet) {
      const url = new URL(window.location.href);
      url.searchParams.set("venue", venue.slug);
      window.history.pushState({ pmnSheet: true }, "", url);
    }
    const onPop = () => onClose();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && window.history.back();
    window.addEventListener("popstate", onPop);
    document.addEventListener("keydown", onKey);
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("popstate", onPop);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [venue, onClose]);

  if (!venue) return null;
  const close = () => window.history.back(); // pops our entry; popstate then closes

  function onPointerDown(e: PointerEvent) {
    dragFrom.current = e.clientY;
    (e.target as Element).setPointerCapture(e.pointerId);
  }
  function onPointerMove(e: PointerEvent) {
    if (dragFrom.current !== null) setDrag(Math.max(0, e.clientY - dragFrom.current));
  }
  function onPointerUp() {
    if (dragFrom.current === null) return;
    dragFrom.current = null;
    if (drag > closeDragPx) close();
    setDrag(0);
  }

  const booking = stopBooking(venue, open?.arrive === undefined ? undefined : { date, arrive: open.arrive, partySize });
  const holiday = holidayOn(date);
  const status = open?.status;
  const small = "inline-flex min-h-10 items-center rounded-full border border-white/35 px-4 text-sm text-white transition-colors hover:border-white";
  const tags = venueTagLabels(venue, wantedTags, 6);
  const facts = [venueTypeLabel[venue.type], areaName(venue.areaSlug), priceLine(venue)].filter(Boolean).join(" · ");
  const track = (kind: OutboundClick["kind"], platform?: OutboundClick["platform"]): OutboundClick => ({
    ...click,
    venueSlug: venue.slug,
    kind,
    platform,
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="presentation">
      <div className="absolute inset-0 bg-black/70 motion-safe:animate-[pmn-fade-in_200ms_ease-out]" onClick={close} aria-hidden />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={venue.name}
        tabIndex={-1}
        style={{ transform: drag ? `translateY(${drag}px)` : undefined }}
        className={`relative flex h-[88dvh] max-h-[92dvh] w-full flex-col sm:h-auto overflow-hidden rounded-t-3xl border-t border-line bg-raised focus:outline-none motion-safe:animate-[sheet-up_260ms_cubic-bezier(.2,.8,.2,1)] sm:max-h-[85dvh] sm:max-w-lg sm:rounded-3xl sm:border sm:motion-safe:animate-[drop-in_200ms_ease-out] ${
          drag ? "" : "transition-transform duration-200"
        }`}
      >
        {/* The handle: drag it down to close. */}
        <div
          className="flex shrink-0 cursor-grab touch-none justify-center pt-3 pb-2 active:cursor-grabbing"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <span className="h-1 w-10 rounded-full bg-white/25" />
        </div>
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          // See-through, over the corner of the photo, and always on top of what scrolls under it.
          className="absolute top-10 right-8 z-20 flex size-10 items-center justify-center rounded-full bg-black/25 text-white backdrop-blur-md transition-colors hover:bg-black/50 sm:right-10"
        >
          <svg aria-hidden viewBox="0 0 12 12" className="size-3.5">
            <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </button>

        <div className="overflow-y-auto overscroll-contain px-6 pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))] sm:px-8 sm:pb-8">
          {/* 1. The venue's Google photo, with its credit. */}
          <VenuePhoto key={venue.slug} slug={venue.slug} variant="sheet" />

          {/* 2. Name, type, area and price */}
          <h2 className="pr-10 font-display text-3xl leading-tight font-light">{venue.name}</h2>
          {open?.when && <p className="mt-2 text-lg font-light text-white">{open.when}</p>}
          <p className={open?.when ? "mt-1 text-ash" : "mt-2 text-ash"}>{facts}</p>

          {/* 3. Vibe */}
          {tags.length > 0 && (
            <ul className="mt-5 flex flex-wrap gap-1.5">
              {tags.map((t) => (
                <li key={t} className="rounded-full border border-white/20 px-3 py-1 text-sm text-white/85">
                  {t}
                </li>
              ))}
            </ul>
          )}

          {/* 4. Why we picked it */}
          {open?.reason && (
            <Section title="Why we picked it">
              <p className="font-light text-white/90">{open.reason}</p>
            </Section>
          )}

          {/* 5. Dress code: shown here only, not on the plan, and left out when we don't have one. */}
          {(venue.dressCode || venue.doorPolicy) && (
            <Section title={venue.dressCode ? "Dress code" : "Door policy"}>
              {venue.dressCode && <p className="font-light text-white/90">{venue.dressCode}</p>}
              {venue.doorPolicy && <p className={venue.dressCode ? "mt-1 text-sm text-ash" : "font-light text-white/90"}>{venue.doorPolicy}</p>}
            </Section>
          )}

          {/* 6. Opening hours: the night of the plan only. */}
          <Section title={holiday ? `Usual ${weekdayNames[weekday]} hours` : `Open on ${weekdayNames[weekday]}`}>
            <p className="font-light text-white/90">{venue.hours.length ? hoursLine(venue.hours, weekday) : "Hours not confirmed"}</p>
            {holiday && (
              <p className="mt-1 text-sm text-ash">These may not apply on {holiday.name}. Check with {venue.name} before you go.</p>
            )}
          </Section>

          {/* 7. Address: opens maps. */}
          {venue.address && (
            <Section title="Address">
              <AddressLink venue={venue} track={track("maps")} />
            </Section>
          )}

          {/* 8. Buttons (spec 13.4). No Maps button: the address above opens the map. */}
          <div className="mt-8 flex flex-wrap items-center gap-2.5">
            {venue.menuUrl && (
              <OutboundLink href={venue.menuUrl} className={small} click={track("menu")}>
                Menu
                <span className="sr-only"> for {venue.name} (opens in a new tab)</span>
              </OutboundLink>
            )}
            {venue.instagramHandle && (
              <OutboundLink href={instagramUrl(venue.instagramHandle)} className={small} click={track("instagram")}>
                Instagram
                <span className="sr-only"> for {venue.name} (opens in a new tab)</span>
              </OutboundLink>
            )}
            {!booking && venue.websiteUrl && (
              <OutboundLink href={venue.websiteUrl} className={small} click={track("website")}>
                Website
                <span className="sr-only"> for {venue.name} (opens in a new tab)</span>
              </OutboundLink>
            )}
            {heart && <span className="ml-auto">{heart(venue)}</span>}
          </div>
          <div className="mt-4">
            {status ? (
              <DoneBar>{status.text}</DoneBar>
            ) : booking ? (
              <OutboundLink
                href={booking.href}
                className={`${button.light} w-full`}
                click={booking.kind === "phone" ? undefined : track(booking.kind, booking.platform)}
                onOpen={open?.onBook}
              >
                {booking.sheet}
                <span className="sr-only"> for {venue.name}{booking.kind === "phone" ? "" : " (opens in a new tab)"}</span>
              </OutboundLink>
            ) : null}
            {!status && booking && !booking.sure && (
              <p className="mt-3 text-center text-sm text-ash">We don&apos;t know if they take bookings, so check before you go.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-7">
      <h3 className="text-xs tracking-[0.25em] text-ash">{title.toUpperCase()}</h3>
      <div className="mt-2">{children}</div>
    </section>
  );
}

/** A gold "done" bar (spec 13.7): always a tick and words, never colour alone. */
export function DoneBar({ children }: { children: ReactNode }) {
  return (
    <p className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full border border-gold/60 bg-gold/10 px-5 text-[0.9375rem] text-gold">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
        <path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {children}
    </p>
  );
}

// The address: tapping it offers Apple Maps or Google Maps (spec 12.5).
function AddressLink({ venue, track }: { venue: Venue; track: OutboundClick }) {
  const [choosing, setChoosing] = useState(false);
  const apple = `https://maps.apple.com/?q=${encodeURIComponent(venue.name)}&address=${encodeURIComponent(venue.address)}&ll=${venue.lat},${venue.lng}`;
  const google = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${venue.name}, ${venue.address}`)}`;
  const option = "inline-flex min-h-10 items-center rounded-full border border-white/35 px-4 text-sm text-white hover:border-white";
  return (
    <div>
      <button
        type="button"
        onClick={() => setChoosing((c) => !c)}
        aria-expanded={choosing}
        className="text-left font-light text-white/90 underline decoration-white/30 underline-offset-4 hover:decoration-white"
      >
        {venue.address}
      </button>
      {choosing && (
        <div className="mt-3 flex flex-wrap gap-2 motion-safe:animate-[drop-in_160ms_ease-out]">
          <OutboundLink href={apple} click={track} className={option}>
            Apple Maps
          </OutboundLink>
          <OutboundLink href={google} click={track} className={option}>
            Google Maps
          </OutboundLink>
        </div>
      )}
    </div>
  );
}
