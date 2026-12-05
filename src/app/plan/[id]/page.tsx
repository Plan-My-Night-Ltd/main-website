import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { BookedToggle } from "@/components/booked-toggle";
import { CopyLinkButton } from "@/components/copy-link-button";
import { NightLine } from "@/components/night-line";
import { OutboundLink } from "@/components/outbound-link";
import { PhotoHero } from "@/components/photo-hero";
import { SavePlan } from "@/components/save-plan";
import { SignupGate } from "@/components/signup-gate";
import { button } from "@/components/ui";
import { isAdminEmail } from "@/lib/admin";
import { CurationWatcher } from "@/components/curation-watcher";
import { curateNight, curationPending, sharedCuration } from "@/lib/ai/curate";
import { bookingFact, bookingTarget } from "@/lib/booking/links";
import { clock, friendlyTime, londonToday, longDate, priceLine } from "@/lib/format";
import { budgetBand, decodeAnswers, encodeAnswers, stopLabel, type Answers, type Stop } from "@/lib/plan/answers";
import { buildPlan, type Curated, type ExtraCard, type Plan, type PlannedStop } from "@/lib/plan/build";
import { searchKey, whereLabel } from "@/lib/plan/describe";
import { isSharedLink, sharePath } from "@/lib/plan/share";
import { photo, type Photo } from "@/lib/photos";
import { authConfigured } from "@/lib/supabase/env";
import { serverSupabase } from "@/lib/supabase/server";
import type { Venue } from "@/lib/types";
import { getArea, listAreas, planCandidates, usingSampleData } from "@/lib/venues";

export const metadata: Metadata = {
  title: "Your night",
  robots: { index: false },
};

// Who is looking at the plan: the signed-in person (if any), and which venues
// they've already marked as booked for this night.
async function planViewer(nightDate: string) {
  const supabase = await serverSupabase();
  const user = supabase ? (await supabase.auth.getUser()).data.user : null;
  if (!supabase || !user) return { user: null, booked: new Set<string>() };
  const { data: bookings } = await supabase
    .from("bookings")
    .select("venue_slug")
    .eq("night_date", nightDate)
    .returns<{ venue_slug: string }[]>();
  return { user, booked: new Set((bookings ?? []).map((b) => b.venue_slug)) };
}

