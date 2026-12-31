"use client";

import Link from "next/link";
import { useState } from "react";
import { HeartButton } from "@/components/heart-button";
import { VenuePhoto } from "@/components/venue-photo";
import { browserSupabase } from "@/lib/supabase/client";

export type FavouriteItem = { slug: string; name: string; line: string };

// The Favourites page: a tile for each saved place, in the same blue as the plan's tiles. Un-hearting a venue takes it off the
// list (it stays until the page is left, so a mistaken tap can be undone).
export function FavouritesList({ items }: { items: FavouriteItem[] }) {
  const [saved, setSaved] = useState(() => new Set(items.map((i) => i.slug)));

  async function toggle(slug: string) {
    const supabase = browserSupabase();
    if (!supabase) return;
    const adding = !saved.has(slug);
    const flip = (add: boolean) =>
      setSaved((prev) => {
        const next = new Set(prev);
        if (add) next.add(slug);
        else next.delete(slug);
        return next;
      });
    flip(adding);
    const { error } = adding
      ? await supabase.from("favourites").insert({ venue_slug: slug })
      : await supabase.from("favourites").delete().eq("venue_slug", slug);
    if (error) flip(!adding);
  }

  return (
    <ul className="mt-8 grid grid-cols-2 gap-3 sm:gap-4">
      {items.map((item) => (
        <li
          key={item.slug}
          className={`group relative flex flex-col overflow-hidden rounded-2xl border border-line bg-raised transition-opacity ${saved.has(item.slug) ? "" : "opacity-45"}`}
        >
          <VenuePhoto slug={item.slug} variant="tile" />
          <div className="flex-1 p-4">
            {/* The whole tile opens the venue: this link stretches over it. */}
            <Link href={`/venues/${item.slug}`} className="font-display text-lg leading-snug underline-offset-4 group-hover:underline after:absolute after:inset-0 sm:text-xl">
              {item.name}
            </Link>
            <span className="mt-1 block text-sm leading-snug text-ash">{item.line}</span>
          </div>
          <div className="absolute top-2.5 right-2.5 z-10">
            <HeartButton name={item.name} saved={saved.has(item.slug)} onToggle={() => toggle(item.slug)} signedIn loginHref="/signup" />
          </div>
        </li>
      ))}
    </ul>
  );
}
