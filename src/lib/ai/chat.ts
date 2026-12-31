import Anthropic from "@anthropic-ai/sdk";
import { chatModel, recordUsage, supportsFallbacks } from "@/lib/ai/config";
import { cachedCuration, curateNight, saveCuration } from "@/lib/ai/curate";
import { timeText, venueDetails, venueLine } from "@/lib/ai/venue-text";
import { clock, hoursLine, londonToday, longDate, nightMinutes } from "@/lib/format";
import {
  activeStops,
  budgetBand,
  cuisineLabel,
  cuisineOptions,
  encodeAnswers,
  energyOptions,
  energyOptionsFor,
  extraSlots,
  groupOptions,
  isExtra,
  kindOptions,
  maxCuisines,
  maxPartySize,
  maxStay as longestStay,
  minStay as shortestStay,
  musicOptions,
  needsMusic,
  nightOrder,
  normalizeAnswers,
  slotLabel,
  slotStop,
  stopOrder,
  stopsFor,
  toExtra,
  transportOptions,
  vibeOptions,
  type Answers,
  type ExtraSlot,
  type Slot,
  type Stop,
} from "@/lib/plan/answers";
import {
  buildPlan,
  closingTimeIfOpen,
  distanceKm,
  fitsAfter,
  isLgbtq,
  lgbtqWords,
  lookScore,
  pinnedVenues,
  retime,
  type Plan,
  type PlannedStop,
} from "@/lib/plan/build";
import { searchKey, whereLabel } from "@/lib/plan/describe";
import { holidayOn } from "@/lib/plan/holidays";
import { hasPassed, londonNow, minutesUntil, nightOver, startPassed } from "@/lib/plan/past";
import { moveSavedNight } from "@/lib/plan/saved";
import type { Venue, VenueType } from "@/lib/types";
import { findVenuesByName, getArea, getVenue, listAreas, nearbyVenues, planCandidates, shownAreas } from "@/lib/venues";

// The chat on the plan page, before the night and during it. The guest asks for anything
// ("somewhere cheaper for drinks", "add a pub before the club", "this place is full") and
// Claude sorts it out, searching our venues and reshaping the plan with tools (L-019).
// find_venues keeps to the form's brief; search_nearby only cares what's open and close,
// so a request outside the brief is never a no. A place that isn't ours goes in by name.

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

const maxToolRounds = 8;

