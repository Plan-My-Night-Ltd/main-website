"use client";

import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { areaName } from "@/lib/data/areas";
import { priceLine, venueTypeLabel } from "@/lib/format";
import { venueTagLabels } from "@/lib/plan/venue-tags";
import type { Venue } from "@/lib/types";

// One stop of the night as a row of tiles (spec 8.2): the top pick first, then up to
// four alternatives. Swipe on phones (the next tile peeks in), arrows on computers.
// Whichever tile is showing is that stop in the plan.

const gapPx = 12; // gap-3

export function StopRow({
  label,
  options,
  index,
  onIndex,
  onOpen,
  wantedTags,
  tileExtra,
}: {
  label: string; // "Swap dinner"
  options: Venue[];
  index: number;
  onIndex: (i: number) => void;
  onOpen: (venue: Venue) => void;
  wantedTags: string[];
  tileExtra?: (venue: Venue) => ReactNode; // e.g. the heart, top right of each tile
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const shown = useRef(index);
  const frame = useRef(0);

  const step = useCallback(() => {
    const first = scroller.current?.querySelector<HTMLElement>("[data-tile]");
    return first ? first.offsetWidth + gapPx : 1;
  }, []);

  // Which tile is showing, from the scroll position. The end counts as the last tile,
  // since the last one can't scroll all the way to the left edge.
  function onScroll() {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const el = scroller.current;
      if (!el) return;
      const atEnd = el.scrollLeft >= el.scrollWidth - el.clientWidth - 2;
      const i = atEnd ? options.length - 1 : Math.min(options.length - 1, Math.max(0, Math.round(el.scrollLeft / step())));
      if (i !== shown.current) {
        shown.current = i;
        onIndex(i);
      }
    });
  }

  const goTo = useCallback(
    (i: number) => {
      scroller.current?.scrollTo({ left: i * step(), behavior: "smooth" });
    },
    [step],
  );

  // Chosen from outside the row (e.g. "Swap it in" on the Save card): scroll to it.
  useEffect(() => {
    if (index !== shown.current) {
      shown.current = index;
      goTo(index);
    }
  }, [index, goTo]);

  const many = options.length > 1;

  return (
    <div>
      {many && (
        <div className="mb-3 flex justify-end">
          <button
            type="button"
            onClick={() => goTo(index + 1 < options.length ? index + 1 : 0)}
            className="group inline-flex items-center gap-1.5 text-sm text-white/75 transition-colors hover:text-white"
          >
            {label}
            <span aria-hidden className="inline-block motion-safe:animate-[pmn-nudge_1.4s_ease-in-out_2_600ms]">
              →
            </span>
          </button>
        </div>
      )}

      <div className="relative">
        <div
          ref={scroller}
          onScroll={onScroll}
          className="no-scrollbar -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto overscroll-x-contain px-4 sm:mx-0 sm:scroll-px-0 sm:px-0"
          aria-label={`${label.replace(/^Swap /, "")} options`}
          role="group"
        >
          {options.map((v, i) => (
            <Tile
              key={v.slug}
              venue={v}
              active={i === index}
              topPick={i === 0}
              onOpen={() => onOpen(v)}
              wantedTags={wantedTags}
              extra={tileExtra?.(v)}
              wide={!many}
            />
          ))}
        </div>

        {many && (
          <>
            <Arrow side="left" disabled={index === 0} onClick={() => goTo(index - 1)} />
            <Arrow side="right" disabled={index === options.length - 1} onClick={() => goTo(index + 1)} />
          </>
        )}
      </div>
    </div>
  );
}

function Tile({
  venue,
  active,
  topPick,
  onOpen,
  wantedTags,
  extra,
  wide,
}: {
  venue: Venue;
  active: boolean;
  topPick: boolean;
  onOpen: () => void;
  wantedTags: string[];
  extra?: ReactNode;
  wide: boolean;
}) {
  const tags = venueTagLabels(venue, wantedTags);
  const facts = [venueTypeLabel[venue.type], areaName(venue.areaSlug), venue.nearestTube && `near ${venue.nearestTube}`]
    .filter(Boolean)
    .join(" · ");
  const price = priceLine(venue);
  return (
    <div
      data-tile
      className={`group relative flex min-h-56 shrink-0 snap-start flex-col justify-between rounded-2xl border bg-raised p-5 transition-[opacity,border-color,transform] duration-300 sm:p-6 ${
        wide ? "w-full" : "w-[84%] sm:w-[68%]"
      } ${active ? "border-white/40 opacity-100" : "border-line opacity-55"} hover:border-white/60 active:scale-[0.99]`}
    >
      <div>
        <p className="text-xs tracking-[0.25em] text-ash">{topPick ? "OUR PICK" : "OR TRY"}</p>
        <h3 className="mt-2 pr-10 text-2xl leading-snug font-light sm:text-[1.75rem]">
          {/* The whole tile opens the venue: this button stretches over it. */}
          <button type="button" onClick={onOpen} className="text-left after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none">
            {venue.name}
          </button>
        </h3>
        <p className="mt-1.5 text-sm text-ash">{facts}</p>
      </div>

      <div className="mt-6">
        {tags.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {tags.map((t) => (
              <li key={t} className="rounded-full border border-white/20 px-3 py-1 text-xs text-white/80">
                {t}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 flex items-end justify-between gap-4">
          <span className="text-[0.9375rem] text-white/90">{price ?? "Price not listed"}</span>
          <span aria-hidden className="shrink-0 text-sm text-ash transition-colors group-hover:text-white">
            Details ↗
          </span>
        </div>
      </div>

      {extra && <div className="absolute top-4 right-4 z-10">{extra}</div>}
    </div>
  );
}

function Arrow({ side, disabled, onClick }: { side: "left" | "right"; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={side === "left" ? "Previous option" : "Next option"}
      className={`absolute top-1/2 hidden size-10 -translate-y-1/2 items-center justify-center rounded-full border border-white/30 bg-black/80 backdrop-blur transition hover:border-white disabled:pointer-events-none disabled:opacity-0 sm:flex ${
        side === "left" ? "-left-5" : "-right-5"
      }`}
    >
      <svg aria-hidden viewBox="0 0 12 12" className={`size-3 ${side === "left" ? "rotate-180" : ""}`}>
        <path d="M4.5 2.5 8 6l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    </button>
  );
}
