"use client";

import type { ReactNode } from "react";
import { OutboundLink } from "@/components/outbound-link";
import { VenuePhoto } from "@/components/venue-photo";
import { areaName } from "@/lib/data/areas";
import { priceLine, venueTypeLabel } from "@/lib/format";
import { instagramUrl } from "@/lib/instagram";
import { isLgbtq } from "@/lib/plan/build";
import type { OutboundClick } from "@/lib/tracking";
import type { Venue } from "@/lib/types";

// One stop of the night as a single card (spec 13.4): the venue's photo with the heart,
// its name, area · type · price, and why we chose it. Tapping anywhere on it opens the
// venue pop-up; Instagram, the heart and the buttons along the bottom keep their own actions.
// View details sits on the left of the bottom row and the booking (or "Booked") on the right.
// "Swap" turns the card into a row of tiles in place (SwapTiles, spec 13.5).

export function venueFacts(venue: Venue): string {
  return [areaName(venue.areaSlug), venueTypeLabel[venue.type], priceLine(venue) ?? "Price not listed"].filter(Boolean).join(" · ");
}

export function StopCard({
  venue,
  reason,
  done,
  onOpen,
  heart,
  footer,
}: {
  venue: Venue;
  reason?: string;
  done: boolean; // booked or walk-in: the border turns gold (spec 13.7)
  onOpen: () => void;
  heart?: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div
      className={`relative overflow-hidden rounded-2xl border bg-raised transition-colors duration-500 ${done ? "border-gold/70" : "border-line"}`}
    >
      <VenuePhoto key={venue.slug} slug={venue.slug} variant="tile" />
      <div className="p-5 sm:p-6">
        <h3 className="font-display text-2xl leading-snug font-light sm:text-[1.75rem]">
          {/* The whole card opens the venue: this button stretches over it. */}
          <button type="button" onClick={onOpen} className="text-left after:absolute after:inset-0 focus-visible:outline-none">
            {venue.name}
          </button>
        </h3>
        <p className="mt-1.5 text-sm text-ash">{venueFacts(venue)}</p>
        {isLgbtq(venue) && <LgbtqTag />}
        {(reason ?? venue.aiSummary) && (
          <p className="mt-3 line-clamp-2 text-[0.9375rem] leading-snug font-light text-white/85">{reason ?? venue.aiSummary}</p>
        )}
      </div>
      {/* Above the stretched button, so its links and buttons keep their own actions. */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-line px-5 py-4 sm:px-6">
        {footer}
      </div>
      {heart && <div className="absolute top-4 right-4 z-10 flex gap-2">{heart}</div>}
    </div>
  );
}

/** A stop that's the guest's own place, not one of our venues: they told the chat about it, so there's nothing to book or swap. */
export function OwnPlaceCard({ name }: { name: string }) {
  return (
    <div className="rounded-2xl border border-gold/70 bg-raised p-5 sm:p-6">
      <h3 className="font-display text-2xl leading-snug font-light sm:text-[1.75rem]">{name}</h3>
      <p className="mt-1.5 mb-4 text-sm text-ash">Your own place, so check the details with them</p>
      <DoneLabel>Added by you</DoneLabel>
    </div>
  );
}

/** The venue's Instagram, beside the heart on its photo. Nothing when we don't have their account. */
export function InstagramButton({ venue, click }: { venue: Venue; click: Omit<OutboundClick, "venueSlug" | "kind" | "platform"> }) {
  if (!venue.instagramHandle) return null;
  return (
    <OutboundLink
      href={instagramUrl(venue.instagramHandle)}
      click={{ ...click, venueSlug: venue.slug, kind: "instagram" }}
      className="relative z-10 inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur transition-colors hover:bg-black/70"
    >
      <svg aria-hidden viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="1.5">
        <rect x="4" y="4" width="16" height="16" rx="4.5" />
        <circle cx="12" cy="12" r="3.6" />
        <circle cx="16.6" cy="7.4" r="0.6" fill="currentColor" />
      </svg>
      <span className="sr-only">{venue.name} on Instagram (opens in a new tab)</span>
    </OutboundLink>
  );
}

/** Said on the card itself, not only in the pop-up (D-58). */
function LgbtqTag() {
  return <p className="mt-3 w-fit rounded-full border border-white/20 px-3 py-1 text-sm text-white/85">LGBTQ+</p>;
}

/** A gold tick with words: a stop that's sorted (spec 13.7, never colour alone). */
export function DoneLabel({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 text-[0.9375rem] text-gold">
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
        <path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {children}
    </span>
  );
}

/**
 * Swapping a venue (spec 13.5): the stop's card becomes a row of tiles in place. The
 * current venue first ("YOUR PICK", Keep this one), then two others ("ALSO A GREAT
 * FIT", Choose this). Choosing closes the row.
 */
export function SwapTiles({
  current,
  others,
  reasons,
  onKeep,
  onChoose,
  onOpen,
  heart,
}: {
  current: Venue;
  others: Venue[];
  reasons: Record<string, string>;
  onKeep: () => void;
  onChoose: (venue: Venue) => void;
  onOpen: (venue: Venue) => void;
  heart?: (venue: Venue) => ReactNode;
}) {
  const tiles = [
    { venue: current, label: "YOUR PICK", action: "Keep this one", pick: onKeep },
    ...others.map((v) => ({ venue: v, label: "ALSO A GREAT FIT", action: "Choose this", pick: () => onChoose(v) })),
  ];
  return (
    <div
      role="group"
      aria-label="Choose a venue"
      className="no-scrollbar -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto overscroll-x-contain px-4 motion-safe:animate-[pmn-fade-in_200ms_ease-out] sm:mx-0 sm:scroll-px-0 sm:px-0"
    >
      {tiles.map(({ venue, label, action, pick }, i) => (
        <div
          key={venue.slug}
          className={`relative flex w-[82%] shrink-0 snap-start flex-col overflow-hidden rounded-2xl border bg-raised sm:w-[62%] ${
            i === 0 ? "border-white/40" : "border-line"
          }`}
        >
          <VenuePhoto slug={venue.slug} variant="tile" />
          <div className="flex flex-1 flex-col p-5">
            <p className="text-xs tracking-[0.25em] text-ash">{label}</p>
            <h4 className="mt-2 pr-10 font-display text-xl leading-snug font-light">
              <button type="button" onClick={() => onOpen(venue)} className="text-left after:absolute after:inset-0 focus-visible:outline-none">
                {venue.name}
              </button>
            </h4>
            <p className="mt-1 text-sm text-ash">{venueFacts(venue)}</p>
            {isLgbtq(venue) && <LgbtqTag />}
            {(reasons[venue.slug] ?? venue.aiSummary) && (
              <p className="mt-2 line-clamp-3 text-[0.9375rem] leading-snug font-light text-white/85">
                {reasons[venue.slug] ?? venue.aiSummary}
              </p>
            )}
            <div className="mt-auto pt-5">
              <button
                type="button"
                onClick={pick}
                className={`relative z-10 inline-flex min-h-11 w-full items-center justify-center rounded-full text-[0.9375rem] transition-colors ${
                  i === 0 ? "border border-white/35 text-white hover:border-white" : "bg-white text-black hover:bg-stone"
                }`}
              >
                {action}
              </button>
            </div>
          </div>
          {heart && <div className="absolute top-4 right-4 z-10 flex gap-2">{heart(venue)}</div>}
        </div>
      ))}
    </div>
  );
}