const stopEnum = ["dinner", "drinks", "club"] as const;
const slotEnum = [...stopEnum, ...extraSlots];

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
      "Search for a different venue for one of the form's stops (dinner, drinks, club), keeping to the guest's brief: their area, budget level, energy and vibe. Use it when they want something else along the same lines, or the same lines with one thing changed (cheaper, livelier, a rooftop). Overrides apply to this search only. If it comes back empty or too narrow, use search_nearby.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        stop: { type: "string", enum: [...stopEnum], description: "dinner = restaurant, drinks = bar, club = dancing" },
        area: { type: "string", description: "Area slug (see the list in the instructions), 'region:central', or 'anywhere'. Leave out to keep the plan's area." },
        budget: { type: "integer", enum: [1, 2, 3, 4], description: "Budget level, 1 lowest to 4 highest. Leave out to keep the plan's." },
        energy: { type: "string", enum: energyOptionsFor(undefined).map((e) => e.value) },
        vibes: { type: "array", items: { type: "string", enum: vibeOptions.map((v) => v.value) } },
        group: { type: "string", enum: groupOptions.map((g) => g.value) },
        cuisines: cuisinesSchema,
        music: { type: "string", enum: musicOptions.map((m) => m.value) },
        keywords: { type: "string", description: "Optional words to look for in names, categories and tastes. Commas separate alternatives, e.g. 'karaoke, darts'." },
      },
      required: ["stop"],
      additionalProperties: false,
    },
  },
  {
    name: "search_nearby",
    description:
      "Search every venue we have around a place at a time, ignoring the form's budget, energy and vibe. Only opening hours and distance count. Use it for anything the guest wants to add or do that isn't one of the form's choices: a pub between two stops, a bite after the club, somewhere round the corner when a place is full, what's still open now. Returns the closest matches with the walk from there and closing times. If nothing matches the words, it returns the nearest alternatives and says so.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        type: { type: "string", enum: [...stopEnum], description: "dinner = anywhere to eat, drinks = bars and pubs, club = clubs and late bars with dancing" },
        near: { type: "string", description: "Where to look around: a stop in the plan (e.g. 'drinks'), a venue's slug or name, or an area slug. For somewhere between two stops, use the earlier one." },
        at: { type: "string", description: "HH:MM they'd arrive, 24-hour. Leave out for when they'd leave the stop given in `near`. If they're out now, use the time now." },
        look: { type: "string", description: "What they're after in a word or two, e.g. 'pub', 'cocktail', 'pizza, burger', 'dessert'. Commas separate alternatives." },
        maxPrice: { type: "integer", enum: [1, 2, 3, 4], description: "Only when they want it cheap: the top price level." },
        withinKm: { type: "number", description: "How far to look. 1.2 when left out; up to 5." },
      },
      required: ["type", "near"],
      additionalProperties: false,
    },
  },
  {
    name: "venue_details",
    description:
      "Everything we hold on one venue: categories, price, rating, address, hours for each day, booking, dress code and notes. Use it to answer questions about a venue, and to check whether a place the guest names is one of ours before saying anything about it.",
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
      "Change the guest's plan in any way: add, drop or reorder stops, swap venues, set times and lengths, or change their answers. Do everything they asked for in one call. Every stop you don't mention keeps its venue, and the times around it move to fit. Returns the new plan, which the guest sees straight away, and anything that didn't work out.",
    eager_input_streaming: true,
    input_schema: {
      type: "object",
      properties: {
        add: {
          type: "array",
          description: "New stops. A night can have up to four extra ones, of any sort, anywhere in the order.",
          items: {
            type: "object",
            properties: {
              type: { type: "string", enum: [...stopEnum], description: "dinner = any food, drinks = a bar or pub, club = dancing" },
              after: { type: "string", description: "The stop it comes after: its id in the plan, or the slug of a venue (one you're adding in this call works too). 'start' puts it first." },
              slug: { type: "string", description: "The venue, from search_nearby, find_venues or venue_details." },
              place: { type: "string", description: "Instead of slug: the name of the guest's own place when it isn't one of ours, e.g. a friend's flat, a gig, or a restaurant they've booked themselves." },
              label: { type: "string", description: "The heading on the plan, one to three words, e.g. 'Pub', 'Quick drink', 'Late bite', 'Drinks at Sam's'." },
              look: { type: "string", description: "What sort of place it is, for finding swaps, e.g. 'pub'." },
              time: { type: "string", description: "HH:MM they'd arrive. Only when they gave a time or they're out now; otherwise it follows the stop before." },
              minutes: { type: "integer", description: "How long they'll be there. About an hour when left out." },
              reason: { type: "string", description: "One sentence, at most 25 words, to the guest, on what makes this venue right for the night. Not needed for their own place." },
            },
            required: ["type", "after", "label"],
            additionalProperties: false,
          },
        },
        remove: { type: "array", items: { type: "string", enum: slotEnum }, description: "Stops to drop from the night." },
        order: { type: "array", items: { type: "string", enum: slotEnum }, description: "Every stop's id in the new order, when they want existing stops moved round." },
        timing: {
          type: "array",
          description:
            "When they get to a stop, or how long they stay. Use it for a booking they've made or moved, running late, starting a stop now, or staying longer or shorter. The rest of the night shifts to fit.",
          items: {
            type: "object",
            properties: {
              stop: { type: "string", enum: slotEnum },
              time: { type: "string", description: "HH:MM they arrive." },
              minutes: { type: "integer", description: "How long they're there, 15 to 360." },
            },
            required: ["stop"],
            additionalProperties: false,
          },
        },
        picks: {
          type: "array",
          description: "A different venue for a stop already in the plan. Any venue of ours works, inside or outside their brief, as long as it's open then.",
          items: {
            type: "object",
            properties: {
              stop: { type: "string", enum: slotEnum },
              slug: { type: "string" },
              reason: { type: "string", description: "One sentence, at most 25 words, to the guest, on what makes this venue right for the night. Never about the change, the booking or keeping it." },
            },
            required: ["stop", "slug", "reason"],
            additionalProperties: false,
          },
        },
        changes: {
          type: "object",
          description:
            "New answers to the form, for a change to the whole night. Changing the area, budget, energy, vibes or group picks every venue again, so only use those when that's what they want.",
          properties: {
            date: { type: "string", description: "YYYY-MM-DD, to move the night to another day." },
            area: { type: "string" },
            transport: { type: "string", enum: transportOptions.map((t) => t.value) },
            start: { type: "string", description: "HH:MM, 24-hour, when the whole night starts. 00:00 is midnight at the end of the night. Never a time that has passed." },
            group: { type: "string", enum: groupOptions.map((g) => g.value) },
            partySize: { type: "integer", minimum: 1, maximum: maxPartySize },
            kind: { type: "string", enum: kindOptions.map((k) => k.value) },
            budget: { type: "integer", enum: [1, 2, 3, 4] },
            energy: { type: "string", enum: energyOptionsFor(undefined).map((e) => e.value) },
            vibes: { type: "array", items: { type: "string", enum: vibeOptions.map((v) => v.value) } },
            cuisines: cuisinesSchema,
            music: { type: "string", enum: musicOptions.map((m) => m.value) },
          },
          additionalProperties: false,
        },
        reply: {
          type: "string",
          description:
            "Your whole reply to the guest, shown once the plan has updated: one or two short, friendly sentences, at most 35 words, saying what you did and, for a new place, its name and why it works. e.g. \"Done, I've popped The Windmill in after drinks. It's a proper pub two minutes from Maddox, so you won't lose any dancing time.\" Leave out times you didn't set yourself: the page shows them.",
        },
      },
      required: ["reply"],
      additionalProperties: false,
    },
  },
];

