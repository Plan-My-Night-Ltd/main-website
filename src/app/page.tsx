import Image from "next/image";
import Link from "next/link";
import { AreaCarousel } from "@/components/area-carousel";
import { AreaTile } from "@/components/area-tile";
import { NightLine } from "@/components/night-line";
import { button } from "@/components/ui";
import { VenueFacts } from "@/components/venue-facts";
import { launchAreaSlugs, regionLabel } from "@/lib/data/areas";
import { buildPlan } from "@/lib/plan/build";
import { photo } from "@/lib/photos";
import { impliedTags, wantedTags, type Answers } from "@/lib/plan/answers";
import { venueTagLabels } from "@/lib/plan/venue-tags";
import type { Venue } from "@/lib/types";
import { hoursLine, priceLine, venueTypeLabel } from "@/lib/format";
import { getArea, listAreas, planCandidates, venueCountsByArea } from "@/lib/venues";

const SATURDAY = 5;

export const revalidate = 3600;

const exampleAnswers: Answers = {
  date: "2026-11-07",
  start: "19:30",
  area: "soho",
  transport: "walk",
  group: "friends",
  partySize: 4,
  kind: "full",
  stops: ["dinner", "drinks", "club"],
  budget: 2,
  energy: "dancing",
  vibes: [],
  cuisines: [],
  music: "house-electronic",
};

export default async function Home() {
  // A real plan from the engine, so the example always matches what guests get.
  const [candidates, counts] = await Promise.all([planCandidates(exampleAnswers), venueCountsByArea()]);
  const example = buildPlan(exampleAnswers, candidates, listAreas());
  // The door-policy example needs a venue we've checked; the section is hidden until there is one.
  const factsVenue = example.stops.map((s) => s.venue).find((v) => v?.verified && v.dressCode && v.doorPolicy);
  // The "Picked for you" example: the stop with the most to say about why it fits.
  const picked = example.stops
    .filter((s) => s.venue && s.reason)
    .sort((a, b) => b.reason!.length - a.reason!.length)[0];
  const hero = photo("hero-street");
  const allAreas = listAreas();
  const orderedAreas = [
    ...launchAreaSlugs.map((slug) => getArea(slug)!),
    ...allAreas.filter((a) => !launchAreaSlugs.includes(a.slug)),
  ];

  return (
    <>
      <section className="relative isolate flex h-[min(calc(100svh-4.25rem),56rem)] min-h-[34rem] items-end overflow-hidden">
        {hero && (
          <Image src={hero.src} alt="" fill priority sizes="100vw" className="photo -z-10 object-cover" />
        )}
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-black via-black/55 to-black/25" />
        <div className="mx-auto w-full max-w-7xl px-4 pb-16 sm:px-8 sm:pb-24">
          <h1 className="max-w-4xl text-display font-light text-balance">Your night, planned in a minute.</h1>
          <p className="mt-6 max-w-xl text-lg font-light text-white/80">
            Dinner, drinks and dancing in London. The right places, in the right order, ready to book.
          </p>
          <div className="mt-10 flex flex-wrap gap-3">
            <Link href="/plan" className={button.light}>
              Plan my night
            </Link>
            <Link href="#areas" className={button.ghost}>
              Browse areas
            </Link>
          </div>
        </div>
      </section>

      <section className="bg-raised">
        <div className="mx-auto grid max-w-7xl gap-14 px-4 py-24 sm:px-8 sm:py-32 lg:grid-cols-2 lg:gap-24">
          <div className="max-w-lg">
            <h2 className="text-title font-light">Tell us the night you want.</h2>
            <p className="mt-6 text-ash">
              Who&apos;s coming, what you&apos;re in the mood for and what you&apos;d like to spend. We&apos;ll pick the
              places, put them in the right order and map the route.
            </p>
            <p className="mt-4 text-ash">Book each stop, then share the plan with your group.</p>
            <Link href="/plan" className={`${button.light} mt-10`}>
              Plan my night
            </Link>
          </div>
          <figure>
            <figcaption className="mb-8 text-sm text-ash">A Saturday in Soho for four friends</figcaption>
            <NightLine stops={example.stops} size="compact" />
          </figure>
        </div>
      </section>

      <section id="areas" className="scroll-mt-4 py-24 sm:py-32">
        <AreaCarousel
          heading={<h2 className="text-title font-light">Areas</h2>}
          intro={
            <p className="mt-4 text-ash">
              Thirty areas of London, from Mayfair hotel bars to Dalston basements. Pick one, or let us choose.
            </p>
          }
          footer={
            <Link href="/areas" className="text-sm text-white/75 underline underline-offset-8 hover:text-white">
              See all {allAreas.length} areas
            </Link>
          }
        >
          {orderedAreas.map((area) => {
            const count = counts.get(area.slug) ?? 0;
            return (
              <li key={area.slug} className="w-[68vw] shrink-0 snap-start sm:w-[38vw] lg:w-[23vw] xl:w-[18.5rem]">
                <AreaTile
                  area={area}
                  note={count > 0 ? `${count} places` : regionLabel[area.region]}
                  sizes="(min-width: 1280px) 296px, (min-width: 1024px) 23vw, (min-width: 640px) 38vw, 68vw"
                />
              </li>
            );
          })}
        </AreaCarousel>
      </section>

      {factsVenue && (
        <section className="bg-raised">
          <div className="mx-auto grid max-w-7xl gap-12 px-4 py-24 sm:px-8 sm:py-32 lg:grid-cols-2 lg:gap-24">
            <div className="max-w-md">
              <h2 className="text-title font-light">Know before you go.</h2>
              <p className="mt-6 text-ash">
                The nearest Tube, what you&apos;ll spend and when it closes. All there before you book.
              </p>
            </div>
            <div>
              <p className="mb-4 flex items-baseline gap-3">
                <Link href={`/venues/${factsVenue.slug}`} className="font-display text-2xl font-light hover:underline">
                  {factsVenue.name}
                </Link>
                <span className="text-sm text-ash">{getArea(factsVenue.areaSlug)?.name}</span>
              </p>
              <VenueFacts venue={factsVenue} weekday={SATURDAY} />
            </div>
          </div>
        </section>
      )}

      {/* The section colours alternate, so this one is raised when the venue facts aren't shown. */}
      <section className={factsVenue ? undefined : "bg-raised"}>
        <div className="mx-auto grid max-w-7xl gap-14 px-4 py-24 sm:px-8 sm:py-32 lg:grid-cols-2 lg:gap-24">
          <div className="max-w-lg">
            <h2 className="text-title font-light">Picked for you.</h2>
            <p className="mt-6 text-ash">
              Every place is chosen around your group, your budget and the kind of night you&apos;re after. Tap any venue
              on your plan to see why we picked it.
            </p>
          </div>
          {picked?.venue && (
            <VenueDetailsPreview venue={picked.venue} reason={picked.reason!} raised={Boolean(factsVenue)} />
          )}
        </div>
      </section>
    </>
  );
}

