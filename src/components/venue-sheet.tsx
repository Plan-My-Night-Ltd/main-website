"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { OutboundLink } from "@/components/outbound-link";
import { button } from "@/components/ui";
import { bookingTarget } from "@/lib/booking/links";
import { areaName } from "@/lib/data/areas";
import { hoursLine, priceLine, venueTypeLabel, weekdayNames } from "@/lib/format";
import { venueTagLabels } from "@/lib/plan/venue-tags";
import type { OutboundClick } from "@/lib/tracking";
import type { Venue } from "@/lib/types";

// The venue pop-up (spec 8.3): a card that slides up over the plan and closes back to
// it, never a separate page. Swipe down, tap outside, Escape or the phone's back
// gesture close it. In order: (photos, once we have them), name and price, vibe, why
// we picked it, dress code, opening hours, then the buttons.

const closeDragPx = 120;

export type SheetVenue = { venue: Venue; reason?: string };

export function VenueSheet({
  open,
  onClose,
  weekday,
  wantedTags,
  click,
  heart,
}: {
  open: SheetVenue | null;
  onClose: () => void;
  weekday: number;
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

  const target = bookingTarget(venue);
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
          className="absolute top-3 right-3 flex size-10 items-center justify-center rounded-full text-ash hover:text-white"
        >
          <svg aria-hidden viewBox="0 0 12 12" className="size-3.5">
            <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.4" />
          </svg>
        </button>

        <div className="overflow-y-auto overscroll-contain px-6 pt-2 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-8 sm:pb-8">
          {/* 1. Photo gallery: added once venues have photos. */}

          {/* 2. Name, type, area and price */}
          <h2 className="pr-10 text-3xl leading-tight font-light">{venue.name}</h2>
          <p className="mt-2 text-ash">{facts}</p>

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

          {/* 5. Dress code: shown here only, not on the plan. */}
          <Section title="Dress code">
            <p className="font-light text-white/90">{venue.dressCode ?? "No dress code listed"}</p>
            {venue.doorPolicy && <p className="mt-1 text-sm text-ash">{venue.doorPolicy}</p>}
          </Section>

          {/* 6. Opening hours */}
          <Section title="Opening hours">
            <p className="font-light text-white/90">
              {weekdayNames[weekday]}: {hoursLine(venue.hours, weekday)}
            </p>
            {venue.hours.length > 0 && (
              <details className="group mt-2 text-sm">
                <summary className="cursor-pointer text-ash hover:text-white">The rest of the week</summary>
                <dl className="mt-2 grid grid-cols-[6.5rem_1fr] gap-y-1 text-ash">
                  {weekdayNames.map((d, i) => (
                    <div key={d} className="contents">
                      <dt className={i === weekday ? "text-white" : ""}>{d}</dt>
                      <dd className={i === weekday ? "text-white" : ""}>{hoursLine(venue.hours, i)}</dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
          </Section>
          {venue.address && <p className="mt-6 text-sm text-ash">{venue.address}</p>}

          {/* 7. Buttons */}
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <OutboundLink href={target.href} className={button.light} click={track(target.kind, target.platform)}>
              {target.label}
            </OutboundLink>
            {venue.instagramHandle && (
              <OutboundLink
                href={`https://www.instagram.com/${encodeURIComponent(venue.instagramHandle)}/`}
                className={button.ghost}
                click={track("instagram")}
              >
                Instagram
              </OutboundLink>
            )}
            <MapsButton venue={venue} track={track("maps")} />
            {heart?.(venue)}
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

// Directions from wherever the guest is. On iPhone they choose Apple Maps or Google
// Maps; everywhere else it's Google Maps.
function MapsButton({ venue, track }: { venue: Venue; track: OutboundClick }) {
  const [choosing, setChoosing] = useState(false);
  const dest = `${venue.lat},${venue.lng}`;
  const google = `https://www.google.com/maps/dir/?api=1&destination=${dest}`;
  const apple = `https://maps.apple.com/?daddr=${dest}&q=${encodeURIComponent(venue.name)}`;

  if (choosing) {
    return (
      <span className="inline-flex items-center gap-2">
        <OutboundLink href={apple} className={button.ghost} click={track}>
          Apple Maps
        </OutboundLink>
        <OutboundLink href={google} className={button.ghost} click={track}>
          Google Maps
        </OutboundLink>
      </span>
    );
  }
  return (
    <OutboundLink
      href={google}
      className={button.ghost}
      click={track}
      intercept={() => {
        const iPhone = /iPhone|iPad|iPod/.test(navigator.userAgent);
        if (iPhone) setChoosing(true);
        return iPhone;
      }}
    >
      Maps
    </OutboundLink>
  );
}
