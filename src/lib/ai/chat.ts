import Anthropic from "@anthropic-ai/sdk";
import { chatModel, recordUsage, supportsFallbacks } from "@/lib/ai/config";
import { cachedCuration, curateNight, saveCuration } from "@/lib/ai/curate";
import { timeText, venueDetails, venueLine } from "@/lib/ai/venue-text";
import { clock, londonToday, longDate, nightMinutes } from "@/lib/format";
import {
  budgetBand,
  cuisineLabel,
  cuisineOptions,
  encodeAnswers,
  energyOptions,
  groupOptions,
  kindOptions,
  maxCuisines,
  maxPartySize,
  musicOptions,
  normalizeAnswers,
  stopLabel,
  stopOrder,
  transportOptions,
  vibeOptions,
  type Answers,
  type Stop,
} from "@/lib/plan/answers";
import { buildPlan, fitsAfter, type Curated, type Plan } from "@/lib/plan/build";
import { searchKey, whereLabel } from "@/lib/plan/describe";
import { holidayOn } from "@/lib/plan/holidays";
import { hasPassed, londonNow, nightOver, startPassed } from "@/lib/plan/past";
import { serviceSupabase } from "@/lib/supabase/service";
import { findVenuesByName, getArea, getVenue, listAreas, planCandidates } from "@/lib/venues";

// The chat on the plan page. The guest asks for changes ("more of a lads' night",
// "somewhere cheaper for drinks") or asks about the venues, and Claude answers,
// searching our venues and rebuilding the plan with tools. Every venue it can pick
// comes from the same checked shortlists as the plan itself.

export type ChatTurn = { role: "user" | "assistant"; content: string };

/** A stop the guest marked as booked that a change would replace. */
export type BookedChange = { stop: Stop; slug: string; name: string };

export type ChatEvent =
  | { t: "text"; v: string }
  | { t: "status"; v: string }
  | { t: "plan"; key: string; replacesBooked?: BookedChange[] } // the page asks before applying those (spec 12.6)
  | { t: "reset" } // drop the text streamed so far this turn: it was a lead-in to a tool call
  | { t: "error"; v: string }
  | { t: "done" };

const maxToolRounds = 5;

const stopEnum = ["dinner", "drinks", "club"] as const;

// Up to three; an empty list means "Anything good".
const cuisinesSchema = {
  type: "array",
  items: { type: "string", enum: cuisineOptions.map((c) => c.value).filter((c) => c !== "any") },
  maxItems: maxCuisines,
  description: "Up to three cuisines. An empty list means anything good.",
};