/** What opens when a guest taps a venue on their plan (venue-sheet.tsx), as a still: same order, same words. */
function VenueDetailsPreview({ venue, reason, raised }: { venue: Venue; reason: string; raised: boolean }) {
  const facts = [venueTypeLabel[venue.type], getArea(venue.areaSlug)?.name, priceLine(venue)].filter(Boolean).join(" · ");
  const tags = venueTagLabels(venue, [...wantedTags(exampleAnswers), ...impliedTags(exampleAnswers)], 6);
  const sections = [
    ["Why we picked it", reason],
    ["Dress code", venue.dressCode],
    ["Open on Saturday", venue.hours.length ? hoursLine(venue.hours, SATURDAY) : undefined],
    ["Address", venue.address],
  ].filter((x): x is [string, string] => Boolean(x[1]));
  return (
    <figure>
      <figcaption className="sr-only">An example of the details shown for each venue on a plan</figcaption>
      <div className={`rounded-3xl border border-line px-6 pt-3 pb-8 sm:px-8 ${raised ? "bg-raised" : "bg-black"}`}>
        <span aria-hidden className="mx-auto block h-1 w-10 rounded-full bg-white/25" />
        <h3 className="mt-6 font-display text-3xl leading-tight font-light">
          <Link href={`/venues/${venue.slug}`} className="hover:underline">
            {venue.name}
          </Link>
        </h3>
        <p className="mt-2 text-ash">{facts}</p>
        {tags.length > 0 && (
          <ul className="mt-5 flex flex-wrap gap-1.5">
            {tags.map((t) => (
              <li key={t} className="rounded-full border border-white/20 px-3 py-1 text-sm text-white/85">
                {t}
              </li>
            ))}
          </ul>
        )}
        {sections.map(([title, text]) => (
          <div key={title} className="mt-7">
            <h4 className="text-xs tracking-[0.25em] text-ash">{title.toUpperCase()}</h4>
            <p className="mt-2 font-light text-white/90">{text}</p>
          </div>
        ))}
      </div>
    </figure>
  );
}
