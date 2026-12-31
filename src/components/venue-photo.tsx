"use client";

import { useEffect, useRef, useState } from "react";
import type { VenuePhotoResult } from "@/lib/google/photo-match";

// A venue's Google photo, in full colour (the rest of the UI stays monochrome). It
// loads from /api/venue-photo once it's near the screen, so it never holds up the page.
// The space is kept while it loads and closes up if the venue has no photo. Give it
// key={slug} wherever the venue can change, so a new venue starts from blank.
//
// Google requires the photographer's name wherever a photo is shown, with "Google Maps"
// when it isn't on a Google map. A small tile may leave the name out because the
// pop-up it opens shows the photo larger, with the name.

const asked = new Map<string, Promise<VenuePhotoResult | null>>();

function load(slug: string): Promise<VenuePhotoResult | null> {
  let p = asked.get(slug);
  if (!p) {
    p = fetch(`/api/venue-photo/${encodeURIComponent(slug)}`)
      .then((r) => (r.status === 200 ? (r.json() as Promise<VenuePhotoResult>) : null))
      .catch(() => {
        asked.delete(slug); // a network blip: try again next time
        return null;
      });
    asked.set(slug, p);
  }
  return p;
}

export function VenuePhoto({ slug, variant }: { slug: string; variant: "tile" | "sheet" | "page" }) {
  const box = useRef<HTMLDivElement>(null);
  const [photo, setPhoto] = useState<VenuePhotoResult | null | undefined>(undefined);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    let live = true;
    const start = () => load(slug).then((p) => live && setPhoto(p));
    if (variant !== "tile" || !box.current || !("IntersectionObserver" in window)) {
      start();
      return () => void (live = false);
    }
    // Tiles off to the side of a row only load when swiped close.
    const seen = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        seen.disconnect();
        start();
      },
      { rootMargin: "200px" },
    );
    seen.observe(box.current);
    return () => {
      live = false;
      seen.disconnect();
    };
  }, [slug, variant]);

  if (photo === null) return null;

  const frame = {
    tile: "aspect-[16/9] w-full",
    sheet: "aspect-[16/10] w-full rounded-2xl",
    page: "aspect-[4/3] w-full rounded-2xl",
  }[variant];

  return (
    <figure className={variant === "tile" ? "shrink-0" : "mb-6"}>
      <div ref={box} className={`relative overflow-hidden bg-white/5 ${frame}`}>
        {photo && (
          // Pinned to the frame's edges, so a photo of any shape or size fills it and is
          // cropped, never stretched or left short. Google's photo links are already
          // sized, so next/image would only add a hop.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photo.src}
            alt=""
            referrerPolicy="no-referrer"
            loading={variant === "tile" ? "lazy" : "eager"}
            onLoad={() => setShown(true)}
            onError={() => setPhoto(null)}
            className={`absolute inset-0 size-full object-cover transition-opacity duration-500 ${shown ? "opacity-100" : "opacity-0"}`}
          />
        )}
        {variant === "tile" && photo && (
          <span className="pointer-events-none absolute right-2 bottom-1.5 text-[0.625rem] text-white/80 [text-shadow:0_1px_2px_rgb(0_0_0/0.8)]">
            Google Maps
          </span>
        )}
      </div>
      {variant !== "tile" && photo && (
        <figcaption className="mt-2 text-right text-[0.6875rem] text-ash">
          Photo
          {photo.author && (
            <>
              {" "}
              by <Credit href={photo.author.url}>{photo.author.name}</Credit>
            </>
          )}{" "}
          on <Credit href={photo.mapsUrl}>Google Maps</Credit>
        </figcaption>
      )}
    </figure>
  );
}

function Credit({ href, children }: { href?: string; children: string }) {
  if (!href) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="hover:text-white">
      {children}
    </a>
  );
}