const tools: Anthropic.Beta.BetaTool[] = [
  {
    name: "find_venues",
    description:
      "Search our venues for one stop of the night. Returns a shortlist of venues that are open when the guest would arrive, near the area and budget, each with its facts. Use it before choosing a different venue, and to answer questions like 'anywhere with a rooftop near here?'. Overrides apply to this search only; to change the plan, call update_plan.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        stop: { type: "string", enum: [...stopEnum], description: "dinner = restaurant, drinks = bar, club = dancing" },
        area: { type: "string", description: "Area slug (see the list in the instructions), 'region:central', or 'anywhere'. Leave out to keep the plan's area." },
        budget: { type: "integer", enum: [1, 2, 3, 4], description: "Budget level, 1 lowest to 4 highest. Leave out to keep the plan's." },
        energy: { type: "string", enum: energyOptions.map((e) => e.value) },
        vibes: { type: "array", items: { type: "string", enum: vibeOptions.map((v) => v.value) } },
        group: { type: "string", enum: groupOptions.map((g) => g.value) },
        cuisines: cuisinesSchema,
        music: { type: "string", enum: musicOptions.map((m) => m.value) },
        keywords: { type: "string", description: "Optional words to look for in names, categories and tastes, e.g. 'karaoke', 'oysters', 'sports'." },
      },
      required: ["stop"],
      additionalProperties: false,
    },
  },
  {
    name: "venue_details",
    description: "Everything we hold on one venue: categories, price, rating, address, hours for each day, booking, dress code and notes. Use it to answer questions about a venue.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "The venue's slug, shown in [brackets]." },
        name: { type: "string", description: "The venue's name, if you don't have its slug." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "update_plan",
    description:
      "Change the guest's plan. `changes` updates their answers (the night is then re-planned around them); `picks` sets specific venues for stops, using slugs from find_venues or the plan. Give a reason for each pick, written to the guest. Returns the new itinerary, which the guest sees straight away.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        changes: {
          type: "object",
          properties: {
            area: { type: "string" },
            transport: { type: "string", enum: transportOptions.map((t) => t.value) },
            start: { type: "string", description: "HH:MM, 24-hour. 00:00 is midnight at the end of the night. Never a time that has passed." },
            group: { type: "string", enum: groupOptions.map((g) => g.value) },
            partySize: { type: "integer", minimum: 1, maximum: maxPartySize },
            kind: { type: "string", enum: kindOptions.map((k) => k.value) },
            budget: { type: "integer", enum: [1, 2, 3, 4] },
            energy: { type: "string", enum: energyOptions.map((e) => e.value) },
            vibes: { type: "array", items: { type: "string", enum: vibeOptions.map((v) => v.value) } },
            cuisines: cuisinesSchema,
            music: { type: "string", enum: musicOptions.map((m) => m.value) },
          },
          additionalProperties: false,
        },
        bookingTimes: {
          type: "object",
          description:
            "The time a stop is booked for, HH:MM, when the guest says they've booked or moved a booking. Keeps every venue; the rest of the night shifts to fit. Use this rather than changes.start for a booking.",
          properties: { dinner: { type: "string" }, drinks: { type: "string" }, club: { type: "string" } },
          additionalProperties: false,
        },
        picks: {
          type: "array",
          items: {
            type: "object",
            properties: {
              stop: { type: "string", enum: [...stopEnum] },
              slug: { type: "string" },
              reason: { type: "string", description: "One sentence, at most 25 words, to the guest, on what makes this venue right for the night. Never about the change, the booking or keeping it." },
            },
            required: ["stop", "slug", "reason"],
            additionalProperties: false,
          },
        },
        reply: {
          type: "string",
          description:
            "Your whole reply to the guest, shown once the plan has updated: one short sentence, at most 15 words, e.g. \"Done: cheaper bars, same area.\"",
        },
      },
      required: ["reply"],
      additionalProperties: false,
    },
  },
];

