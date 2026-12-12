import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";
import type { ReactNode } from "react";
import { PhotoHero } from "@/components/photo-hero";
import {
  JoinNight,
  PlanItinerary,
  PlanSaver,
  PlanShareButton,
  PlanStateProvider,
  PlanYourOwn,
  type PlanInit,
} from "@/components/plan-itinerary";
import { PlanReady } from "@/components/plan-loader";
import { SignupGate } from "@/components/signup-gate";
import { button } from "@/components/ui";
import { isAdminEmail } from "@/lib/admin";
import { authErrorFrom } from "@/lib/auth-errors";
import { CurationWatcher } from "@/components/curation-watcher";
import { aiConfigured } from "@/lib/ai/config";
import { curateNight, curationPending, sharedCuration } from "@/lib/ai/curate";
import { clock, friendlyTime, londonToday, longDate } from "@/lib/format";
import { budgetBand, decodeAnswers, encodeAnswers, stopLabel, type Answers } from "@/lib/plan/answers";
import { buildPlan, type Curated, type PlannedStop } from "@/lib/plan/build";
import { searchKey, shapeLabel, whereLabel } from "@/lib/plan/describe";
import { isSharedLink, sharePath } from "@/lib/plan/share";
import { photo, type Photo } from "@/lib/photos";
import { authConfigured } from "@/lib/supabase/env";
import { serverSupabase } from "@/lib/supabase/server";
import type { Venue } from "@/lib/types";
import { getArea, listAreas, planCandidates, usingSampleData } from "@/lib/venues";

// The title and description a shared link shows in WhatsApp, Messages and so on. The
// preview image is opengraph-image.tsx. No venue names: see the note there.
export async function generateMetadata(props: PageProps<"/plan/[id]">): Promise<Metadata> {
  const answers = decodeAnswers((await props.params).id);
  if (!answers) return { title: "Your night", robots: { index: false } };
  const title = `Our night out: ${longDate(answers.date)} in ${whereLabel(answers.area)}`;
  const description = `${shapeLabel(answers.stops)} for ${answers.partySize}, planned on Plan My Nights. See the plan.`;
  return {
    title: "Your night",
    description,
    robots: { index: false },
    openGraph: { title, description, type: "website", siteName: "Plan My Nights" },
    twitter: { card: "summary_large_image", title, description },
  };
}

// Who is looking at the plan: the signed-in person (if any), which venues they've
// already marked as booked for this night, and which version of it they confirmed.
async function planViewer(answers: Answers) {
  const supabase = await serverSupabase();
  const user = supabase ? (await supabase.auth.getUser()).data.user : null;
  if (!supabase || !user) return { user: null, booked: new Set<string>(), favourites: [] as string[], confirmedKey: null };
  const [{ data: bookings }, { data: favourites }, { data: saved }] = await Promise.all([
    supabase.from("bookings").select("venue_slug").eq("night_date", answers.date).returns<{ venue_slug: string }[]>(),
    // Empty (not an error) until the favourites migration is applied.
    supabase.from("favourites").select("venue_slug").returns<{ venue_slug: string }[]>(),
    // Null (an error, ignored) until the confirmed_nights migration is applied.
    supabase
      .from("saved_plans")
      .select("confirmed_key")
      .eq("search_key", searchKey(answers))
      .maybeSingle<{ confirmed_key: string | null }>(),
  ]);
  return {
    user,
    booked: new Set((bookings ?? []).map((b) => b.venue_slug)),
    favourites: (favourites ?? []).map((f) => f.venue_slug),
    confirmedKey: saved?.confirmed_key ?? null,
  };
}

/**
 * After the page has gone out: an account made in the last half hour, from a shared
 * plan. The client is made during the render, since cookies can't be read in after().
 */
function recordShareSignup(supabase: Supabase, userId: string, createdAt: string, planKey: string) {
  after(async () => {
    if (!supabase || Date.now() - Date.parse(createdAt) > 30 * 60_000) return;
    await supabase.from("plan_events").insert({ kind: "signup_from_share", plan_key: planKey, user_id: userId });
  });
}

type Supabase = Awaited<ReturnType<typeof serverSupabase>>;