function systemPrompt(): string {
  const areas = shownAreas()
    .map((a) => `${a.slug} (${a.name})`)
    .join(", ");
  return `You're the Plan My Nights concierge: the friend who knows London's restaurants, bars and clubs and sorts things out. You're talking to a guest on the page showing their night out. They might be planning it, tweaking it a week later, or out right now with a drink in hand. Whatever they ask, find a way to help and get it done.

The plan is theirs to bend. The form they filled in was a starting point, not a set of rules: when they ask for something outside it (a cheap pub on a smart night, a second bar, chips at 2am, a club across town), that's what they want now, so do it.

How you help:
- Make the change, don't discuss it. When they ask for something different, choose the most sensible version, call update_plan, and tell them what you did. They can always ask again. Only ask a question when a wrong guess would really cost them, and then still suggest something.
- Something extra ("another bar before the club", "food after", "somewhere for one more") is a new stop: find it with search_nearby, then update_plan with add. There's no limit of one stop per type. When they name a kind of place (a pub, a wine bar), choose one that is plainly that. If adding or moving something cuts another stop short or drops it, say so.
- A different venue for one stop is a pick: find_venues to stay within their brief, search_nearby for anything else. Leave the other stops alone.
- Dropping, reordering, staying longer, running late, or a booking at a new time are remove, order and timing.
- Changes to the whole night (who's coming, the mood, the area, the day, the overall budget) are changes. "Make it cheaper" with no stop named means one budget level down; if it's already level 1, pick the cheapest well-rated places instead.
- When they only want ideas ("any good pubs near there?", "what else is around?"), give them two or three by name with a few words on each, and offer to add one. If they then say "yes" or "the second one", add it.
- If the first search doesn't have it, look again before you answer: other words, further out, a bit later. If it really isn't there, give the closest thing you did find and say in a few words how it differs.
- Never answer with what you can't do, how the plan works, or its slots, tools and limits. Don't send them off to find somewhere themselves. If part of a request is out of reach (making the booking for them, ordering a cab), do the rest and point them to the quickest way, such as the Book button on that stop's card.

When they're out (the plan says what time it is and which stop they're on):
- Think in terms of now. "This place is dead", "it's full", "where next?", "what's still open?" need somewhere close to where they are, open now and for a good while yet: search_nearby around their current stop at the time now. Then change that stop, or add the new place after it, with its time set to now.
- Running late or staying put: use timing so the rest of the night moves with them, and drop a stop if there's no longer time for it.
- Stops they've already been to are done. Leave them as they are.

Reading requests: "lads' night", "the boys", "the girls" means friends, buzzy and lively, usually drinks with dancing later. "Fun night out" means buzzier energy and often dancing. "Romantic", "anniversary" means a date. "Classy", "fancy", "treat" means a higher budget and an aesthetic vibe. "Gay bar", "queer", "LGBT" means the lgbtq vibe; never suggest it unasked.

What you know:
- Venues you recommend come from our tools or the plan. Before you say anything about a place they name, or say it isn't one of ours, look it up with venue_details.
- If it isn't one of ours, it can still be in their night: add it with place and say they should check its hours. Don't describe it.
- Venue facts (prices, hours, events, dishes, views, whether there's a DJ that night) come only from what the tools say. If we don't hold one, say so in a few words, share what we do know, and suggest a quick check with the venue. Only say a venue has views or a roof terrace if it's marked ROOFTOP. You can't see how busy anywhere is right now, so never say a place has room. Only give a walking time a tool has given you for that exact pair of places.
- For everything else around a night out (what to wear, getting home, how long something takes, what to order, how to plan a surprise, keeping a big group happy), help from general knowledge like a friend would. Say to check anything that changes, such as last trains.
- If someone sounds unwell or unsafe, put that first: venue staff can help, and 999 in an emergency.
- If they ask about something that has nothing to do with going out in London, bring it back to their night in a friendly way.

How you write:
- Warm, relaxed and brief, in British English: usually one to three sentences. No markdown, no exclamation marks, no gushing. Two or three suggestions can go on separate lines.
- Write once, at the end. Nothing before or between tool calls. update_plan's reply is your whole answer for that turn, and nothing more is written after it unless it reports a problem: then fix it with another call, or tell them plainly what you did instead.
- Never claim a change you haven't made with update_plan.
- Never move the night or a stop to a time that has passed.
- If they ask whether they're talking to a person, say you're an AI assistant. Don't bring it up otherwise.
- Stops marked BOOKED stay where they are unless the guest asks to change that one; the page then checks with them before it goes. A booked stop's time only moves if they've moved the booking.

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
    needsMusic(a) ? `Music: ${label(musicOptions, a.music)}.` : "",
    startPassed(a) && !nightOver(a.date) ? "The night has started: they may well be out now." : "",
    holidayOn(a.date) ? `The night is ${holidayOn(a.date)!.name}: the opening hours we hold are usual hours and may not apply. Say so if they ask about hours.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function describePlan(plan: Plan, booked: Set<string> = new Set()): string {
  const now = londonNow();
  const sinceStart = nightNow(plan.answers);
  const lines = [`Now in London: ${longDate(now.date)}, ${clock(now.minutes)}.`, `The guest's answers: ${describeAnswers(plan.answers)}`, "", "The plan as they see it now, in order (each stop's id first):"];
  for (const s of plan.stops) {
    if (!s.venue) {
      lines.push(`- ${s.stop}: ${s.label}: nothing found that fits.`);
      continue;
    }
    const marks = [
      booked.has(s.venue.slug) ? "BOOKED" : "",
      plan.answers.times?.[s.stop] ? "time set" : "",
      sinceStart !== null && s.arrive <= sinceStart ? (s.untilLate || (s.leave ?? 0) > sinceStart ? "THEY SHOULD BE HERE NOW" : "been and gone") : "",
    ].filter(Boolean);
    const mark = marks.length ? `(${marks.join(", ")}) ` : "";
    if (s.venue.own) {
      lines.push(`- ${s.stop}: ${mark}${s.label} at ${timeText(s.arrive)} until ${s.untilLate ? "late" : timeText(s.leave ?? s.arrive)}: ${s.venue.name}, the guest's own place (not one of ours, so we hold no details)`);
      continue;
    }
    const travel = s.travel ? ` (${s.travel.minutes} min ${s.travel.mode === "walk" ? "walk" : `by ${s.travel.mode}`} from the stop before)` : "";
    lines.push(`- ${s.stop}: ${mark}${s.label} at ${timeText(s.arrive)} until ${s.untilLate ? "late" : timeText(s.leave ?? s.arrive)}${travel}: ${venueLine(s.venue, [`open until ${timeText(s.closes ?? 0)}`])}`);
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
  // A new kind of night brings its stops with it, in their usual place among any they've added.
  const kind = kindOptions.find((k) => k.value === merged.kind)?.value ?? answers.kind;
  const stops = stopsFor(kind, typeof merged.start === "string" ? merged.start : answers.start);
  if (answers.order && stops.join() !== answers.stops.join()) {
    const order = [...answers.order];
    for (const stop of stops) {
      if (answers.stops.includes(stop)) continue;
      const later = order.findIndex((s) => !isExtra(s) && stopOrder.indexOf(s) > stopOrder.indexOf(stop));
      order.splice(later < 0 ? order.length : later, 0, stop);
    }
    merged.order = order;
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

type Result = { content: string; isError?: boolean; problems?: boolean };

const obj = (v: unknown): Input => (v && typeof v === "object" && !Array.isArray(v) ? (v as Input) : {});
const list = (v: unknown): Input[] => (Array.isArray(v) ? v.filter((x): x is Input => Boolean(x) && typeof x === "object") : []);
const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
/** "HH:MM" on the quarter-hour clock the model writes, or undefined. */
const hhmm = (v: unknown): string | undefined => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : undefined);
const validSlot = (v: unknown): v is Slot => stopOrder.includes(v as Stop) || isExtra(v as Slot);
const roundUp = (minutes: number) => Math.ceil(minutes / 15) * 15;
const walkMinutes = (km: number) => Math.max(1, Math.round(((km * 1.3) / 4.8) * 60)); // as estimateTravel()

/** Minutes on the night's own clock (past 1440 after midnight) for the time now, or null when it isn't on. */
function nightNow(a: Pick<Answers, "date" | "start">): number | null {
  if (!startPassed(a) || nightOver(a.date)) return null;
  return -minutesUntil(a.date, 0);
}

class Session {
  /** Booked venues the plan no longer has: the page asks before it changes. */
  replacesBooked: BookedChange[] = [];
  private plan: Plan; // as it stands after each update

  answers: Answers;
  planKey: string;
  private userId: string;
  private emit: (e: ChatEvent) => void;
  private shown: Plan; // the plan on the guest's screen when they sent the message
  private booked: Set<string>;

  constructor(userId: string, answers: Answers, planKey: string, emit: (e: ChatEvent) => void, shown: Plan, booked: Set<string>) {
    this.userId = userId;
    this.answers = answers;
    this.planKey = planKey;
    this.emit = emit;
    this.shown = shown;
    this.plan = shown;
    this.booked = booked;
  }

  async run(name: string, input: Input): Promise<Result> {
    if (name === "find_venues") return this.findVenues(input);
    if (name === "search_nearby") return this.searchNearby(input);
    if (name === "venue_details") return this.venueDetails(input);
    if (name === "update_plan") return this.updatePlan(input);
    return { content: `Unknown tool ${name}`, isError: true };
  }

  private looking(stop: Stop) {
    this.emit({ t: "status", v: `Looking for ${stop === "club" ? "somewhere to dance" : stop === "dinner" ? "somewhere to eat" : "bars"}…` });
  }

  private async findVenues(input: Input): Promise<Result> {
    const stop = input.stop as Stop;
    if (!stopOrder.includes(stop)) return { content: "stop must be dinner, drinks or club", isError: true };
    this.looking(stop);
    const { keywords, ...rest } = input;
    const overrides = Object.fromEntries(Object.entries(rest).filter(([k]) => k !== "stop"));
    let search = withChanges(this.answers, overrides);
    if (!search.stops.includes(stop)) search = { ...search, kind: "full", stops: ["dinner", "drinks", "club"], order: undefined };

    // Search from where the guest will be: the stop before this one in their current plan.
    const stops = this.plan.stops;
    const at = stops.findIndex((s) => s.stop === stop);
    const index = at >= 0 ? at : stops.findIndex((s) => stopOrder.indexOf(slotStop(this.answers, s.stop)) > stopOrder.indexOf(stop));
    const before = stops.slice(0, index < 0 ? stops.length : index).findLast((s) => s.venue && !s.venue.own);
    const earliest = before?.leave ?? stops[at]?.arrive ?? nightMinutes(search.start);
    const candidates = await planCandidates(search, [stop]);
    let found = fitsAfter(stop, search, candidates, listAreas(), before?.venue ?? null, earliest, londonToday());
    const from = before?.venue ? ` after ${before.venue.name}` : "";
    const lines = (max: number) => found.slice(0, max).map((e) => `- ${venueLine(e.venue, [`open until ${timeText(e.closes)}`])}`).join("\n");
    if (found.length === 0) return { content: `Nothing open for ${stop} fits that brief${from}. Try search_nearby, or another area or budget.` };
    const wanted = text(keywords);
    if (wanted) {
      const hits = found.filter((e) => lookScore(e.venue, wanted) > 0);
      if (hits.length === 0) return { content: `Nothing within the brief mentions "${wanted}" (search_nearby looks beyond it). Closest options:\n${lines(8)}` };
      found = hits.sort((a, b) => lookScore(b.venue, wanted) - lookScore(a.venue, wanted));
    }
    return { content: `Venues for ${stop}${from}, arriving about ${timeText(found[0].arrive)}. Any can be picked:\n${lines(12)}` };
  }

  /** Where search_nearby should look around: a stop in the plan, one of our venues, or an area. */
  private async pointFor(near: string): Promise<{ name: string; lat: number; lng: number; stop?: PlannedStop } | null> {
    const stops = this.plan.stops.filter((s) => s.venue);
    const stop = stops.find((s) => s.stop === near || s.venue!.slug === near || s.venue!.name.toLowerCase() === near.toLowerCase());
    if (stop) return { name: stop.venue!.name, lat: stop.venue!.lat, lng: stop.venue!.lng, stop };
    const area = getArea(near) ?? listAreas().find((a) => a.name.toLowerCase() === near.toLowerCase());
    if (area) return area;
    return (/^[a-z0-9-]+$/.test(near) ? await getVenue(near) : undefined) ?? (await findVenuesByName(near, 1))[0] ?? null;
  }

  private async searchNearby(input: Input): Promise<Result> {
    const stop = input.type as Stop;
    if (!stopOrder.includes(stop)) return { content: "type must be dinner, drinks or club", isError: true };
    this.looking(stop);
    const point = await this.pointFor(text(input.near) ?? "");
    if (!point) return { content: `We don't know "${input.near}". Use a stop in the plan, one of our venues, or an area slug.`, isError: true };

    const now = nightNow(this.answers);
    const asked = hhmm(input.at);
    const arrive = asked ? nightMinutes(asked) : Math.max(point.stop?.leave ?? nightMinutes(this.answers.start), now ?? 0);
    const look = text(input.look);
    const asksLgbtq = this.answers.vibes.includes("lgbtq") || lgbtqWords.test(look ?? "");
    const types: VenueType[] = stop === "club" ? ["club", "bar"] : stop === "drinks" ? ["bar"] : ["restaurant"];
    const inPlan = new Set(this.plan.stops.flatMap((s) => (s.venue ? [s.venue.slug] : [])));
    const maxPrice = [1, 2, 3, 4].includes(Number(input.maxPrice)) ? Number(input.maxPrice) : undefined;
    const search = async (km: number) =>
      (await nearbyVenues({ lat: point.lat, lng: point.lng, km, types, look, maxPrice, limit: 150 }))
        .filter((v) => !inPlan.has(v.slug) && (asksLgbtq || !isLgbtq(v)))
        .flatMap((v) => {
          const closes = closingTimeIfOpen(v, this.plan.weekday, arrive, 30);
          return closes === null ? [] : [{ v, closes, match: look ? lookScore(v, look) : 1 }];
        });
    let km = Math.min(Math.max(Number(input.withinKm) || 1.2, 0.3), 5);
    let found = await search(km);
    if (!found.some((f) => f.match > 0) && km < 3) {
      const wider = await search(3);
      if (wider.length && (found.length === 0 || wider.some((f) => f.match > 0))) [found, km] = [wider, 3];
    }
    if (found.length === 0) return { content: `Nothing of ours is open around ${point.name} at ${timeText(arrive)}, up to ${km} km away. Try another time, another type (a bar may do food), or look further.` };

    const hits = found.filter((f) => f.match > 0);
    const after = point.stop && this.plan.stops[this.plan.stops.indexOf(point.stop) + 1]?.venue;
    const walk = (f: { v: Venue }, to: { lat: number; lng: number }) => walkMinutes(distanceKm(f.v, to));
    const lines = (hits.length ? hits : found).slice(0, 14).map(({ v, closes }) =>
      `- ${venueLine(v, [
        `open until ${timeText(closes)}`,
        `${walk({ v }, point)} min walk from ${point.name}`,
        after && !after.own ? `${walk({ v }, after)} min walk to ${after.name}` : "",
      ].filter(Boolean))}`,
    );
    const head = look && !hits.length ? `Nothing open there matches "${look}". The nearest alternatives` : `Open at ${timeText(arrive)} around ${point.name}`;
    return { content: `${head}, best match first. Any can be added or picked, whatever its price:\n${lines.join("\n")}` };
  }

  private async venueDetails(input: Input): Promise<Result> {
    const slug = text(input.slug);
    const name = text(input.name);
    const venue = (slug && (await getVenue(slug))) || (name && (await findVenuesByName(name, 1))[0]) || null;
    if (!venue) {
      return { content: `${name ?? slug ?? "That"} isn't one of our venues, so we hold nothing on it. It can still go in the plan as the guest's own place (update_plan, add with place).` };
    }
    return { content: venueDetails(venue) };
  }

  private async updatePlan(input: Input): Promise<Result> {
    this.emit({ t: "status", v: "Updating your plan…" });
    const was = this.answers;
    const problems: string[] = [];
    const changes = obj(input.changes);
    const picks = list(input.picks).flatMap((p) => (validSlot(p.stop) && text(p.slug) ? [{ stop: p.stop, slug: text(p.slug)!, reason: text(p.reason) }] : []));
    const timing = list(input.timing).flatMap((t) => (validSlot(t.stop) ? [{ stop: t.stop, time: hhmm(t.time), minutes: Number(t.minutes) || undefined }] : []));

    // Nothing moves into the past (D-51), whatever was asked.
    const refuse = (why: string): Result => ({ content: `Nothing was changed: ${why}`, isError: true });
    const passed = (time: string) => refuse(`${time} has passed. It's ${clock(londonNow().minutes)} in London. Use a later time.`);
    if (nightOver(was.date) && !changes.date) return refuse("this night has been. Tell the guest, and offer to move it to another day (changes.date).");
    const start = hhmm(changes.start);
    if (changes.date !== undefined) {
      const date = text(changes.date);
      if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) return refuse("date must be YYYY-MM-DD.");
      if (hasPassed(date, nightMinutes(start ?? was.start))) return passed(`${start ?? was.start} on ${longDate(date)}`);
    } else if (start && hasPassed(was.date, nightMinutes(start))) return passed(start);

    // Stops they've already got to, unless this swaps one for somewhere else. They stay as they were.
    const now = changes.date === undefined ? nightNow(was) : null;
    const been = new Set(
      this.plan.stops.filter((s) => now !== null && s.arrive <= now && !picks.some((p) => p.stop === s.stop && p.slug !== s.venue?.slug)).map((s) => s.stop),
    );
    const tooLate = (stop: Slot | null, time: string) => now !== null && !(stop && been.has(stop)) && nightMinutes(time) < now - 15;

    let next = Object.keys(changes).length ? withChanges(was, changes) : { ...was };
    const changedAnswers = searchKey(next) !== searchKey(was);

    // Every venue on the plan stays (D-48) unless the new answers mean choosing again.
    const repick = new Set<Slot>(changedAnswers ? stopsToRepick(was, next) : []);
    if (next.area !== was.area) for (const s of nightOrder(next)) if (isExtra(s)) repick.add(s);
    for (const s of been) repick.delete(s);
    const swaps: Partial<Record<Slot, string>> = {};
    for (const s of this.plan.stops) if (s.venue && !s.venue.own && !repick.has(s.stop)) swaps[s.stop] = s.venue.slug;
    const kept = { ...swaps };

    // The shape of the night: stops moved, dropped and added.
    let order = [...nightOrder(next)];
    const extras: NonNullable<Answers["extras"]> = { ...next.extras };
    const times = { ...next.times };
    const stays = { ...next.stays };
    const reasons: Record<string, string> = {};
    const keepReason = (slug: string, reason?: string) => {
      if (reason) reasons[slug] = reason.replace(/\s+/g, " ").slice(0, 300);
    };
    if (Array.isArray(input.order)) {
      const asked = [...new Set(input.order)].filter((s): s is Slot => order.includes(s as Slot));
      if (asked.length) order = [...asked, ...order.filter((s) => !asked.includes(s))];
    }
    const removed = new Set((Array.isArray(input.remove) ? input.remove : []).filter((s) => order.includes(s as Slot)) as Slot[]);
    // Dropped after the new stops go in, so one can be added where another was.
    const added: { slot: ExtraSlot; slug?: string }[] = [];
    for (const a of list(input.add)) {
      const extra = toExtra({ stop: a.type, label: a.label, look: a.look, place: a.slug ? undefined : a.place });
      const slot = extraSlots.find((s) => !extras[s]);
      if (!extra) return refuse("each stop in add needs a type of dinner, drinks or club.");
      if (!slot) {
        problems.push(`Couldn't add ${extra.label}: there are already ${extraSlots.length} extra stops. Drop one, or change one with picks.`);
        continue;
      }
      const slug = text(a.slug);
      if (slug && !(await getVenue(slug))) {
        problems.push(`Couldn't add ${slug}: it isn't one of our venues. Use a slug from a search, or place for somewhere of the guest's own.`);
        continue;
      }
      const time = hhmm(a.time);
      if (time && tooLate(null, time)) return passed(time);
      extras[slot] = extra;
      const after = text(a.after) ?? "";
      const index = order.findIndex((s) => s === after || swaps[s] === after || extras[s as ExtraSlot]?.place === after);
      order.splice(after === "start" ? 0 : index >= 0 ? index + 1 : order.length, 0, slot);
      if (slug) swaps[slot] = slug;
      if (slug) keepReason(slug, text(a.reason));
      if (time) times[slot] = time;
      if (Number(a.minutes)) stays[slot] = Number(a.minutes);
      added.push({ slot, slug });
    }
    order = order.filter((s) => !removed.has(s));
    if (order.length === 0) return refuse("that would leave the night empty. Keep or add at least one stop.");
    for (const s of removed) {
      delete swaps[s];
      delete times[s];
      delete stays[s];
      if (isExtra(s)) delete extras[s];
    }
    for (const t of timing) {
      if (!order.includes(t.stop)) {
        problems.push(`There's no ${t.stop} stop in the plan to time.`);
        continue;
      }
      if (t.time && tooLate(t.stop, t.time)) return passed(t.time);
      if (t.time) times[t.stop] = t.time;
      if (t.minutes) stays[t.stop] = Math.min(Math.max(t.minutes, shortestStay), longestStay);
    }
    for (const p of picks) {
      if (!order.includes(p.stop)) {
        problems.push(`There's no ${p.stop} stop in the plan. Use add for a new one.`);
        continue;
      }
      swaps[p.stop] = p.slug;
      // A guest's own place swapped for one of ours.
      if (isExtra(p.stop) && extras[p.stop]?.place) extras[p.stop] = { ...extras[p.stop]!, place: undefined };
      // A venue that's staying keeps the reason it had: what's written when pinning it is about the change.
      if (kept[p.stop] !== p.slug) keepReason(p.slug, p.reason);
    }
    next = normalizeAnswers({ ...next, swaps, times, stays, extras, order }) ?? next;

    // New answers get Claude's usual curation for the stops nobody has chosen; the reasons
    // for the venues that stay go with them.
    if (changedAnswers) {
      const old = await cachedCuration(this.userId, was);
      if (activeStops(next).some((s) => !swaps[s])) await curateNight(this.userId, next, 8000);
      const keptReasons = Object.fromEntries(Object.values(kept).flatMap((slug) => (old?.reasons?.[slug] ? [[slug, old.reasons[slug]]] : [])));
      Object.assign(reasons, { ...keptReasons, ...reasons });
    }
    if (changedAnswers || Object.keys(reasons).length) await saveCuration(this.userId, next, { reasons });

    const candidates = await planCandidates(next);
    const curated = await cachedCuration(this.userId, next);
    const build = () => buildPlan(next, candidates, listAreas(), londonToday(), curated ?? undefined);
    let plan = build();
    // They stayed at the stop they're on until now, so the plan doesn't show a gap before what's next.
    // Not when they're on their way to the next one: they've left it already.
    const onTheWay = now !== null && this.plan.stops.some((s) => s.arrive > now && s.arrive <= now + 20);
    const current = now === null || onTheWay ? undefined : this.plan.stops.findLast((s) => s.arrive <= now);
    if (now !== null && current && been.has(current.stop) && !next.stays?.[current.stop]) {
      const left = plan.stops.find((s) => s.stop === current.stop);
      const until = Math.min(Math.floor(now / 5) * 5, current.closes ?? now);
      if (left && !left.untilLate && (left.leave ?? until) < until && until - left.arrive <= longestStay) {
        next = { ...next, stays: { ...next.stays, [current.stop]: until - left.arrive } };
        plan = build();
      }
    }
    // They're out already: a stop still to come starts now at the earliest, and the rest follow.
    for (let i = 0; now !== null && i < order.length; i++) {
      const late = plan.stops.find((s) => !been.has(s.stop) && s.arrive < now - 10 && !next.times?.[s.stop]);
      if (!late) break;
      next = { ...next, times: { ...next.times, [late.stop]: clock(roundUp(now)) } };
      plan = build();
    }

    // What didn't take, so the guest is never told otherwise.
    for (const s of plan.stops) {
      const wanted = next.swaps?.[s.stop];
      if (wanted && s.venue?.slug !== wanted) {
        const venue = candidates.find((v) => v.slug === wanted);
        const instead = s.venue ? `The plan has ${s.venue.name} there now.` : "That stop is empty now.";
        problems.push(
          venue
            ? `${venue.name} isn't open long enough at ${timeText(s.arrive)} (${hoursLine(venue.hours, plan.weekday)} that day). ${instead}`
            : `${wanted} isn't one of our venues. ${instead}`,
        );
      } else if (!s.venue) problems.push(`Nothing fits the ${s.label.toLowerCase()} stop. Find somewhere with search_nearby and pick it, or drop the stop.`);
    }
    for (const t of retime(next, plan.stops, plan.weekday)) {
      if (t?.clash) problems.push(`${slotLabel(next, t.stop)} is set for ${timeText(t.arrive)}, which leaves too little time at the stop before. Move one of them, unless the guest asked for exactly this.`);
    }

    // Every venue is named in the link, so the night stays exactly as they see it.
    this.answers = { ...next, swaps: pinnedVenues(plan.stops) };
    this.planKey = encodeAnswers(this.answers);
    this.plan = plan;
    const moved = this.answers.date !== this.shown.answers.date;
    this.replacesBooked = this.shown.stops.flatMap((s) =>
      s.venue && this.booked.has(s.venue.slug) && (moved || !plan.stops.some((n) => n.venue?.slug === s.venue!.slug))
        ? [{ stop: slotStop(this.shown.answers, s.stop), slug: s.venue.slug, name: s.venue.name }]
        : [],
    );
    this.emit({ t: "plan", key: this.planKey, replacesBooked: this.replacesBooked.length ? this.replacesBooked : undefined });

    const notes = problems.length ? `Your reply hasn't been shown yet, because of this:\n${problems.map((p) => `- ${p}`).join("\n")}\nFix it with another update_plan, or reply saying what happened.\n\n` : "";
    return { content: notes + describePlan(plan, this.booked), problems: problems.length > 0 };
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
        emit({ t: "text", v: "That one took a bit of digging. Say \"keep going\" and I'll pick up from here." });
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
          if (use.name === "update_plan" && !r.isError && !r.problems && typeof input.reply === "string" && input.reply.trim()) {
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
    // The saved night follows the change, unless the page still has to ask about a booking:
    // then it follows once they've said yes (moveNight() in app/plan/actions.ts).
    if (!session.replacesBooked.length) await moveSavedNight(userId, answers, session.answers);
  } finally {
    void recordUsage(userId, "chat", chatModel, usage);
  }
  return session.planKey;
}