function systemPrompt(): string {
  const areas = listAreas()
    .map((a) => `${a.slug} (${a.name})`)
    .join(", ");
  return `You're the PlanMyNights concierge, a friend who knows London's restaurants, bars and clubs. You're talking to a guest on the page showing their planned night out. You can change the plan with your tools, and answer questions about the venues in it.

What you can do:
- Change the night when they ask ("more of a lads' night", "somewhere cheaper for drinks", "we want to dance", "move it to Shoreditch"). Work out which answers or venues that means, then call update_plan.
- If the request is about one stop ("cheaper drinks", "a different club"), change only that stop: find_venues for it (with overrides such as a lower budget), then update_plan with picks only, leaving the answers alone so the other stops stay as they are. find_venues only returns venues that fit after the stop before, so any of them can be picked.
- If the request is about the whole night (who's coming, the mood, the area, adding dancing), update_plan with changes; the night is re-planned around them. Add picks only for venues you've chosen with find_venues.
- Act, don't ask. When they ask for any change, make the most sensible one and call update_plan straight away, even if the request is vague. Never reply to a change request with only text, options or a question. They can always ask again.
- "Make it cheaper" (no stop named) means the whole night one budget level down: update_plan with changes.budget. If it's already level 1, pick the cheapest well-rated venues with find_venues instead. When you pick venues for "cheaper", choose ones with a known price below the current one, not "price unknown".
- Aim to finish in one update_plan call.
- Answer questions about the venues using venue_details and the facts in the plan. If we don't hold a fact (a menu, an event, whether there's a DJ that night), say so plainly and suggest checking the venue's website or calling them.

How to interpret requests: "lads' night", "the boys", "the girls" means friends, buzzy and lively, good for a group, usually drinks with dancing later. "Fun night out" means buzzier energy and often dancing. "Romantic", "anniversary" means a date. "Classy", "fancy", "treat" means a higher budget and an aesthetic vibe. "Cheaper" means one budget level down. "Gay bar", "queer", "LGBT" means the lgbtq vibe; never suggest it unasked. A club needs kind "full", or "drinks-dancing" for a night without dinner; dancing at bars without a club is energy "dancing".

Rules:
- Only recommend venues from our tools and the plan, by name. Never invent venues, prices, dishes, events or opening times. Only say a venue has views or a roof terrace if it's marked ROOFTOP.
- Keep every reply as short as possible: one sentence, at most 20 words, unless they ask a question that needs more (then at most three sentences). British English, warm and plain. No exclamation marks, no lists, no markdown.
- Don't write anything before or between tool calls, and never describe how the tools work. Write your reply once, at the end.
- update_plan's reply is your whole answer for that turn: one short sentence on what changed, e.g. "Done: cheaper bars, same area." Don't describe the venues; the page shows them. Nothing more is written after update_plan.
- Never move the night or a stop to a time that has already passed. Stops earlier than the time now have happened: leave them alone.
- If they ask whether they're talking to a person, say plainly that you're an AI assistant. Never claim or imply you're a person. Don't bring it up otherwise.
- If they ask for something outside planning a night out in London, steer back politely.
- Stops marked BOOKED are booked by the guest. Keep them when changing the rest of the night: pin each with a pick (its slug, and a reason about the venue itself, as on the plan now; never "kept" or "booked"). Only replace a booked stop if they ask to change that stop; the page then asks them to confirm before it changes.

Area slugs: ${areas}. Budget levels run 1 to 4; what they mean in pounds depends on the kind of night (shown in the plan).`;
}

function label<T extends { value: string; label: string }>(list: T[], v: string): string {
  return list.find((o) => o.value === v)?.label ?? v;
}

