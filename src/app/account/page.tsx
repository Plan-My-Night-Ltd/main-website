import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { removeSavedPlan } from "@/app/account/actions";
import { AccountTabs } from "@/components/account-tabs";
import { AreaTile } from "@/components/area-tile";
import { DeleteAccount } from "@/components/delete-account";
import { NightLine } from "@/components/night-line";
import { DoneLabel } from "@/components/stop-card";
import { button } from "@/components/ui";
import { contactEmail } from "@/lib/contact";
import { launchAreaSlugs } from "@/lib/data/areas";
import { londonToday, longDate, venueTypeLabel } from "@/lib/format";
import { savedCuration } from "@/lib/ai/curate";
import { bookingsAt, isWalkIn } from "@/lib/booking/links";
import { decodeAnswers, encodeAnswers, type Answers } from "@/lib/plan/answers";
import { nightStatuses, withBookings, type NightBooking } from "@/lib/plan/bookings";
import { holidayOn } from "@/lib/plan/holidays";
import { buildPlan, pinnedVenues, type Plan } from "@/lib/plan/build";
import { nightShape, whereLabel } from "@/lib/plan/describe";
import { photo, type Photo } from "@/lib/photos";
import { serverSupabase } from "@/lib/supabase/server";
import type { Area, Venue } from "@/lib/types";
import { getArea, getVenuesBySlugs, listAreas, planCandidates } from "@/lib/venues";

export const metadata: Metadata = {
  title: "Your nights",
  robots: { index: false },
};

type SavedPlan = { id: string; plan_key: string; answers: Answers; night_date: string; area: string; updated_at: string };
type Visit = { venue_slug: string; visited_on: string };
type Place = { slug: string; date: string; booked: boolean };
/** As NightStatus, with the venues' names: those booked, and those sorted (booked or a walk-in). */
type NightDone = { booked: string[]; sorted: string[]; stopsBooked: number; stopsSorted: number; stops: number; allSet: boolean };

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

function greeting(): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: "Europe/London" }).format(new Date()),
  );
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function people(n: number): string {
  return `${n} ${n === 1 ? "person" : "people"}`;
}

function shortDate(iso: string, withYear = false): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
    weekday: withYear ? undefined : "short",
    day: "numeric",
    month: "short",
    year: withYear ? "numeric" : undefined,
    timeZone: "UTC",
  });
}

/** A plan's area as a photo: the neighbourhood itself, or a London street for "anywhere" and regions. */
function areaPhoto(area: string): Photo | undefined {
  return photo(getArea(area) ? area : "hero-street");
}

