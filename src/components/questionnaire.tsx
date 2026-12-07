"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { prepareNight } from "@/app/plan/actions";
import { button } from "@/components/ui";
import {
  budgetBands,
  cuisineOptions,
  encodeAnswers,
  energyOptions,
  groupOptions,
  kindOptions,
  maxPartySize,
  musicOptions,
  needsCuisine,
  needsMusic,
  stopsFor,
  transportOptions,
  vibeOptions,
  type Answers,
} from "@/lib/plan/answers";
import { useUser } from "@/lib/supabase/use-user";

export type DateOption = { value: string; label: string };
type AreaOption = { slug: string; name: string };

type Props = {
  dateOptions: DateOption[];
  areas: AreaOption[]; // launch areas first
  initial: Partial<Answers>;
};

type StepId = "where" | "when" | "who" | "kind" | "budget" | "mood" | "details";

const startTimes = ["18:00", "19:00", "19:30", "20:00", "21:00", "22:00"];

function stepsFor(a: Partial<Answers>): StepId[] {
  const details = needsCuisine(a) || needsMusic(a);
  return ["where", "when", "who", "kind", "budget", "mood", ...(details ? (["details"] as const) : [])];
}

export function Questionnaire({ dateOptions, areas, initial }: Props) {
  const router = useRouter();
  const user = useUser();
  const [a, setA] = useState<Partial<Answers>>({
    date: dateOptions[0].value,
    start: "19:30",
    transport: "tube",
    partySize: 2,
    vibes: [],
    cuisine: "any",
    music: "any",
    ...initial,
  });
  const [stepIndex, setStepIndex] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const steps = stepsFor(a);
  const step = steps[Math.min(stepIndex, steps.length - 1)];
  const isLast = stepIndex >= steps.length - 1;

  function update(patch: Partial<Answers>) {
    setA((prev) => ({ ...prev, ...patch }));
  }

  function next(patch: Partial<Answers> = {}) {
    const merged = { ...a, ...patch };
    setA(merged);
    if (stepIndex + 1 >= stepsFor(merged).length) finish(merged);
    else {
      setStepIndex(stepIndex + 1);
      window.scrollTo({ top: 0 });
    }
  }

  async function finish(final: Partial<Answers>) {
    setSubmitting(true);
    const kind = final.kind!;
    const answers: Answers = {
      date: final.date!,
      start: final.start!,
      area: final.area ?? "anywhere",
      transport: final.transport ?? "tube",
      group: final.group!,
      partySize: final.group === "solo" ? 1 : (final.partySize ?? 2),
      kind,
      stops: stopsFor(kind),
      budget: final.budget!,
      energy: final.energy!,
      vibes: final.vibes ?? [],
      cuisine: needsCuisine(final) ? (final.cuisine ?? "any") : "any",
      music: needsMusic(final) ? (final.music ?? "any") : "any",
    };
    const key = encodeAnswers(answers);
    // Signed in: Claude curates the night now, so the plan opens ready. Signed out:
    // nothing runs until they create an account from the plan page.
    if (user) await prepareNight(key).catch(() => undefined);
    router.push(`/plan/${key}`);
  }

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
    <div className={`mx-auto px-4 pt-10 pb-20 sm:px-8 sm:pt-14 ${step === "where" ? "max-w-6xl" : "max-w-2xl"}`}>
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
          <Question title="Where in London?" hint="We'll keep the stops close together.">
            <div className="grid gap-px border-y border-line bg-line sm:grid-cols-2">
              <Option
                label="Anywhere central"
                hint="Soho, Mayfair, Covent Garden and around"
                selected={a.area === "region:central"}
                onClick={() => next({ area: "region:central" })}
              />
              <Option
                label="Wherever's best"
                hint="We'll choose the neighbourhood that suits you"
                selected={a.area === "anywhere"}
                onClick={() => next({ area: "anywhere" })}
              />
            </div>
            <p className="mt-10 mb-4 text-sm text-ash">Or choose a neighbourhood</p>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
              {areas.map((ar) => (
                <li key={ar.slug}>
                  <AreaChoice area={ar} selected={a.area === ar.slug} onClick={() => next({ area: ar.slug })} />
                </li>
              ))}
            </ul>
          </Question>
        )}

        {step === "when" && (
          <Question title="Which night?">
            <Choices>
              {dateOptions.map((d) => (
                <Chip key={d.value} selected={a.date === d.value} onClick={() => update({ date: d.value })}>
                  {d.label}
                </Chip>
              ))}
            </Choices>
            <label className="mt-5 flex items-center gap-3 text-sm text-ash">
              Or pick a date
              <input
                type="date"
                min={dateOptions[0].value}
                value={a.date}
                onChange={(e) => e.target.value && update({ date: e.target.value })}
                className="border-0 border-b border-white/30 bg-transparent px-0 py-1.5 text-white focus:border-white focus:outline-none"
              />
            </label>
            <SubQuestion title="What time would you like to start?">
              <Choices>
                {startTimes.map((t) => (
                  <Chip key={t} selected={a.start === t} onClick={() => update({ start: t })}>
                    {formatStart(t)}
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
          <Question title="Who's coming?">
            <Options>
              {groupOptions.map((g) => (
                <Option
                  key={g.value}
                  label={g.label}
                  hint={g.hint}
                  selected={a.group === g.value}
                  onClick={() =>
                    g.value === "solo"
                      ? next({ group: "solo", partySize: 1 })
                      : update({ group: g.value, partySize: Math.max(a.partySize ?? 2, 2) })
                  }
                />
              ))}
            </Options>
            {a.group && a.group !== "solo" && (
              <div className="mt-10 flex flex-wrap items-center gap-6">
                <span className="text-xl font-light">How many of you?</span>
                <Stepper value={a.partySize ?? 2} min={2} max={maxPartySize} onChange={(n) => update({ partySize: n })} />
              </div>
            )}
          </Question>
        )}

        {step === "kind" && (
          <Question title="What kind of night?">
            <Options>
              {kindOptions.map((k) => (
                <Option
                  key={k.value}
                  label={k.label}
                  hint={k.hint}
                  selected={a.kind === k.value}
                  // The budget bands mean different things for each kind, so a change asks again.
                  onClick={() => next({ kind: k.value, budget: a.kind === k.value ? a.budget : undefined })}
                />
              ))}
            </Options>
          </Question>
        )}

        {step === "budget" && a.kind && (
          <Question title="What would you like to spend?" hint="Per person, for the whole night.">
            <Options>
              {budgetBands[a.kind].map((b) => (
                <Option
                  key={b.value}
                  label={b.label}
                  hint={b.hint}
                  selected={a.budget === b.value}
                  onClick={() => next({ budget: b.value })}
                />
              ))}
            </Options>
          </Question>
        )}

        {step === "mood" && (
          <Question title="Set the mood">
            <h3 className="text-xl font-light">Energy</h3>
            <div className="mt-5 grid grid-cols-2 gap-px border-y border-line bg-line">
              {energyOptions.map((e) => (
                <Option key={e.value} label={e.label} hint={e.hint} selected={a.energy === e.value} onClick={() => update({ energy: e.value })} />
              ))}
            </div>
            <SubQuestion title="Vibe" hint="Optional. Choose any that appeal.">
              <Choices>
                {vibeOptions.map((v) => {
                  const selected = a.vibes?.includes(v.value) ?? false;
                  return (
                    <Chip
                      key={v.value}
                      selected={selected}
                      onClick={() =>
                        update({
                          vibes: selected ? a.vibes!.filter((x) => x !== v.value) : [...(a.vibes ?? []), v.value],
                        })
                      }
                    >
                      {v.label}
                    </Chip>
                  );
                })}
              </Choices>
            </SubQuestion>
          </Question>
        )}

        {step === "details" && (
          <Question title="A few details">
            {needsCuisine(a) && (
              <>
                <h3 className="text-xl font-light">Any food you&apos;re after?</h3>
                <div className="mt-5">
                  <Choices>
                    {cuisineOptions.map((c) => (
                      <Chip key={c.value} selected={a.cuisine === c.value} onClick={() => update({ cuisine: c.value })}>
                        {c.label}
                      </Chip>
                    ))}
                  </Choices>
                </div>
              </>
            )}
            {needsMusic(a) &&
              (needsCuisine(a) ? (
                <SubQuestion title="What would you like to dance to?">
                  <MusicChoices value={a.music} onChange={(m) => update({ music: m })} />
                </SubQuestion>
              ) : (
                <>
                  <h3 className="text-xl font-light">What would you like to dance to?</h3>
                  <div className="mt-5">
                    <MusicChoices value={a.music} onChange={(m) => update({ music: m })} />
                  </div>
                </>
              ))}
          </Question>
        )}
      </div>

      {/* On every step. Picking a single answer still moves on by itself; this is for
          going forward again after Back, or keeping an answer already chosen. */}
      <div className="mt-14">
        <button
          type="button"
          disabled={!canContinue[step] || submitting}
          onClick={() => (isLast ? finish(a) : next())}
          className={`${button.light} w-full sm:w-auto sm:min-w-48`}
        >
          {submitting ? "Planning your night…" : isLast ? "Show my night" : "Continue"}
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

function SubQuestion({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="mt-12">
      <h3 className="text-xl font-light">{title}</h3>
      {hint && <p className="mt-2 text-sm text-ash">{hint}</p>}
      <div className="mt-5">{children}</div>
    </div>
  );
}

function formatStart(t: string) {
  const [h, m] = t.split(":").map(Number);
  return `${h > 12 ? h - 12 : h}${m ? `.${String(m).padStart(2, "0")}` : ""}pm`;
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
  return <div className="grid gap-px border-y border-line bg-line">{children}</div>;
}

function Option({ label, hint, selected, onClick }: { label: string; hint?: string; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`flex items-center justify-between gap-4 px-4 py-5 text-left transition-colors ${
        selected ? "bg-white text-black" : "bg-black hover:bg-raised"
      }`}
    >
      <span>
        <span className="block text-xl font-light">{label}</span>
        {hint && <span className={`mt-0.5 block text-sm ${selected ? "text-ash-deep" : "text-ash"}`}>{hint}</span>}
      </span>
      <span
        aria-hidden
        className={`size-3 shrink-0 rounded-full border ${selected ? "border-black bg-black" : "border-white/40"}`}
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
      className={`group relative block aspect-[4/3] w-full overflow-hidden text-left outline-offset-2 ${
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
        selected ? "border-white bg-white text-black" : "border-white/30 hover:border-white"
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