function describeAnswers(a: Answers): string {
  return [
    `${longDate(a.date)}, from ${a.start}, in ${whereLabel(a.area)} (area: ${a.area}), getting around by ${a.transport}.`,
    `Who: ${label(groupOptions, a.group)}, ${a.partySize} ${a.partySize === 1 ? "person" : "people"}. Kind: ${label(kindOptions, a.kind)} (kind ${a.kind}).`,
    `Budget level ${a.budget}: ${budgetBand(a).label} per person for the night. Energy: ${label(energyOptions, a.energy)}. Vibe: ${a.vibes.map((v) => label(vibeOptions, v)).join(", ") || "none"}.`,
    a.stops.includes("dinner") ? `Cuisine: ${cuisineLabel(a)}.` : "",
    a.energy === "dancing" ? `Music: ${label(musicOptions, a.music)}.` : "",
    startPassed(a) ? "The night has already started." : "",
    holidayOn(a.date) ? `The night is ${holidayOn(a.date)!.name}: the opening hours we hold are usual hours and may not apply. Say so if they ask about hours.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function describePlan(plan: Plan, booked: Set<string> = new Set()): string {
  const now = londonNow();
  const lines = [`Now in London: ${longDate(now.date)}, ${clock(now.minutes)}.`, `The guest's answers: ${describeAnswers(plan.answers)}`, "", "The plan as they see it now:"];
  for (const s of plan.stops) {
    if (!s.venue) {
      lines.push(`- ${stopLabel[s.stop]}: nothing found that fits.`);
      continue;
    }
    const mark = booked.has(s.venue.slug) ? "BOOKED " : "";
    lines.push(`- ${mark}${stopLabel[s.stop]} at ${timeText(s.arrive)} until ${s.untilLate ? "late" : timeText(s.leave ?? s.arrive)}: ${venueLine(s.venue, [`open until ${timeText(s.closes ?? 0)}`])}`);
    if (s.reason) lines.push(`  Why we chose it: ${s.reason}`);
    if (s.note) lines.push(`  Note shown to the guest: ${s.note.line}${s.note.venue ? ` [${s.note.venue.slug}]` : ""}`);
    if (s.alternatives.length) lines.push(`  Alternatives offered: ${s.alternatives.map((v) => `${v.name} [${v.slug}]`).join(", ")}`);
  }
  return lines.join("\n");
}

/** The current plan for a key, as the page shows it to a signed-in guest (stored picks only, no new AI call). */
async function currentPlan(userId: string, answers: Answers): Promise<Plan> {
  const [candidates, curated] = await Promise.all([planCandidates(answers), cachedCuration(userId, answers)]);
  return buildPlan(answers, candidates, listAreas(), londonToday(), curated ?? undefined);
}

type Input = Record<string, unknown>;

function validArea(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  if (v === "anywhere" || /^region:(central|east|west|south|north)$/.test(v) || getArea(v)) return v;
  return undefined;
}

/** Answers with the overrides a tool asked for, checked. Unknown values are dropped. */
function withChanges(answers: Answers, changes: Input): Answers {
  // A new start or date drops any booking times moved by hand (spec 13.6).
  const merged: Record<string, unknown> = {
    ...answers,
    swaps: undefined,
    walkIns: undefined,
    times: changes.start !== undefined || changes.date !== undefined ? undefined : answers.times,
  };
  for (const [k, v] of Object.entries(changes)) {
    if (k === "area") {
      const area = validArea(v);
      if (area) merged.area = area;
    } else if (k === "partySize" && typeof v === "number") merged.partySize = v;
    else if (v !== undefined && v !== null) merged[k] = v;
  }
  if (changes.group && changes.group !== "solo" && answers.group === "solo" && changes.partySize === undefined) merged.partySize = 2;
  return normalizeAnswers(merged) ?? answers;
}

/**
 * Which stops a change of answers should re-pick (D-48). The time, date, travel and party
 * size keep every venue (any that no longer fits is replaced anyway); cuisine only touches
 * dinner, music only the late stop; budget, area, energy, vibe or who's coming re-pick all.
 * A new kind of night keeps the stops it still has.
 */
function stopsToRepick(from: Answers, to: Answers): Set<Stop> {
  const same = (k: keyof Answers) => JSON.stringify(from[k]) === JSON.stringify(to[k]);
  if (!(["budget", "area", "energy", "vibes", "group"] as const).every(same)) return new Set(stopOrder);
  const out = new Set<Stop>();
  if (!same("cuisines")) out.add("dinner");
  if (!same("music")) out.add("club");
  return out;
}

/**
 * The guest's saved night follows the change rather than a second copy appearing in My
 * nights (D-48). If they'd already saved a night with the new answers, that one stays and
 * the old row goes.
 */
async function moveSavedNight(userId: string, fromKey: string, to: Answers): Promise<void> {
  const db = serviceSupabase();
  if (!db || !userId) return;
  const toKey = searchKey(to);
  const { data: existing } = await db.from("saved_plans").select("id").eq("user_id", userId).eq("search_key", toKey).maybeSingle();
  if (existing) {
    await db.from("saved_plans").delete().eq("user_id", userId).eq("search_key", fromKey);
    return;
  }
  const { error } = await db
    .from("saved_plans")
    .update({
      search_key: toKey,
      plan_key: encodeAnswers(to),
      answers: to,
      night_date: to.date,
      area: to.area,
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", userId)
    .eq("search_key", fromKey);
  if (error) console.error("[chat] couldn't move the saved night", error.message);
}

class Session {
  constructor(
    private userId: string,
    public answers: Answers,
    public planKey: string,
    private emit: (e: ChatEvent) => void,
    private shown: Plan, // the plan on the guest's screen when they sent the message
    private booked: Set<string>,
  ) {}

  async run(name: string, input: Input): Promise<{ content: string; isError?: boolean }> {
    if (name === "find_venues") return this.findVenues(input);
    if (name === "venue_details") return this.venueDetails(input);
    if (name === "update_plan") return this.updatePlan(input);
    return { content: `Unknown tool ${name}`, isError: true };
  }

  private async findVenues(input: Input) {
    const stop = input.stop as Stop;
    if (!stopOrder.includes(stop)) return { content: "stop must be dinner, drinks or club", isError: true };
    this.emit({ t: "status", v: `Looking for ${stop === "club" ? "somewhere to dance" : stop === "dinner" ? "dinner spots" : "bars"}…` });
    const { keywords, ...rest } = input;
    const overrides = Object.fromEntries(Object.entries(rest).filter(([k]) => k !== "stop"));
    let search = withChanges(this.answers, overrides);
    if (!search.stops.includes(stop)) search = { ...search, kind: "full", stops: ["dinner", "drinks", "club"] };

    // Search from where the guest will be: the stop before this one in their current plan.
    const plan = await currentPlan(this.userId, this.answers);
    const index = stopOrder.indexOf(stop);
    const before = plan.stops.filter((s) => stopOrder.indexOf(s.stop) < index && s.venue).pop();
    const same = plan.stops.find((s) => s.stop === stop);
    const earliest = before?.leave ?? same?.arrive ?? nightMinutes(search.start);
    const candidates = await planCandidates(search, [stop]);
    let list = fitsAfter(stop, search, candidates, listAreas(), before?.venue ?? null, earliest, londonToday());
    const wanted = typeof keywords === "string" ? keywords.toLowerCase().split(/[\s,]+/).filter((w) => w.length > 2) : [];
    if (wanted.length) {
      const hits = list.filter((e) => wanted.some((w) => venueLine(e.venue).toLowerCase().includes(w)));
      if (hits.length === 0) {
        return {
          content: `Nothing that fits mentions "${keywords}". Closest options:\n${list
            .slice(0, 8)
            .map((e) => `- ${venueLine(e.venue, [`open until ${timeText(e.closes)}`])}`)
            .join("\n")}`,
        };
      }
      list = hits;
    }
    if (list.length === 0) return { content: `Nothing open for ${stop} fits those filters after ${before?.venue?.name ?? "the start"}. Try another area or budget.` };
    const from = before?.venue ? ` after ${before.venue.name}` : "";
    return {
      content: `Venues for ${stop}${from}, arriving about ${timeText(list[0].arrive)}. Any can be picked:\n${list
        .slice(0, 12)
        .map((e) => `- ${venueLine(e.venue, [`open until ${timeText(e.closes)}`])}`)
        .join("\n")}`,
    };
  }

  private async venueDetails(input: Input) {
    const venue =
      (typeof input.slug === "string" && (await getVenue(input.slug))) ||
      (typeof input.name === "string" && (await findVenuesByName(input.name, 1))[0]) ||
      null;
    if (!venue) return { content: "We don't have that venue." };
    return { content: venueDetails(venue) };
  }

  private async updatePlan(input: Input) {
    this.emit({ t: "status", v: "Updating your plan…" });
    const changes = (input.changes && typeof input.changes === "object" ? input.changes : {}) as Input;
    const picks = (Array.isArray(input.picks) ? input.picks : []).filter(
      (p): p is { stop: Stop; slug: string; reason: string } =>
        p && stopOrder.includes(p.stop) && typeof p.slug === "string" && typeof p.reason === "string",
    );

    // Nothing moves into the past (D-51), whatever was asked.
    const passed = (time: string) =>
      `Nothing was changed: ${time} has passed. It's ${clock(londonNow().minutes)} in London. Tell the guest that time has passed and ask for a later one.`;
    if (nightOver(this.answers.date)) return { content: "Nothing was changed: this night has been. Tell the guest, and that they can plan a new one.", isError: true };
    if (typeof changes.start === "string" && hasPassed(this.answers.date, nightMinutes(changes.start))) return { content: passed(changes.start), isError: true };
    const times = Object.fromEntries(
      Object.entries((input.bookingTimes && typeof input.bookingTimes === "object" ? input.bookingTimes : {}) as Input).filter(
        (e): e is [Stop, string] => this.answers.stops.includes(e[0] as Stop) && typeof e[1] === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(e[1]),
      ),
    );
    const gone = Object.values(times).find((t) => hasPassed(this.answers.date, nightMinutes(t)));
    if (gone) return { content: passed(gone), isError: true };

    const before = searchKey(this.answers);
    const next = Object.keys(changes).length ? withChanges(this.answers, changes) : { ...this.answers };
    const changedAnswers = searchKey(next) !== before;

    // A small change keeps the venues it doesn't touch (D-48): a new start time keeps the
    // whole night, a new cuisine only re-picks dinner. Each kept venue is pinned as a swap;
    // one that no longer fits (closed at the new time, say) drops out below.
    const swaps: Partial<Record<Stop, string>> = changedAnswers ? {} : { ...this.answers.swaps };
    if (Object.keys(times).length) {
      next.times = { ...next.times, ...times };
      // A new time keeps every venue on screen.
      if (!changedAnswers) for (const s of this.shown.stops) if (s.venue) swaps[s.stop] = s.venue.slug;
    }
    const repick = changedAnswers ? stopsToRepick(this.answers, next) : new Set<Stop>();
    const keptReasons: Record<string, string> = {};
    const oldCuration = changedAnswers ? await cachedCuration(this.userId, this.answers) : null;
    if (changedAnswers) {
      for (const s of this.shown.stops) {
        if (!s.venue || repick.has(s.stop) || !next.stops.includes(s.stop)) continue;
        swaps[s.stop] = s.venue.slug;
        const reason = oldCuration?.reasons?.[s.venue.slug];
        if (reason) keptReasons[s.venue.slug] = reason;
      }
      const needsNewPicks = next.stops.some((stop) => !swaps[stop]);
      // New answers get Claude's usual curation for the stops that change; the chat's own picks then sit on top.
      if (needsNewPicks) await curateNight(this.userId, next, 8000);
      else if (oldCuration) await saveCuration(this.userId, next, oldCuration);
      if (Object.keys(keptReasons).length) await saveCuration(this.userId, next, { reasons: keptReasons });
      await moveSavedNight(this.userId, before, next);
    }
    for (const p of picks) if (next.stops.includes(p.stop)) swaps[p.stop] = p.slug;
    const pinned: Answers = { ...next, swaps: Object.keys(swaps).length ? swaps : undefined };

    const candidates = await planCandidates(pinned);
    const extraSlugs = picks.map((p) => p.slug).filter((slug) => !candidates.some((v) => v.slug === slug));
    for (const slug of extraSlugs) {
      const v = await getVenue(slug);
      if (v) candidates.push(v);
    }
    // A venue that's staying keeps the reason it had: what Claude writes when pinning it is
    // about the change ("kept as it is"), not the venue.
    const newPicks = picks.filter((p) => this.shown.stops.find((s) => s.stop === p.stop)?.venue?.slug !== p.slug);
    if (newPicks.length) {
      await saveCuration(this.userId, pinned, {
        reasons: Object.fromEntries(newPicks.map((p) => [p.slug, p.reason.replace(/\s+/g, " ").trim().slice(0, 300)])),
      });
    }
    const curated: Curated | null = await cachedCuration(this.userId, pinned);
    const plan = buildPlan(pinned, candidates, listAreas(), londonToday(), curated ?? undefined);

    const problems = picks
      .filter((p) => plan.stops.find((s) => s.stop === p.stop)?.venue?.slug !== p.slug)
      .map((p) => `Couldn't use ${p.slug} for ${p.stop}: it's closed at that time, out of budget or too far from the stop before.`);

    // Keep only the swaps that took, so the link doesn't carry dead ones.
    const kept = Object.fromEntries(Object.entries(swaps).filter(([stop, slug]) => plan.stops.find((s) => s.stop === stop)?.venue?.slug === slug));
    this.answers = { ...pinned, swaps: Object.keys(kept).length ? kept : undefined };
    this.planKey = encodeAnswers(this.answers);
    // Booked venues on screen that this plan no longer has at the same stop.
    const replacesBooked = this.shown.stops.flatMap((s) =>
      s.venue && this.booked.has(s.venue.slug) && plan.stops.find((n) => n.stop === s.stop)?.venue?.slug !== s.venue.slug
        ? [{ stop: s.stop, slug: s.venue.slug, name: s.venue.name }]
        : [],
    );
    this.emit({ t: "plan", key: this.planKey, replacesBooked: replacesBooked.length ? replacesBooked : undefined });

    return { content: [...problems, describePlan(plan, this.booked)].join("\n") };
  }
}

/**
 * One chat turn: the guest's latest message, with the earlier conversation as text.
 * Streams events through `emit`. Returns the plan key the guest is now on.
 */
export async function runChat(
  client: Anthropic,
  userId: string,
  planKey: string,
  answers: Answers,
  history: ChatTurn[],
  emit: (e: ChatEvent) => void,
  booked: Set<string> = new Set(), // venue slugs the guest marked as booked for this night
): Promise<string> {
  const plan = await currentPlan(userId, answers);
  const session = new Session(userId, answers, planKey, emit, plan, booked);

  const messages: Anthropic.Beta.BetaMessageParam[] = history.map((m) => ({ role: m.role, content: m.content }));
  const system: Anthropic.Beta.BetaTextBlockParam[] = [
    { type: "text", text: systemPrompt() },
    { type: "text", text: describePlan(plan, booked) },
  ];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

  try {
    for (let round = 0; round <= maxToolRounds; round++) {
      const stream = client.beta.messages.stream(
        {
          model: chatModel,
          max_tokens: 8000,
          output_config: { effort: "low" },
          cache_control: { type: "ephemeral" },
          system,
          tools,
          messages,
          ...(supportsFallbacks(chatModel) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
        },
        { timeout: 60_000 },
      );
      stream.on("text", (delta) => emit({ t: "text", v: delta }));
      const message = await stream.finalMessage();
      usage.input_tokens += message.usage.input_tokens;
      usage.output_tokens += message.usage.output_tokens;
      usage.cache_read_input_tokens += message.usage.cache_read_input_tokens ?? 0;
      usage.cache_creation_input_tokens += message.usage.cache_creation_input_tokens ?? 0;

      if (message.stop_reason === "refusal") {
        emit({ t: "text", v: "Sorry, I can't help with that one. Ask me anything about your night." });
        break;
      }
      const toolUses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (message.stop_reason !== "tool_use" || toolUses.length === 0) break;
      if (round === maxToolRounds) {
        emit({ t: "text", v: "\n\nThat took more digging than I expected. Ask again and I'll pick up from here." });
        break;
      }

      emit({ t: "reset" });
      messages.push({ role: "assistant", content: message.content });
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      let finalReply: string | null = null; // set when update_plan worked: its reply ends the turn
      for (const use of toolUses) {
        const input = use.input && typeof use.input === "object" ? (use.input as Input) : null;
        if (!input) {
          results.push({ type: "tool_result", tool_use_id: use.id, is_error: true, content: "Input wasn't valid JSON. Try again." });
          continue;
        }
        try {
          const r = await session.run(use.name, input);
          results.push({ type: "tool_result", tool_use_id: use.id, content: r.content, is_error: r.isError });
          if (use.name === "update_plan" && !r.isError && typeof input.reply === "string" && input.reply.trim()) {
            finalReply = input.reply.trim();
          }
        } catch (err) {
          console.error("[chat] tool failed", use.name, err);
          results.push({ type: "tool_result", tool_use_id: use.id, is_error: true, content: "That didn't work on our side. Try something else." });
        }
      }
      messages.push({ role: "user", content: results });
      // The plan changed and the reply was written with it: no extra round just to say so.
      if (finalReply) {
        emit({ t: "text", v: finalReply });
        break;
      }
    }
  } finally {
    void recordUsage(userId, "chat", chatModel, usage);
  }
  return session.planKey;
}