export default async function AccountPage(props: PageProps<"/account">) {
  const supabase = await serverSupabase();
  const user = supabase ? (await supabase.auth.getUser()).data.user : null;
  if (!supabase || !user) redirect("/signup?next=/account");

  const initialTab = (await props.searchParams).tab === "places" ? "places" : "nights";

  const [{ data: profile }, { data: plans }, { data: visits }, { data: bookings }] = await Promise.all([
    supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle<{ display_name: string | null }>(),
    supabase
      .from("saved_plans")
      .select("id, plan_key, answers, night_date, area, updated_at")
      // Newest plan first (spec 12.7): the night just planned is at the top.
      .order("created_at", { ascending: false })
      .limit(50)
      .returns<SavedPlan[]>(),
    supabase.from("visits").select("venue_slug, visited_on").returns<Visit[]>(),
    supabase.from("bookings").select("venue_slug, night_date, stop, plan_key").returns<NightBooking[]>(),
  ]);

  const today = londonToday();
  const allPlans = plans ?? []; // newest first
  // My nights order (spec 12.7): the night made most recently, then the other nights to
  // come by date, then past nights, latest first.
  const [newest, ...later] = allPlans.filter((p) => p.night_date >= today);
  const upcoming = newest ? [newest, ...later.sort((a, b) => a.night_date.localeCompare(b.night_date))] : [];
  const past = allPlans.filter((p) => p.night_date < today).sort((a, b) => b.night_date.localeCompare(a.night_date));
  // The big card is the newest night still to come; the line above it counts down to the soonest.
  const next = upcoming[0];
  const soonest = upcoming.reduce<SavedPlan | undefined>((s, p) => (!s || p.night_date < s.night_date ? p : s), undefined);

  // Places they've been: venues marked as visited, plus venues booked once the night has passed.
  const places = new Map<string, Place>();
  for (const v of visits ?? []) places.set(v.venue_slug, { slug: v.venue_slug, date: v.visited_on, booked: false });
  for (const b of (bookings ?? []).filter((b) => b.night_date < today)) {
    const known = places.get(b.venue_slug);
    places.set(b.venue_slug, {
      slug: b.venue_slug,
      date: known && known.date > b.night_date ? known.date : b.night_date,
      booked: true,
    });
  }
  const placeList = [...places.values()].sort((a, b) => b.date.localeCompare(a.date));

  // Every night's venues, where its link pins them: a walk-in counts as sorted in the list too.
  const nights = allPlans.map((p) => ({ id: p.id, night_date: p.night_date, answers: decodeAnswers(p.plan_key) ?? p.answers }));
  const pinned = nights.flatMap((n) => Object.values(n.answers.swaps ?? {}));
  const [venueList, nextPlan] = await Promise.all([
    getVenuesBySlugs([...new Set([...places.keys(), ...(bookings ?? []).map((b) => b.venue_slug), ...pinned])]),
    next ? safeBuild(next, user.id, bookings ?? []) : null,
  ]);
  const venues = new Map(venueList.map((v) => [v.slug, v]));
  const statuses = nightStatuses(nights, bookings ?? [], (slug) => {
    const venue = venues.get(slug);
    return Boolean(venue && bookingsAt(venue) === "walk-in");
  });
  const done = new Map<string, NightDone>();
  const named = (names: (string | undefined)[]) => names.filter((n): n is string => Boolean(n));
  for (const [id, { booked: slugs, sorted, ...status }] of statuses) {
    const booked = named(slugs.map((slug) => venues.get(slug)?.name));
    if (!booked.length) continue;
    const sortedNames = named(sorted.map((s) => s.own ?? venues.get(s.slug ?? "")?.name));
    done.set(id, { ...status, booked, sorted: sortedNames, stopsSorted: sorted.length });
  }

  // Your London: neighbourhoods they've actually been out in, and where to try next
  // (their usual part of town first, then our launch neighbourhoods).
  const areas = listAreas();
  const explored = new Set(
    placeList.map((p) => venues.get(p.slug)?.areaSlug).filter((slug): slug is string => Boolean(slug && getArea(slug))),
  );
  const usualRegion = getArea(allPlans[0]?.area ?? "")?.region;
  const rank = (a: Area) => (a.region === usualRegion ? 0 : 2) + (launchAreaSlugs.includes(a.slug) ? 0 : 1);
  const planned = new Set(allPlans.map((p) => p.area));
  const suggestions = areas
    .filter((a) => !explored.has(a.slug) && !planned.has(a.slug))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, 8);

  const firstName = (profile?.display_name || (user.user_metadata?.full_name as string | undefined) || "").trim().split(/\s+/)[0];
  const daysAway = next ? daysBetween(today, next.night_date) : 0;
  const whenLabel = daysAway === 0 ? "Tonight" : daysAway === 1 ? "Tomorrow" : `In ${daysAway} days`;
  const soonestDays = soonest ? daysBetween(today, soonest.night_date) : 0;
  const intro = soonest
    ? soonestDays === 0
      ? "Your night out is tonight."
      : soonestDays === 1
        ? "Your night out is tomorrow."
        : `${soonestDays} days until your next night out.`
    : past.length > 0
      ? "Nothing planned yet. Where to next?"
      : "Your first night out is a few questions away.";

  const nightsPanel = (
    <>
      {allPlans.length === 0 && <Empty>Every night you plan is saved here, with the venues you mark as booked.</Empty>}
      {upcoming.length > (nextPlan ? 1 : 0) && (
        <NightList
          heading={nextPlan ? "Also coming up" : "Coming up"}
          plans={nextPlan ? upcoming.slice(1) : upcoming}
          done={done}
        />
      )}
      {nextPlan && upcoming.length === 1 && past.length === 0 && (
        <Empty>Your night is above. Every night you plan is kept here, the newest at the top.</Empty>
      )}
      {past.length > 0 && <NightList heading="Past nights" plans={past} done={done} past />}
    </>
  );

  const placesPanel =
    placeList.length === 0 ? (
      <Empty>
        Tap &ldquo;Mark as booked&rdquo; on your plan and the venue appears here once the night has passed. You can also
        mark places from any venue&apos;s page.
      </Empty>
    ) : (
      <ul className="divide-y divide-line border-y border-line">
        {placeList.map((p) => (
          <PlaceRow key={p.slug} place={p} venue={venues.get(p.slug)} />
        ))}
      </ul>
    );

  return (
    <div className="mx-auto max-w-3xl px-4 pt-10 pb-16 sm:px-8 sm:pt-16 sm:pb-24">
      <header>
        <h1 className="text-title font-light">
          {greeting()}
          {firstName ? `, ${firstName}` : ""}.
        </h1>
        <p className="mt-2 text-ash">{intro}</p>
      </header>

      {next && nextPlan ? (
        <>
          <NextNight
            when={whenLabel}
            saved={next}
            plan={nextPlan}
            booked={new Set((bookings ?? []).filter((b) => b.night_date === next.night_date).map((b) => b.venue_slug))}
          />
          <Link href="/plan" className={`${button.light} mt-6 w-full sm:w-auto`}>
            Plan a night
          </Link>
        </>
      ) : (
        <PlanPrompt suggestion={suggestions[0]} />
      )}

      <div className="mt-14">
        <AccountTabs
          initial={initialTab}
          tabs={[
            { id: "nights", label: "Your nights", count: allPlans.length, content: nightsPanel },
            { id: "places", label: "Places you've been", count: placeList.length, content: placesPanel },
          ]}
        />
      </div>

      <YourLondon exploredCount={explored.size} total={areas.length} suggestions={suggestions} />

      <div className="mt-16 space-y-6 border-t border-line pt-6">
        <p className="text-sm text-ash">
          Questions about a booking or your account?{" "}
          <a href={`mailto:${contactEmail}`} className="text-white/85 underline underline-offset-4 hover:text-white">
            Email us
          </a>
          .
        </p>
        <DeleteAccount />
      </div>
    </div>
  );
}

