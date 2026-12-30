import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FavouritesList, type FavouriteItem } from "@/components/favourites-list";
import { button } from "@/components/ui";
import { areaName } from "@/lib/data/areas";
import { priceLine, venueTypeLabel } from "@/lib/format";
import { serverSupabase } from "@/lib/supabase/server";
import { getVenuesBySlugs } from "@/lib/venues";

export const metadata: Metadata = {
  title: "Favourites",
  robots: { index: false },
};

// The venues someone has hearted on their plans (spec 8.6). A saved list only for now:
// it doesn't change future plans.
export default async function FavouritesPage() {
  const supabase = await serverSupabase();
  const user = supabase ? (await supabase.auth.getUser()).data.user : null;
  if (!supabase || !user) redirect("/signup?next=/favourites");

  // Empty (not an error) until the favourites migration is applied.
  const { data } = await supabase
    .from("favourites")
    .select("venue_slug, created_at")
    .order("created_at", { ascending: false })
    .returns<{ venue_slug: string; created_at: string }[]>();
  const slugs = (data ?? []).map((f) => f.venue_slug);
  const venues = new Map((slugs.length ? await getVenuesBySlugs(slugs) : []).map((v) => [v.slug, v]));
  const items: FavouriteItem[] = slugs.flatMap((slug) => {
    const v = venues.get(slug);
    if (!v) return [];
    return [{ slug, name: v.name, line: [venueTypeLabel[v.type], areaName(v.areaSlug), priceLine(v)].filter(Boolean).join(" · ") }];
  });

  return (
    <div className="mx-auto max-w-3xl px-4 pt-10 pb-16 sm:px-8 sm:pt-16 sm:pb-24">
      <h1 className="text-title font-light">Favourites</h1>
      {items.length === 0 ? (
        <>
          <p className="mt-3 max-w-md text-ash">
            Tap the heart on any venue in your plan and it&apos;s saved here, ready for another night.
          </p>
          <Link href="/plan" className={`${button.light} mt-8`}>
            Plan a night
          </Link>
        </>
      ) : (
        <>
          <p className="mt-2 text-ash">
            {items.length} {items.length === 1 ? "place" : "places"} you&apos;ve saved.
          </p>
          <FavouritesList items={items} />
        </>
      )}
    </div>
  );
}