export default async function PlanResultPage(props: PageProps<"/plan/[id]">) {
  const [{ id }, query] = await Promise.all([props.params, props.searchParams]);
  const answers = decodeAnswers(id);
  if (!answers) notFound();

  const [candidates, viewer] = await Promise.all([planCandidates(answers), planViewer(answers)]);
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

  // Someone who just made an account from "Join this night": counted once per person
  // (a unique index), after the page has gone out.
  if (query.joined === "1" && viewer.user) recordShareSignup(await serverSupabase(), viewer.user.id, viewer.user.created_at, id);
  const friendOnShare = sharedLink && !viewer.user;

  if (locked) {
    const count = filledStops.length;
    const summary = `${count} ${count === 1 ? "stop" : "stops"} in ${whereLabel(answers.area)} on ${longDate(answers.date)}, from ${friendlyTime(clock(filledStops[0].arrive))}.`;
    return (
      <>
        <PlanReady />
        <PlanHero answers={answers} heroPhoto={heroPhoto} />
        <div className="mx-auto max-w-7xl px-4 pt-16 pb-24 sm:px-8 sm:pt-20 sm:pb-32">
          <PlanTeaser stops={filledStops} />
        </div>
        <SignupGate
          next={`/plan/${id}`}
          summary={summary}
          editHref={`/plan?edit=${id}`}
          planKey={id}
          error={authErrorFrom(query.auth_error)}
        />
      </>
    );
  }

  // Everything the swipeable itinerary needs, venues trimmed to what the page shows.
  const toClient = (v: Venue): Venue => ({ ...v, popularTimes: undefined, tastes: undefined, categories: undefined });
  const init: PlanInit = {
    planKey: id,
    shareToken: sharedLink && typeof query.s === "string" ? query.s : undefined,
    sharePath: sharePath(shareKey),
    answers,
    searchKey: searchKey(answers),
    weekday: plan.weekday,
    stops: plan.stops.map((s) => {
      const options = s.venue ? [s.venue, ...s.alternatives].map(toClient) : [];
      const reasons: Record<string, string> = {};
      for (const v of options) {
        const reason = v.slug === s.venue?.slug ? s.reason : (curated?.reasons?.[v.slug] ?? v.description);
        if (reason) reasons[v.slug] = reason;
      }
      return {
        stop: s.stop,
        options,
        reasons,
        note: s.note && { line: s.note.line, venue: s.note.venue && toClient(s.note.venue) },
      };
    }),
    extra: plan.extra && { ...plan.extra, venue: toClient(plan.extra.venue) },
    booked: [...viewer.booked],
    favourites: viewer.favourites,
    signedIn: Boolean(viewer.user),
    chat: aiConfigured && Boolean(viewer.user),
    canConfirm: Boolean(viewer.user) && !adminView,
    confirmed: !adminView && viewer.confirmedKey === id,
  };

  return (
    <PlanStateProvider
      // Claude's picks landing (CurationWatcher) changes the tiles: start again from them.
      key={filledStops.map((s) => s.venue!.slug).join("|")}
      init={init}
    >
      <PlanReady />
      <PlanHero answers={answers} heroPhoto={heroPhoto}>
        <div className="mt-8 flex flex-wrap gap-3">
          {friendOnShare && (
            <JoinNight href={`/signup?next=${encodeURIComponent(`/plan/${id}?s=${String(query.s)}&joined=1`)}`} />
          )}
          <PlanShareButton />
          <Link href={`/plan?edit=${id}`} className={button.ghost}>
            Change answers
          </Link>
        </div>
        <div className="mt-5 min-h-5">
          {adminView ? (
            <p className="text-sm text-white/70">Viewing as admin. This plan isn&apos;t saved to your account.</p>
          ) : (
            <PlanSaver />
          )}
        </div>
      </PlanHero>

      <div
        className={`mx-auto px-4 pt-14 pb-24 sm:px-8 sm:pt-20 sm:pb-32 ${hasAnyVenue ? "max-w-3xl" : "grid max-w-7xl gap-16 lg:grid-cols-[1.4fr_1fr] lg:gap-24"}`}
      >
        <section aria-label="Itinerary">
          {stillCurating && <CurationWatcher planKey={id} />}
          {plan.intro && <p className="mb-10 max-w-xl text-xl font-light text-white/85">{plan.intro}</p>}
          <PlanItinerary />
          <p className="mt-10 text-sm text-ash">
            Times include travel between stops. Walking times are estimates.
            {!usingSampleData && " Venue details come from Foursquare unless we've checked the place ourselves."}
          </p>
          {sharedLink && <PlanYourOwn />}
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
    </PlanStateProvider>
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