// The next night is rebuilt from its saved answers so it shows the venues as they
// are now: the same venues, Claude's picks and moved booking times as the plan page. If that fails (say, the venue list is briefly unavailable), the
// dashboard still loads and the night appears in the list instead.
async function safeBuild(saved: SavedPlan, userId: string, bookings: NightBooking[]): Promise<Plan | null> {
  try {
    const answers = withBookings(decodeAnswers(saved.plan_key) ?? saved.answers, bookings);
    const [candidates, curated] = await Promise.all([planCandidates(answers), savedCuration(userId, answers)]);
    const plan = buildPlan(answers, candidates, listAreas(), londonToday(), curated ?? undefined);
    return plan.stops.some((s) => s.venue) ? plan : null;
  } catch {
    return null;
  }
}

function NextNight({ when, saved, plan, booked }: { when: string; saved: SavedPlan; plan: Plan; booked: Set<string> }) {
  const venueStops = plan.stops.filter((s) => s.venue);
  // Sorted, as on the plan (spec 13.2): booked, or a walk-in.
  const sortedCount = venueStops.filter((s) => booked.has(s.venue!.slug) || isWalkIn(s.venue!, s.stop, plan.answers)).length;
  const allSet = sortedCount > 0 && sortedCount === venueStops.length;
  const holiday = holidayOn(saved.night_date);
  // Opens exactly the night shown here.
  const planKey = encodeAnswers({ ...plan.answers, swaps: pinnedVenues(venueStops) });
  const p = areaPhoto(saved.area);
  return (
    // Every stop sorted: the card gets the gold edge a booked stop has on the plan (spec 13.7).
    <section aria-labelledby="next-night" className={`mt-8 overflow-hidden rounded-2xl border bg-raised ${allSet ? "border-gold/70" : "border-line"}`}>
      <div className="relative isolate flex h-48 items-end sm:h-60">
        {p && <Image src={p.src} alt="" fill priority sizes="(min-width: 768px) 48rem, 100vw" className="photo -z-10 object-cover" />}
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-raised via-raised/55 to-black/10" />
        <div className="px-5 pb-5 sm:px-8 sm:pb-6">
          <p className="text-sm text-white/75">{when}</p>
          <h2 id="next-night" className="mt-0.5 font-display text-2xl font-light sm:text-3xl">
            {longDate(saved.night_date)} in {whereLabel(saved.area)}
          </h2>
          <p className="mt-1 text-sm text-white/75">
            {nightShape(saved.answers)}, {people(saved.answers.partySize)}
          </p>
        </div>
      </div>
      <div className="px-5 pt-7 pb-4 sm:px-8">
        <NightLine
          stops={plan.stops}
          size="compact"
          renderDetails={(s) =>
            s.venue!.own ? null : booked.has(s.venue!.slug) ? (
              <p className="mt-1 inline-flex items-center gap-1.5 text-sm text-gold">
                <Tick />
                Booked
              </p>
            ) : isWalkIn(s.venue!, s.stop, plan.answers) ? (
              <p className="mt-1 inline-flex items-center gap-1.5 text-sm text-gold">
                <Tick />
                Walk-in
              </p>
            ) : null
          }
        />
        {holiday && <p className="mt-5 text-sm leading-relaxed text-white/80">{holiday.line}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line px-5 py-4 sm:px-8">
        {allSet ? <DoneLabel>All set</DoneLabel> : <SortedMeter sorted={sortedCount} total={venueStops.length} />}
        <Link href={`/plan/${planKey}`} className={button.ghost}>
          Open plan
        </Link>
      </div>
    </section>
  );
}

// One short bar per venue, gold once it's sorted, in the plan page's own words.
function SortedMeter({ sorted, total }: { sorted: number; total: number }) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex gap-1" aria-hidden>
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={`h-1 w-5 rounded-full ${i < sorted ? "bg-gold" : "bg-white/20"}`} />
        ))}
      </span>
      <span className="text-sm text-ash">
        {sorted} of {total} sorted
      </span>
    </div>
  );
}

