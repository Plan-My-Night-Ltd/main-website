"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { prepareNight } from "@/app/plan/actions";
import { logEvent } from "@/lib/events";
import { usePlanLoader } from "@/components/plan-loader";
import { button } from "@/components/ui";
import { formAreaCount } from "@/lib/data/areas";
import {
  budgetBandsFor,
  cuisineOptions,
  encodeAnswers,
  energyOptionsFor,
  groupOptions,
  kindOptionsFor,
  maxCuisines,
  maxPartySize,
  maxVibes,
  musicOptions,
  needsCuisine,
  needsMusic,
  stopsFor,
  transportOptions,
  vibeOptionsFor,
  type Answers,
  type Cuisine,
  type Kind,
} from "@/lib/plan/answers";
import { friendlyTime, nightMinutes } from "@/lib/format";
import { holidayOn } from "@/lib/plan/holidays";
import { loaderLines } from "@/lib/plan/loader-lines";
import { anyStartLeft, canStart, londonNow, startPassed, startTimes, type Now } from "@/lib/plan/past";
import { useUser } from "@/lib/supabase/use-user";

export type DateOption = { value: string; label: string };
type AreaOption = { slug: string; name: string };

type Props = {
  dateOptions: DateOption[]; // Tonight first
  now: Now; // London time when the page was made; the form keeps it ticking
  areas: AreaOption[]; // most popular first
  initial: Partial<Answers>;
};

type StepId = "where" | "when" | "who" | "kind" | "budget" | "mood" | "details";

const whenStep = 1; // where "when" comes in stepsFor()

// The details step (cuisine, music) counts until we know it isn't needed, so the
// counter never grows mid-form ("4 of 6" becoming "4 of 7", D-47).
function stepsFor(a: Partial<Answers>): StepId[] {
  const details = !a.kind || needsCuisine(a) || !a.energy || needsMusic(a);
  return ["where", "when", "who", "kind", "budget", "mood", ...(details ? (["details"] as const) : [])];
}

/** A night planned when Pub and Dancing were energies, in the words the form uses now (L-025). */
function asAsked(initial: Partial<Answers>): Partial<Answers> {
  if (initial.energy === "pub") return { ...initial, energy: "chilled", vibes: [...new Set([...(initial.vibes ?? []).slice(0, maxVibes - 1), "pub" as const])] };
  return initial.energy === "dancing" ? { ...initial, energy: "buzzy" } : initial;
}

