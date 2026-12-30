"use client";

import Link from "next/link";
import { useState } from "react";
import { HeartButton } from "@/components/heart-button";
import { browserSupabase } from "@/lib/supabase/client";

export type FavouriteItem = { slug: string; name: string; line: string };

// The Favourites list. Un-hearting a venue takes it off the list (it stays until the
// page is left, so a mistaken tap can be undone).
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
    <ul className="mt-8 divide-y divide-line border-y border-line">
      {items.map((item) => (
        <li key={item.slug} className={`flex items-center gap-4 py-4 transition-opacity ${saved.has(item.slug) ? "" : "opacity-45"}`}>
          <Link href={`/venues/${item.slug}`} className="group min-w-0 flex-1">
            <span className="block truncate text-lg leading-snug font-light underline-offset-[6px] group-hover:underline">{item.name}</span>
            <span className="block truncate text-sm text-ash">{item.line}</span>
          </Link>
          <HeartButton name={item.name} saved={saved.has(item.slug)} onToggle={() => toggle(item.slug)} signedIn loginHref="/signup" size="lg" />
        </li>
      ))}
    </ul>
  );
}