export default async function PlanResultPage(props: PageProps<"/plan/[id]">) {
  const [{ id }, query] = await Promise.all([props.params, props.searchParams]);
  const answers = decodeAnswers(id);
  if (!answers) notFound();

  const [candidates, viewer] = await Promise.all([planCandidates(answers), planViewer(answers.date)]);
  const sharedLink = isSharedLink(id, query.s);
  // Opened from the Control Center to see someone else's plan: don't save it to the admin's own account.
  const adminView = query.admin === "1" && isAdminEmail(viewer.user?.email);

  // Claude's picks, for signed-in people only. Usually already stored by the time
  // they get here (sign-up and "Show my night" start it). A run already under way
  // isn't waited for: the scored plan shows now and CurationWatcher swaps Claude's
  // picks in when they land. A search nobody has started yet waits up to 2.5s.
  // Friends on a shared link and the admin get stored reasons only, never a new AI call.
  const curated: Curated | null =
    viewer.user && !adminView
      ? await curateNight(viewer.user.id, answers, 2500, 0)
      : sharedLink || adminView
        ? await sharedCuration(answers)
        : null;
  const stillCurating = Boolean(viewer.user && !adminView && !curated && (await curationPending(viewer.user.id, answers)));
  const plan = buildPlan(answers, candidates, listAreas(), londonToday(), curated ?? undefined);
  const filledStops = plan.stops.filter((s) => s.venue);
  const hasAnyVenue = filledStops.length > 0;
  const firstVenueArea = filledStops[0]?.venue?.areaSlug;
  const heroPhoto = photo(getArea(answers.area) ? answers.area : (firstVenueArea ?? "hero-street"));
  const swapHref = (stop: PlannedStop, slug: string) => {
    const swapped: Answers = {
      ...answers,
      swaps: { ...answers.swaps, [stop.stop]: slug },
    };
    return `/plan/${encodeAnswers(swapped)}`;
  };

  // Signed-out guests see an outline of the night and a sign-up pop-up, unless a
  // friend shared the plan with them. The venues themselves never reach their browser.
  // An empty plan isn't worth signing up for, so that shows as normal.
  const locked = authConfigured && !viewer.user && hasAnyVenue && !sharedLink;
  // The shared link pins the venues shown here, so friends see the same night.
  const pinned: Answers = {
    ...answers,
    swaps: Object.fromEntries(filledStops.map((s) => [s.stop, s.venue!.slug])),
  };
  const shareKey = hasAnyVenue ? encodeAnswers(pinned) : id;

  if (locked) {
    const count = filledStops.length;
    const summary = `${count} ${count === 1 ? "stop" : "stops"} in ${whereLabel(answers.area)} on ${longDate(answers.date)}, from ${friendlyTime(clock(filledStops[0].arrive))}.`;
    return (
      <>
        <PlanHero answers={answers} heroPhoto={heroPhoto} />
        <div className="mx-auto max-w-7xl px-4 pt-16 pb-24 sm:px-8 sm:pt-20 sm:pb-32">
          <PlanTeaser stops={filledStops} />
        </div>
        <SignupGate next={`/plan/${id}`} summary={summary} editHref={`/plan?edit=${id}`} planKey={id} />
      </>
    );
  }

  return (
    <>
      <PlanHero answers={answers} heroPhoto={heroPhoto}>
        <div className="mt-8 flex flex-wrap gap-3">
          <CopyLinkButton path={sharePath(shareKey)} />
          <Link href={`/plan?edit=${id}`} className={button.ghost}>
            Change answers
          </Link>
        </div>
        <div className="mt-5 min-h-5">
          {adminView ? (
            <p className="text-sm text-white/70">Viewing as admin. This plan isn&apos;t saved to your account.</p>
          ) : (
            <SavePlan planKey={id} searchKey={searchKey(answers)} answers={answers} />
          )}
        </div>
      </PlanHero>

      <div
        className={`mx-auto px-4 pt-16 pb-24 sm:px-8 sm:pt-20 sm:pb-32 ${hasAnyVenue ? "max-w-3xl" : "grid max-w-7xl gap-16 lg:grid-cols-[1.4fr_1fr] lg:gap-24"}`}
      >
        <section aria-label="Itinerary">
          {stillCurating && <CurationWatcher planKey={id} />}
          {plan.intro && <p className="mb-12 max-w-xl text-xl font-light text-white/85">{plan.intro}</p>}
          <NightLine
            stops={plan.stops}
            renderDetails={(s) => (
              <div className="mt-4 max-w-xl">
                {s.note && (
                  <div className="mb-5 rounded-2xl border border-line bg-white/[0.03] px-5 py-4">
                    <p className="text-sm leading-relaxed text-white/80">{s.note.line}</p>
                    {s.note.venue && (
                      <Link
                        href={swapHref(s, s.note.venue.slug)}
                        scroll={false}
                        className="mt-2 inline-block text-sm text-white underline underline-offset-4 hover:no-underline"
                      >
                        Go for {s.note.venue.name} anyway
                      </Link>
                    )}
                  </div>
                )}
                {s.reason && <p className="font-light text-white/85">{s.reason}</p>}
                {stopFacts(s.venue!) && <p className="mt-3 text-sm text-ash">{stopFacts(s.venue!)}</p>}
                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <BookingLink venue={s.venue!} stop={s.stop} planKey={id} answers={answers} />
                  <BookedToggle
                    booking={{
                      venueSlug: s.venue!.slug,
                      nightDate: answers.date,
                      stop: s.stop,
                      partySize: answers.partySize,
                      planKey: id,
                    }}
                    initialBooked={viewer.booked.has(s.venue!.slug)}
                    signedIn={Boolean(viewer.user)}
                    loginHref={`/login?next=${encodeURIComponent(`/plan/${id}`)}`}
                  />
                </div>
                {s.alternatives.length > 0 && (
                  <details className="group mt-6">
                    <summary className="inline-flex cursor-pointer list-none items-center gap-2 rounded-full border border-white/30 px-4 py-2 text-sm text-white/85 transition-colors hover:border-white hover:text-white [&::-webkit-details-marker]:hidden">
                      Swap {stopLabel[s.stop].toLowerCase()}
                      <svg aria-hidden viewBox="0 0 12 12" className="size-3 transition-transform group-open:rotate-180">
                        <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                      </svg>
                    </summary>
                    <ul className="mt-4 space-y-2">
                      {s.alternatives.map((alt) => (
                        <li key={alt.slug}>
                          <Link
                            href={swapHref(s, alt.slug)}
                            scroll={false}
                            className="block rounded-2xl border border-line px-5 py-4 transition-colors hover:border-white/50 hover:bg-white/[0.03]"
                          >
                            <span className="flex items-baseline justify-between gap-4">
                              <span className="text-lg font-light">{alt.name}</span>
                              {priceLine(alt) && <span className="shrink-0 text-sm text-ash">{priceLine(alt)}</span>}
                            </span>
                            <span className="mt-1 line-clamp-2 block text-sm text-ash">
                              {[alt.rooftop ? "Rooftop" : "", getArea(alt.areaSlug)?.name].filter(Boolean).join(", ")}. {alt.description}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}
            renderEmpty={() => (
              <p className="mt-1 max-w-md text-ash">
                Nothing we&apos;ve checked fits this slot yet.{" "}
                <Link href={`/plan?edit=${id}`} className="text-white underline underline-offset-4">
                  Try another area or budget
                </Link>
                .
              </p>
            )}
          />
          {plan.extra && <ExtraCardView extra={plan.extra} plan={plan} planKey={id} swapHref={swapHref} />}
          <p className="text-sm text-ash">
            Times include travel between stops. Walking times are estimates.
            {!usingSampleData && " Venue details come from Foursquare unless we've checked the place ourselves."}
          </p>
        </section>

        {!hasAnyVenue && (
          <aside className="lg:sticky lg:top-8 lg:self-start">
            <div className="border border-line p-6 sm:p-9">
              <h2 className="text-2xl font-light">We couldn&apos;t fill this night yet</h2>
              <p className="mt-3 text-ash">Our list is still growing. A wider area or budget usually finds something.</p>
              <Link href={`/plan?edit=${id}`} className={`${button.light} mt-6`}>
                Change answers
              </Link>
            </div>
          </aside>
        )}
      </div>
    </>
  );
}

function PlanHero({ answers, heroPhoto, children }: { answers: Answers; heroPhoto?: Photo; children?: ReactNode }) {
  return (
    <PhotoHero photo={heroPhoto} height="short">
      <h1 className="text-display font-light">Your night</h1>
      <p className="mt-4 text-lg font-light text-white/80">
        {longDate(answers.date)} in {whereLabel(answers.area)}. {answers.partySize} {answers.partySize === 1 ? "person" : "people"},{" "}
        <span className="whitespace-nowrap">{budgetBand(answers).label.replace(/^U/, "u")} a head</span>.
      </p>
      {children}
    </PhotoHero>
  );
}

// The shape of the night behind the sign-up pop-up: real times and stop types,
// blurred bars where the venues go. Deliberately contains no venue details.
function PlanTeaser({ stops }: { stops: PlannedStop[] }) {
  const cols = "grid grid-cols-[4.25rem_1.25rem_1fr] gap-x-3 sm:grid-cols-[5rem_1.25rem_1fr] sm:gap-x-4";
  return (
    <ol aria-hidden className="pointer-events-none max-w-3xl select-none">
      {stops.map((s, i) => (
        <li key={s.stop} className={cols}>
          <time className="pt-0.5 text-right text-[0.9375rem] font-light sm:text-base">{friendlyTime(clock(s.arrive))}</time>
          <span className="flex flex-col items-center">
            <span className="mt-2 size-3 shrink-0 rounded-full border border-white bg-black" />
            {i < stops.length - 1 && <span className="w-px flex-1 bg-white/70" />}
          </span>
          <div className="pb-14">
            <p className="text-sm text-ash">{stopLabel[s.stop]}</p>
            <div className="mt-2 h-8 w-[min(18rem,80%)] rounded-full bg-white/25 blur-md" />
            <div className="mt-3 h-4 w-[min(12rem,60%)] rounded-full bg-white/10 blur-md" />
            <div className="mt-5 h-16 max-w-xl rounded bg-white/5 blur-lg" />
          </div>
        </li>
      ))}
    </ol>
  );
}

// Booking goes straight to the venue: its booking page as it is (the guest picks the
// time there), otherwise its own website, otherwise Google Maps so people can still
// find it. Each tap is counted for the Control Center.
function BookingLink({ venue, answers, stop, planKey }: { venue: Venue; answers: Answers; stop: Stop; planKey: string }) {
  const target = bookingTarget(venue);
  return (
    <OutboundLink
      href={target.href}
      className={target.kind === "maps" ? button.ghost : button.light}
      click={{
        venueSlug: venue.slug,
        kind: target.kind,
        platform: target.platform,
        source: "plan",
        stop,
        nightDate: answers.date,
        partySize: answers.partySize,
        planKey,
      }}
    >
      {target.label}
      <span className="sr-only"> for {venue.name} (opens in a new tab)</span>
    </OutboundLink>
  );
}

// The one optional card at the end of the night: a step up, or a way to save.
function ExtraCardView({
  extra,
  plan,
  planKey,
  swapHref,
}: {
  extra: ExtraCard;
  plan: Plan;
  planKey: string;
  swapHref: (stop: PlannedStop, slug: string) => string;
}) {
  const stop = plan.stops.find((s) => s.stop === extra.stop)!;
  const sameVenue = stop.venue?.slug === extra.venue.slug;
  return (
    <aside className="mb-12 max-w-xl rounded-2xl border border-line p-6 sm:p-8">
      <p className="text-xs tracking-[0.3em] text-ash">{extra.kind === "upgrade" ? "MAKE IT BIGGER" : "SAVE A LITTLE"}</p>
      <p className="mt-3 text-lg font-light">{extra.line}</p>
      <div className="mt-5 flex flex-wrap gap-3">
        {sameVenue ? (
          <BookingLink venue={extra.venue} stop={extra.stop} planKey={planKey} answers={plan.answers} />
        ) : (
          <Link href={swapHref(stop, extra.venue.slug)} scroll={false} className={button.ghost}>
            Swap to {extra.venue.name}
          </Link>
        )}
      </div>
    </aside>
  );
}

// "About £55 a head. Smart casual. Book ahead." Only what's known about the venue.
function stopFacts(venue: Venue): string {
  return [venue.rooftop ? "Rooftop" : "", priceLine(venue), venue.dressCode, bookingFact(venue)]
    .filter(Boolean)
    .map((f) => `${f}.`)
    .join(" ");
}