export function Questionnaire({ dateOptions, now: openedAt, areas, initial }: Props) {
  const router = useRouter();
  const user = useUser();
  const loader = usePlanLoader();
  const [now, setNow] = useState(openedAt);
  useEffect(() => {
    const t = setInterval(() => setNow(londonNow()), 30_000);
    return () => clearInterval(t);
  }, []);
  const [chosen, setA] = useState<Partial<Answers>>(() => {
    const tonight = dateOptions[0].value;
    const date = anyStartLeft(tonight, openedAt) ? tonight : undefined;
    return {
      date,
      start: ["19:30", ...startTimes].find((t) => !date || canStart(date, t, openedAt)),
      partySize: 2,
      vibes: [],
      cuisines: [],
      music: "any",
      ...asAsked(initial),
    };
  });
  const [stepIndex, setStepIndex] = useState(0);
  // What still holds: a time that has passed since it was picked, or a kind of night its
  // start is too late for, counts as not answered. Once they're past the date and time
  // screen the 30 minutes' notice is spent filling in the form, so only a start that has
  // really gone sends them back.
  const underWay = stepIndex > whenStep && chosen.date && chosen.start && !startPassed({ date: chosen.date, start: chosen.start }, now);
  const date = chosen.date && (underWay || anyStartLeft(chosen.date, now)) ? chosen.date : undefined;
  const start = chosen.start && (underWay || !date || canStart(date, chosen.start, now)) ? chosen.start : undefined;
  const kinds = kindOptionsFor(start);
  const kind = kinds.some((k) => k.value === chosen.kind) ? chosen.kind : undefined;
  const energies = energyOptionsFor(kind, start);
  const a: Partial<Answers> = { ...chosen, date, start, kind, energy: energies.length === 1 ? energies[0].value : chosen.energy };
  const tooLateTonight = !anyStartLeft(dateOptions[0].value, now);
  const [passed, setPassed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [allAreas, setAllAreas] = useState(false); // "See all areas" on the first screen
  // Which limit was just hit ("vibes" or "cuisines"), to show "Pick up to two" for a moment.
  const [limitHit, setLimitHit] = useState<"vibes" | "cuisines" | null>(null);
  useEffect(() => {
    if (!limitHit) return;
    const t = setTimeout(() => setLimitHit(null), 2500);
    return () => clearTimeout(t);
  }, [limitHit]);

  const steps = stepsFor(a);
  const step = steps[Math.min(stepIndex, steps.length - 1)];

  // Each screen shown, so the Control Center can see where people drop off.
  useEffect(() => {
    logEvent("form_step", undefined, { step });
  }, [step]);
  const isLast = stepIndex >= steps.length - 1;

  function update(patch: Partial<Answers>) {
    setA((prev) => ({ ...prev, ...patch }));
  }

  // Tapping an option only selects it; Continue moves on (spec 7.1, fix 1).
  function next() {
    if (stepIndex + 1 >= stepsFor(a).length) finish(a);
    else {
      setStepIndex(stepIndex + 1);
      window.scrollTo({ top: 0 });
    }
  }

  // A new kind of night clears answers it no longer offers: the budget bands mean
  // something different, and a pub or a DJ needs drinks in the night.
  function chooseKind(kind: Kind) {
    if (kind === a.kind) return;
    const offered = vibeOptionsFor(kind, start).map((v) => v.value);
    update({
      kind,
      budget: undefined,
      vibes: (a.vibes ?? []).filter((v) => offered.includes(v)),
      music: needsMusic({ kind }) ? a.music : "any",
    });
  }

  function toggleVibe(v: Answers["vibes"][number]) {
    const vibes = a.vibes ?? [];
    if (vibes.includes(v)) update({ vibes: vibes.filter((x) => x !== v) });
    else if (vibes.length >= maxVibes) setLimitHit("vibes");
    else update({ vibes: [...vibes, v] });
  }

  // "Anything good" is the empty list; picking a cuisine replaces it, and it clears the rest.
  function toggleCuisine(c: Cuisine) {
    const cuisines = a.cuisines ?? [];
    if (c === "any") update({ cuisines: [] });
    else if (cuisines.includes(c)) update({ cuisines: cuisines.filter((x) => x !== c) });
    else if (cuisines.length >= maxCuisines) setLimitHit("cuisines");
    else update({ cuisines: [...cuisines, c] });
  }

  async function finish(final: Partial<Answers>) {
    // The form was left open and the time has gone (D-51): back to the date and time.
    if (!chosen.date || !chosen.start || startPassed({ date: chosen.date, start: chosen.start })) {
      setNow(londonNow());
      setPassed(true);
      setStepIndex(whenStep);
      window.scrollTo({ top: 0 });
      return;
    }
    setSubmitting(true);
    const kind = (final.kind ?? chosen.kind)!;
    const answers: Answers = {
      date: chosen.date,
      start: chosen.start,
      area: final.area ?? "anywhere",
      transport: final.transport ?? "tube",
      group: final.group!,
      partySize: final.group === "solo" ? 1 : (final.partySize ?? 2),
      kind,
      stops: stopsFor(kind, chosen.start),
      budget: final.budget!,
      energy: final.energy!,
      vibes: final.vibes ?? [],
      cuisines: needsCuisine(final) ? (final.cuisines ?? []) : [],
      music: needsMusic(final) ? (final.music ?? "any") : "any",
    };
    const key = encodeAnswers(answers);
    const where =
      answers.area === "region:central" ? "central London" : (areas.find((ar) => ar.slug === answers.area)?.name ?? "London");
    loader?.start(loaderLines(answers, where));
    // Signed in: Claude curates the night now, so the plan opens ready. Signed out:
    // nothing runs until they create an account from the plan page.
    if (user) await prepareNight(key).catch(() => undefined);
    loader?.mark(0.65);
    router.push(`/plan/${key}`);
  }

  // The usual start times still to come, plus the one they came with (a chat can set 8.30pm).
  const starts = [...new Set([...startTimes, ...(start ? [start] : [])])]
    .filter((t) => !date || canStart(date, t, now))
    .sort((x, y) => nightMinutes(x) - nightMinutes(y));

  const canContinue: Record<StepId, boolean> = {
    where: Boolean(a.area),
    when: Boolean(a.date && a.start && a.transport),
    who: Boolean(a.group),
    kind: Boolean(a.kind),
    budget: Boolean(a.budget),
    mood: Boolean(a.energy),
    details: true,
  };

  return (
    <div className={`mx-auto px-4 pt-10 pb-6 sm:px-8 sm:pt-14 sm:pb-20 ${step === "where" ? "max-w-6xl" : "max-w-2xl"}`}>
      <div className="flex items-center justify-between text-sm text-ash">
        <button
          type="button"
          onClick={() => setStepIndex(Math.max(0, stepIndex - 1))}
          className={`py-2 hover:text-white ${stepIndex === 0 ? "invisible" : ""}`}
        >
          Back
        </button>
        <span>
          {stepIndex + 1} of {steps.length}
        </span>
      </div>
      <div
        className="mt-2 h-px bg-line"
        role="progressbar"
        aria-valuemin={1}
        aria-valuemax={steps.length}
        aria-valuenow={stepIndex + 1}
        aria-label="Progress"
      >
        <div
          className="h-full bg-white transition-[width] duration-500"
          style={{ width: `${((stepIndex + 1) / steps.length) * 100}%` }}
        />
      </div>

      <div className="mt-12 sm:mt-16" key={step}>
        {step === "where" && (
          <Question title="Where in London?" hint="We'll keep the whole night around there.">
            <Options>
              <Option
                label="Anywhere central"
                hint="Soho, Mayfair, Covent Garden, wherever fits best"
                selected={a.area === "region:central"}
                onClick={() => update({ area: "region:central" })}
              />
            </Options>
            <p className="mt-10 mb-4 text-sm text-ash">Or choose an area</p>
            <ul className="grid grid-cols-2 gap-2 lg:grid-cols-4">
              {areas.filter((ar, i) => allAreas || i < formAreaCount || ar.slug === a.area).map((ar) => (
                <li key={ar.slug}>
                  <AreaChoice area={ar} selected={a.area === ar.slug} onClick={() => update({ area: ar.slug })} />
                </li>
              ))}
              {/* Fills the last space in the grid. */}
              {!allAreas && (
                <li>
                  <button
                    type="button"
                    onClick={() => setAllAreas(true)}
                    className="flex size-full min-h-24 items-center justify-center rounded-2xl border border-line bg-raised p-3 text-[0.9375rem] transition-colors hover:border-white/60 sm:text-base"
                  >
                    See all {areas.length} areas
                  </button>
                </li>
              )}
            </ul>
          </Question>
        )}

        {step === "when" && (
          <Question title="Which night?">
            <Choices>
              {dateOptions.map((d) => (
                <Chip
                  key={d.value}
                  selected={a.date === d.value}
                  disabled={!anyStartLeft(d.value, now)}
                  onClick={() => update({ date: d.value })}
                >
                  {d.label}
                </Chip>
              ))}
            </Choices>
            {((passed && !start) || tooLateTonight) && (
              <p role="status" className="mt-4 text-sm text-white/85">
                {tooLateTonight ? "Too late for tonight. Pick another night." : "That time has passed. Pick a new time."}
              </p>
            )}
            <label className="mt-5 flex items-center gap-3 text-sm text-ash">
              Or pick a date
              <input
                type="date"
                min={now.date}
                value={a.date ?? ""}
                // Some phones let you pick a day before `min`, so check it here too.
                onChange={(e) => e.target.value >= now.date && update({ date: e.target.value })}
                className="border-0 border-b border-white/30 bg-transparent px-0 py-1.5 text-white focus:border-white focus:outline-none"
              />
            </label>
            {a.date && holidayOn(a.date) && (
              <p role="status" className="mt-4 max-w-md text-sm leading-relaxed text-white/85">
                {holidayOn(a.date)!.line}
              </p>
            )}
            <SubQuestion title="What time would you like to start?">
              <Choices>
                {starts.map((t) => (
                  <Chip key={t} selected={a.start === t} onClick={() => update({ start: t })}>
                    {t === "00:00" ? "Midnight" : friendlyTime(t)}
                  </Chip>
                ))}
              </Choices>
            </SubQuestion>
            <SubQuestion title="How are you getting around?">
              <Choices>
                {transportOptions.map((t) => (
                  <Chip key={t.value} selected={a.transport === t.value} onClick={() => update({ transport: t.value })}>
                    {t.label}
                  </Chip>
                ))}
              </Choices>
              <p className="mt-3 text-sm text-ash">{transportOptions.find((t) => t.value === a.transport)?.hint}</p>
            </SubQuestion>
          </Question>
        )}

        {step === "who" && (
          <Question title="What's the occasion?">
            <Options>
              {groupOptions.map((g) => (
                <Fragment key={g.value}>
                  <Option
                    label={g.label}
                    hint={g.hint}
                    selected={a.group === g.value}
                    onClick={() => {
                      if (g.value === "solo") return update({ group: "solo", partySize: 1 });
                      update({ group: g.value, partySize: Math.max(a.partySize ?? 2, 2) });
                    }}
                  />
                  {/* Directly under the chosen option, so it's on screen before Continue (spec 12.1). */}
                  {a.group === g.value && g.value !== "solo" && (
                    <div className="flex flex-wrap items-center justify-between gap-4 bg-picked px-4 py-4">
                      <span className="text-lg font-light">How many of you?</span>
                      <Stepper value={a.partySize ?? 2} min={2} max={maxPartySize} onChange={(n) => update({ partySize: n })} />
                    </div>
                  )}
                </Fragment>
              ))}
            </Options>
          </Question>
        )}

        {step === "kind" && (
          <Question
            title="What kind of night?"
            hint={kinds.some((k) => k.stops.includes("dinner")) ? undefined : "Most kitchens have closed by then, so these nights skip dinner."}
          >
            <Options>
              {kinds.map((k) => (
                <Option
                  key={k.value}
                  label={k.label}
                  hint={k.hint}
                  selected={a.kind === k.value}
                  onClick={() => chooseKind(k.value)}
                />
              ))}
            </Options>
          </Question>
        )}

        {step === "budget" && a.kind && (
          <Question title="What would you like to spend?" hint="Per person, for the whole night.">
            <Options>
              {budgetBandsFor(a.kind, start).map((b) => (
                <Option
                  key={b.value}
                  label={b.label}
                  hint={b.hint}
                  selected={a.budget === b.value}
                  onClick={() => update({ budget: b.value })}
                />
              ))}
            </Options>
          </Question>
        )}

        {step === "mood" && (
          <Question title="Set the mood">
            {energies.length > 1 && (
              <>
                <h3 className="text-xl font-light">Energy</h3>
                <div className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line">
                  {energies.map((e, i, all) => (
                    <Option
                      key={e.value}
                      label={e.label}
                      hint={e.hint}
                      selected={a.energy === e.value}
                      // An odd one out at the end takes the full row.
                      className={all.length % 2 === 1 && i === all.length - 1 ? "col-span-2" : ""}
                      onClick={() => update({ energy: e.value })}
                    />
                  ))}
                </div>
              </>
            )}
            <SubQuestion title="Vibe" hint="Up to two, or skip it.">
              <Choices>
                {vibeOptionsFor(kind, start).map((v) => (
                  <Chip key={v.value} selected={a.vibes?.includes(v.value) ?? false} onClick={() => toggleVibe(v.value)}>
                    {v.label}
                  </Chip>
                ))}
              </Choices>
              <LimitHint show={limitHit === "vibes"}>Pick up to two</LimitHint>
            </SubQuestion>
          </Question>
        )}

        {step === "details" && (
          <Question title="The finishing touches">
            {needsCuisine(a) && (
              <>
                <h3 className="text-xl font-light">What are you craving?</h3>
                <p className="mt-2 text-sm text-ash">Up to three, or leave it to us.</p>
                <div className="mt-5">
                  <Choices>
                    {cuisineOptions.map((c) => (
                      <Chip
                        key={c.value}
                        selected={c.value === "any" ? !a.cuisines?.length : (a.cuisines?.includes(c.value) ?? false)}
                        onClick={() => toggleCuisine(c.value)}
                      >
                        {c.label}
                      </Chip>
                    ))}
                  </Choices>
                  <LimitHint show={limitHit === "cuisines"}>Pick up to three</LimitHint>
                </div>
              </>
            )}
            {needsMusic(a) &&
              (needsCuisine(a) ? (
                <SubQuestion title="What gets you dancing?">
                  <MusicChoices value={a.music} onChange={(m) => update({ music: m })} />
                </SubQuestion>
              ) : (
                <>
                  <h3 className="text-xl font-light">What gets you dancing?</h3>
                  <div className="mt-5">
                    <MusicChoices value={a.music} onChange={(m) => update({ music: m })} />
                  </div>
                </>
              ))}
          </Question>
        )}
      </div>

      {/* On every step, and the only way forward: no screen moves on by itself. On
          phones it stays pinned to the bottom of the screen so it's always in reach. */}
      <div className="sticky bottom-(--bottom-nav) z-10 -mx-4 mt-14 bg-gradient-to-t from-black from-70% to-transparent px-4 pt-6 pb-4 sm:static sm:mx-0 sm:bg-none sm:p-0">
        <button
          type="button"
          disabled={!canContinue[step] || submitting}
          onClick={next}
          className={`${button.light} w-full sm:w-auto sm:min-w-48`}
        >
          {submitting ? "Planning your night…" : isLast ? "Plan my night" : "Continue"}
        </button>
      </div>
    </div>
  );
}

function MusicChoices({ value, onChange }: { value?: Answers["music"]; onChange: (m: Answers["music"]) => void }) {
  return (
    <Choices>
      {musicOptions.map((m) => (
        <Chip key={m.value} selected={value === m.value} onClick={() => onChange(m.value)}>
          {m.label}
        </Chip>
      ))}
    </Choices>
  );
}

/** A short note under a group of chips when a tap goes past the limit. Announced to screen readers. */
function LimitHint({ show, children }: { show: boolean; children: ReactNode }) {
  return (
    <p aria-live="polite" className={`mt-3 h-5 text-sm transition-opacity duration-300 ${show ? "text-white opacity-100" : "opacity-0"}`}>
      {show ? children : null}
    </p>
  );
}

function SubQuestion({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="mt-12">
      <h3 className="text-xl font-light">{title}</h3>
      {hint && <p className="mt-2 text-sm text-ash">{hint}</p>}
      <div className="mt-5">{children}</div>
    </div>
  );
}

function Question({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <fieldset>
      <legend className="text-title font-light">{title}</legend>
      {hint && <p className="mt-3 text-ash">{hint}</p>}
      <div className="mt-10">{children}</div>
    </fieldset>
  );
}

function Options({ children }: { children: ReactNode }) {
  return <div className="grid gap-px overflow-hidden rounded-2xl border border-line bg-line">{children}</div>;
}

function Option({
  label,
  hint,
  selected,
  onClick,
  className = "",
}: {
  label: string;
  hint?: string;
  selected: boolean;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`${className} flex items-center justify-between gap-4 px-4 py-5 text-left transition-colors focus-visible:outline-offset-[-6px]! ${
        selected ? "bg-picked" : "bg-raised hover:bg-[color-mix(in_oklab,var(--color-picked)_35%,var(--color-raised))]"
      }`}
    >
      <span>
        <span className="block text-xl font-light">{label}</span>
        {hint && <span className={`mt-0.5 block text-sm ${selected ? "text-stone" : "text-ash"}`}>{hint}</span>}
      </span>
      <span
        aria-hidden
        className={`size-3 shrink-0 rounded-full border ${selected ? "border-white bg-white" : "border-white/40"}`}
      />
    </button>
  );
}