// No night coming up: a photo card that starts the next one.
function PlanPrompt({ suggestion }: { suggestion?: Area }) {
  const p = (suggestion && photo(suggestion.slug)) ?? photo("hero-street");
  return (
    <section aria-labelledby="plan-next" className="mt-8 overflow-hidden rounded-2xl border border-line bg-raised">
      <div className="relative isolate flex h-44 items-end sm:h-56">
        {p && <Image src={p.src} alt="" fill priority sizes="(min-width: 768px) 48rem, 100vw" className="photo -z-10 object-cover" />}
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-raised via-raised/55 to-black/10" />
        <h2 id="plan-next" className="px-5 pb-4 font-display text-2xl font-light sm:px-8 sm:pb-5 sm:text-3xl">
          Plan your next night
        </h2>
      </div>
      <div className="px-5 pb-6 sm:px-8 sm:pb-8">
        <p className="max-w-sm text-ash">Where next? It only takes a minute.</p>
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <Link href="/plan" className={button.light}>
            Plan a night
          </Link>
          {suggestion && (
            <Link href={`/plan?area=${suggestion.slug}`} className={button.ghost}>
              Try {suggestion.name}
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}

function NightList({
  heading,
  plans,
  done,
  past = false,
}: {
  heading: string;
  plans: SavedPlan[];
  done: Map<string, NightDone>;
  past?: boolean;
}) {
  return (
    <div className="mt-10 first:mt-0">
      <h3 className="text-sm text-ash">{heading}</h3>
      <ul className="mt-3 divide-y divide-line border-y border-line">
        {plans.map((p) => {
          const status = done.get(p.id);
          return (
            <li key={p.id} className="flex items-center gap-3">
              <Link href={`/plan/${p.plan_key}`} className="group flex min-w-0 flex-1 items-center gap-4 py-3">
                <Thumb photo={areaPhoto(p.area)} dim={past} />
                <span className="min-w-0">
                  <span className="block text-sm text-ash">{shortDate(p.night_date)}</span>
                  <span className="block truncate text-lg leading-snug font-light underline-offset-[6px] group-hover:underline">
                    {whereLabel(p.area)}
                  </span>
                  <span className="block truncate text-sm text-ash">
                    {nightShape(p.answers)}, {people(p.answers.partySize)}
                  </span>
                  {status && (
                    // Gold means nothing's left to do: every stop sorted, or the night has been.
                    <span
                      className={`mt-0.5 flex items-center gap-1.5 text-sm ${status.allSet || past ? "text-gold" : "text-white/85"}`}
                    >
                      {(status.allSet || past) && <Tick />}
                      <span className="truncate">
                        {past || !status.stopsBooked
                          ? "Booked: "
                          : status.allSet
                            ? "All set: "
                            : `${status.stopsSorted} of ${status.stops} sorted: `}
                        {(past || !status.stopsBooked ? status.booked : status.sorted).join(", ")}
                      </span>
                    </span>
                  )}
                </span>
              </Link>
              {past ? (
                <Link
                  href={`/plan?edit=${p.plan_key}`}
                  className="shrink-0 rounded-full border border-white/35 px-3.5 py-1.5 text-sm text-white transition-colors hover:border-white"
                >
                  Plan again
                </Link>
              ) : (
                <form action={removeSavedPlan}>
                  <input type="hidden" name="id" value={p.id} />
                  <button
                    type="submit"
                    aria-label={`Remove ${longDate(p.night_date)} in ${whereLabel(p.area)}`}
                    className="flex size-11 items-center justify-center text-ash transition-colors hover:text-white"
                  >
                    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
                      <path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
                    </svg>
                  </button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PlaceRow({ place, venue }: { place: Place; venue?: Venue }) {
  return (
    <li>
      <Link href={`/venues/${place.slug}`} className="group flex items-center gap-4 py-3">
        <Thumb photo={venue ? areaPhoto(venue.areaSlug) : undefined} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-lg leading-snug font-light underline-offset-[6px] group-hover:underline">
            {venue?.name ?? place.slug}
          </span>
          {venue && (
            <span className="block truncate text-sm text-ash">
              {venueTypeLabel[venue.type]} in {getArea(venue.areaSlug)?.name}
            </span>
          )}
          <span className={`mt-0.5 flex items-center gap-1.5 text-sm ${place.booked ? "text-gold" : "text-white/85"}`}>
            {place.booked && <Tick />}
            {place.booked ? "Booked" : "Visited"}, {shortDate(place.date, true)}
          </span>
        </span>
      </Link>
    </li>
  );
}

function YourLondon({ exploredCount, total, suggestions }: { exploredCount: number; total: number; suggestions: Area[] }) {
  return (
    <section aria-labelledby="your-london" className="mt-20">
      <h2 id="your-london" className="text-title font-light">
        Your London
      </h2>
      <p className="mt-2 text-ash">
        {exploredCount === 0
          ? "Mark venues as booked, and the areas you've been out in add up here."
          : `You've been out in ${exploredCount} of ${total} areas.`}
      </p>
      <div
        className="mt-5 h-px bg-line"
        role="meter"
        aria-label="Areas you've been out in"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={exploredCount}
      >
        <div className="h-px bg-white" style={{ width: `${(exploredCount / total) * 100}%` }} />
      </div>

      {suggestions.length > 0 && (
        <>
          <h3 className="mt-10 text-sm text-ash">{exploredCount === 0 ? "Where to start" : "Somewhere new"}</h3>
          <ul className="no-scrollbar -mx-4 mt-3 flex snap-x snap-mandatory gap-2 overflow-x-auto px-4 scroll-px-4 sm:-mx-8 sm:px-8 sm:scroll-px-8">
            {suggestions.map((a) => (
              <li key={a.slug} className="w-40 shrink-0 snap-start sm:w-48">
                <AreaTile area={a} href={`/plan?area=${a.slug}`} note="Plan a night here" sizes="12rem" />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

function Thumb({ photo: p, dim }: { photo?: Photo; dim?: boolean }) {
  return (
    <span className="relative size-16 shrink-0 overflow-hidden rounded-md bg-raised" aria-hidden>
      {p && <Image src={p.src} alt="" fill sizes="64px" className={`photo object-cover ${dim ? "opacity-60" : ""}`} />}
    </span>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="max-w-md text-ash">{children}</p>;
}

function Tick() {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden className="shrink-0">
      <path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