function AreaChoice({ area, selected, onClick }: { area: AreaOption; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`group relative block aspect-[16/10] w-full overflow-hidden rounded-2xl text-left outline-offset-2 sm:aspect-[4/3] ${
        selected ? "outline outline-1 outline-white" : ""
      }`}
    >
      <Image
        src={`/images/${area.slug}.jpg`}
        alt=""
        fill
        sizes="(min-width: 1024px) 20vw, (min-width: 640px) 33vw, 50vw"
        className="photo object-cover transition-transform duration-700 group-hover:scale-[1.04]"
      />
      <span className={`absolute inset-0 ${selected ? "bg-black/20" : "bg-gradient-to-t from-black/85 to-black/10"}`} />
      <span className="absolute inset-x-0 bottom-0 p-3 text-[0.9375rem] sm:text-base">{area.name}</span>
    </button>
  );
}

function Choices({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-2.5">{children}</div>;
}

function Chip({
  selected,
  disabled,
  onClick,
  children,
}: {
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onClick}
      className={`rounded-full border px-5 py-2.5 transition-colors disabled:opacity-30 ${
        selected ? "border-white bg-picked" : "border-line bg-raised hover:border-white/60"
      }`}
    >
      {children}
    </button>
  );
}

function Stepper({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (n: number) => void }) {
  const btn = "size-11 rounded-full border border-white/30 text-xl font-light hover:border-white disabled:opacity-30";
  return (
    <div className="flex items-center gap-4">
      <button type="button" className={btn} aria-label="Fewer people" disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </button>
      <span className="w-8 text-center text-2xl font-light tabular-nums" aria-live="polite">
        {value}
      </span>
      <button type="button" className={btn} aria-label="More people" disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </button>
    </div>
  );
}
