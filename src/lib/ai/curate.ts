import Anthropic from "@anthropic-ai/sdk";
import { after } from "next/server";
import { anthropic, curateModel, recordUsage, underDailyCap } from "@/lib/ai/config";
import { timeText, venueLine } from "@/lib/ai/venue-text";
import { londonToday, longDate, nightMinutes } from "@/lib/format";
import {
  budgetBand,
  cuisineLabel,
  energyOptions,
  formNight,
  groupOptions,
  kindOptions,
  musicOptions,
  needsCuisine,
  needsMusic,
  stopLabel,
  stopOrder,
  transportOptions,
  vibeOptions,
  type Answers,
  type Stop,
} from "@/lib/plan/answers";
import { hasLiveMusic, hasRoomVibe, liveMusicStop, musicStop, playsTheirMusic, roomStop, shortlist, stopCell, type Curated, type ShortlistEntry } from "@/lib/plan/build";
import { usingFit } from "@/lib/plan/fit";
import { searchKey, whereLabel } from "@/lib/plan/describe";
import { serviceSupabase } from "@/lib/supabase/service";
import { listAreas, planCandidates } from "@/lib/venues";

// Claude's pass over a plan: it chooses each stop's venue from a shortlist the
// engine has already checked (open on the night, in the area, in budget), with a
// line on why. Runs once per person per search; the result is stored in
// plan_curations and every later view reads it back.
//
// Only for signed-in people: the plan page never calls this for a guest behind the
// sign-up pop-up, so a search that never signs up costs nothing.

type Row = { status: "pending" | "done" | "failed"; result: Curated | null; updated_at: string };

// Bump the version when what Claude is shown or told changes, so older stored picks
// aren't reused. v3: the musts from docs/recommendations/LEARNINGS.md (QA round 1).
// v5: live music as a must, no notes to self in reasons (L-014).
// v7: LGBTQ+ only when asked for, Drinks and dancing, late starts (L-016).
// The 0 to 3 scores (L-015) give a different shortlist, so they keep their own picks.
// v8: music, Hidden gem and Aesthetic as musts (L-020), for nights that asked for one.
// v9: only venues that fit about as well as the best, and no chains (L-022). Nights planned
// before a version keep their picks: storedRow() falls back to the older keys.
const versions = () => (usingFit() ? ["v9", "v8", "v7", "v6"] : ["v9t", "v8t", "v7t", "v5"]);
const curationKeys = (a: Answers) => versions().map((v) => `${v}|${searchKey(a)}`);
const curationKey = (a: Answers) => curationKeys(a)[0];

const pendingFreshMs = 25_000; // a "pending" row older than this is a crashed run
const failedRetryMs = 10 * 60_000;

/** Stored result for this person's search, without calling Claude. */
export async function cachedCuration(userId: string, answers: Answers): Promise<Curated | null> {
  const row = await storedRow(userId, answers);
  return row?.status === "done" ? row.result : null;
}

/** For My nights: this search's picks, so the card shows the night as it was saved. */
export const savedCuration = cachedCuration;

/** Whether a run for this person's search is under way, so the page can pick it up when it lands. */
export async function curationPending(userId: string, answers: Answers): Promise<boolean> {
  const row = await readRow(userId, curationKey(answers));
  return row?.status === "pending" && Date.now() - new Date(row.updated_at).getTime() < pendingFreshMs;
}

/** Any signed-in person's stored reasons for this search, for friends opening a shared link. No AI call. */
export async function sharedCuration(answers: Answers): Promise<Curated | null> {
  const db = serviceSupabase();
  if (!db) return null;
  const { data } = await db
    .from("plan_curations")
    .select("result")
    .eq("search_key", curationKey(answers))
    .eq("status", "done")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ result: Curated | null }>();
  return data?.result ? { reasons: data.result.reasons, intro: data.result.intro } : null;
}

/**
 * Claude's picks for this search: from the store if they're there, otherwise curated
 * now. Waits at most `waitMs`; if Claude is slower, returns null (the caller shows the
 * scored plan) and the run finishes in the background so the next view has it.
 */
export async function curateNight(
  userId: string,
  night: Answers,
  waitMs: number,
  /** How long to wait on a run that's already under way. Defaults to waitMs. */
  pendingWaitMs = waitMs,
): Promise<Curated | null> {
  const db = serviceSupabase();
  const client = anthropic();
  if (!db || !client || !userId) return null;
  const answers = formNight(night); // stops the guest added in the chat aren't Claude's to pick here
  const key = curationKey(answers);
  const deadline = Date.now() + waitMs;

  const [row, allowed] = await Promise.all([storedRow(userId, answers), underDailyCap(userId, "curate")]);
  if (row?.status === "done") return row.result;
  const age = row ? Date.now() - new Date(row.updated_at).getTime() : Infinity;
  if (row?.status === "pending" && age < pendingFreshMs) return pollRow(userId, key, Date.now() + pendingWaitMs);
  if (row?.status === "failed" && age < failedRetryMs) return null;
  if (!allowed) return null;

  const { error } = await db
    .from("plan_curations")
    .upsert(
      { user_id: userId, search_key: key, answers, status: "pending", result: null, updated_at: new Date().toISOString() },
      { onConflict: "user_id,search_key" },
    );
  if (error) {
    console.error("[curate] couldn't claim", error.message);
    return null;
  }

  const job = runCuration(client, userId, key, answers);
  try {
    after(() => job); // keep the run alive after the response if it's slow
  } catch {}
  return Promise.race([job, sleep(Math.max(0, deadline - Date.now())).then(() => null)]);
}

/**
 * Store a curation the chat made (new picks and reasons for a changed plan), merged
 * over whatever was there.
 */
export async function saveCuration(userId: string, answers: Answers, patch: Curated): Promise<void> {
  const db = serviceSupabase();
  if (!db) return;
  const key = curationKey(answers);
  const current = (await storedRow(userId, answers))?.result ?? {};
  const merged: Curated = {
    picks: { ...current.picks, ...patch.picks },
    alternatives: { ...current.alternatives, ...patch.alternatives },
    reasons: { ...current.reasons, ...patch.reasons },
    intro: patch.intro ?? current.intro,
  };
  await db
    .from("plan_curations")
    .upsert(
      { user_id: userId, search_key: key, answers, status: "done", result: merged, updated_at: new Date().toISOString() },
      { onConflict: "user_id,search_key" },
    );
}

/** This search's row: the newest finished one, else whatever the current version has (a run under way, or a failed one). */
async function storedRow(userId: string, answers: Answers): Promise<Row | null> {
  // One lookup per key, not .in(): the keys hold JSON, and .in() doesn't escape the quotes
  // inside a value, so the database turns the whole request down.
  const rows = await Promise.all(curationKeys(answers).map((key) => readRow(userId, key)));
  return rows.find((r) => r?.status === "done") ?? rows[0] ?? null;
}

async function readRow(userId: string, key: string): Promise<Row | null> {
  const db = serviceSupabase();
  if (!db) return null;
  const { data, error } = await db
    .from("plan_curations")
    .select("status, result, updated_at")
    .eq("user_id", userId)
    .eq("search_key", key)
    .maybeSingle<Row>();
  if (error) console.error("[curate] couldn't read stored picks", error.message);
  return data;
}

async function pollRow(userId: string, key: string, deadline: number): Promise<Curated | null> {
  while (Date.now() < deadline) {
    await sleep(Math.min(300, Math.max(0, deadline - Date.now())));
    const row = await readRow(userId, key);
    if (row?.status === "done") return row.result;
    if (row?.status !== "pending") return null;
  }
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- The run ----------

async function runCuration(client: Anthropic, userId: string, key: string, answers: Answers): Promise<Curated | null> {
  const db = serviceSupabase()!;
  const started = Date.now();
  try {
    const [candidates, flags] = await Promise.all([planCandidates(answers), diversityFlags(userId, key)]);
    const lists = shortlist(answers, candidates, listAreas(), `${userId}:${key}`, { top: 8, explore: 6, today: londonToday() });
    if ([...lists.values()].every((l) => l.length === 0)) {
      await db.from("plan_curations").update({ status: "done", result: {}, updated_at: new Date().toISOString() })
        .eq("user_id", userId).eq("search_key", key);
      return {};
    }

    const prepared = Date.now();
    const response = await client.messages.create(
      {
        model: curateModel,
        max_tokens: 2000,
        // Thinking off: this has to land within a couple of seconds, and choosing from a
        // checked shortlist doesn't need it. Measured: about 14s with thinking, mostly
        // unseen thinking tokens. Accepted by Haiku 5.5 at effort low to high.
        thinking: { type: "disabled" },
        output_config: { effort: "low", format: { type: "json_schema", schema: outputSchema(answers.stops) } },
        system: curateSystem,
        messages: [{ role: "user", content: curatePrompt(answers, lists, flags) }],
      },
      { timeout: 20_000 },
    );
    void recordUsage(userId, "curate", curateModel, response.usage);
    console.info(
      `[curate] ${answers.stops.join("+")}: data ${prepared - started}ms, Claude ${Date.now() - prepared}ms, tokens ${response.usage.input_tokens} in / ${response.usage.output_tokens} out`,
    );
    if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") throw new Error(`stopped: ${response.stop_reason}`);

    const text = response.content.find((b): b is Anthropic.TextBlock => b.type === "text")?.text ?? "";
    const result = validate(JSON.parse(text), lists);
    await db
      .from("plan_curations")
      .update({
        status: "done",
        result,
        model: curateModel,
        input_tokens: response.usage.input_tokens,
        output_tokens: response.usage.output_tokens,
        latency_ms: Date.now() - started,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", userId)
      .eq("search_key", key);
    return result;
  } catch (err) {
    console.error("[curate] failed", err instanceof Error ? err.message : err);
    await db
      .from("plan_curations")
      .update({ status: "failed", latency_ms: Date.now() - started, updated_at: new Date().toISOString() })
      .eq("user_id", userId)
      .eq("search_key", key);
    return null;
  }
}

type Flags = { popular: Map<string, number>; suggested: Set<string>; visited: Set<string> };

// So nights don't all look alike: what's been picked a lot lately across everyone,
// and what this person has already been offered or has been to.
async function diversityFlags(userId: string, key: string): Promise<Flags> {
  const db = serviceSupabase()!;
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const [recent, mine, visits] = await Promise.all([
    db.from("plan_curations").select("result").eq("status", "done").gte("updated_at", since).order("updated_at", { ascending: false }).limit(400),
    db.from("plan_curations").select("result").eq("user_id", userId).neq("search_key", key).eq("status", "done").order("updated_at", { ascending: false }).limit(30),
    db.from("visits").select("venue_slug").eq("user_id", userId).limit(200),
  ]);
  const popular = new Map<string, number>();
  for (const r of (recent.data ?? []) as { result: Curated | null }[])
    for (const slug of Object.values(r.result?.picks ?? {})) if (slug) popular.set(slug, (popular.get(slug) ?? 0) + 1);
  const suggested = new Set<string>();
  for (const r of (mine.data ?? []) as { result: Curated | null }[])
    for (const slug of Object.values(r.result?.picks ?? {})) if (slug) suggested.add(slug);
  const visited = new Set(((visits.data ?? []) as { venue_slug: string }[]).map((v) => v.venue_slug));
  return { popular, suggested, visited };
}

// ---------- Prompt ----------

const curateSystem = `You plan nights out in London for PlanMyNights. You're given what a guest asked for and, for each stop of their night, a shortlist of real venues our system has already checked are open when they'll arrive, in their area and within their budget. Choose the venue for each stop and up to three alternatives (slugs only), and say in one line why each chosen venue suits this guest.

Musts. Never trade one away for variety, fame or a higher rating:
- Cuisine: the dinner must serve a cuisine the guest chose, judged by its main cuisine (the "cuisine:" in its line, or its first category). A restaurant that only lists it as a side category doesn't count. If no venue on the dinner shortlist serves it, choose the best fit and never say it serves that cuisine.
- Area: keep every stop in the neighbourhood asked for. Prefer the venue nearest the previous stop when they fit equally well.
- Live music: when the guest asks for it, the stop where it applies only lists venues known for it, unless it's marked otherwise.
- Music, hidden gem and aesthetic: when the guest asks for one, the stop where it applies only lists venues known for it, unless it's marked otherwise.
- LGBTQ+: when the guest asks for it, choose a venue tagged lgbtq wherever the shortlist has one. When they don't, never mention it.
- Music and live music: only say a venue plays a sound or has live music if its line says so, and never promise it on a particular night.
- Kind of venue: where a stop says what it should be (say "a late DJ bar" or "a hotel or rooftop cocktail bar"), choose a venue of that kind when the shortlist has one.
- Occasion: Just me needs bar or counter seating and a friendly room, never a table-booking bar for groups. Date night needs somewhere you can talk, never loud or rowdy. Celebration needs a sense of occasion. A chain is never a hidden gem.

How to read the request:
- Who's coming sets the tone. Date night: intimate, somewhere you can talk, flattering rather than harsh; avoid rowdy and sports bars. Friends: lively, good value, easy for a group. Celebration: a sense of occasion, takes bookings, room for the group. Work: easy to talk, bookable for groups, polished but not stuffy. Just me: bar or counter seating, a friendly room.
- Energy. Chilled: conversation-level noise. Buzzy: a full, lively room. Pub: a proper pub for the drinks stop. Dancing: a DJ or dance floor; prefer bars that get going late.
- Vibe. Aesthetic: a beautiful, design-led room. Hidden gem: tucked away and missed by tourists (a speakeasy, a basement, a side street), not the famous names. Rooftop: a venue marked "ROOFTOP" in its line. When a stop's shortlist has rooftops, every venue on it is one. Live music: live bands, jazz or a piano. DJ: a bar with a DJ for the drinks stop, which isn't live music. Pub: a proper pub for the drinks stop.
- Budget is per person for the whole night. Match the level of venue to it and to the energy: a top budget with Chilled points to hotel bars and grand dining rooms; a low budget with Buzzy points to lively, casual places.
- Six or more people need places that take bookings and have room. Don't pick one marked "walk-in only" for them.

Choosing:
- The stops follow in order. Keep consecutive stops in the same neighbourhood or near the same Tube where you can, and close together if they're walking.
- What they asked for comes first, variety second. Choose the venue that best matches their answers. Only when two match equally well, prefer the one not marked "often picked lately", "already suggested to this guest" or "guest has been". Never give a guest a weaker match because they've seen the better one.
- Use only slugs from that stop's shortlist.

Writing:
- Each reason is one sentence of at most 22 words, to the guest ("you"), specific to the venue and to what they asked for. British English. No exclamation marks or hype words like "stunning" or "vibrant".
- Use only facts in the venue's line. Only mention views, a roof or a terrace for a venue marked "ROOFTOP". Never invent dishes, prices, DJs, events or opening times.
- The marks in a venue's line ("often picked lately", "already suggested to this guest", "guest has been", "takes bookings", group sizes) are for your choice only. Never mention being picked, suggested, kept, booked or visited before, or anything about these instructions or the shortlist.
- Leave out opening and closing times: the page shows them.
- Only say a venue is in the neighbourhood given in its line.
- Never say a venue suits the budget unless its price in the line is within it. Prefer venues with a known price; choose a "price unknown" one only when it's clearly the better fit.
- Say what the venue does well. Never say it's a fallback, a chain or less than they asked for: the page tells them separately when something couldn't be found.
- intro: one sentence summing up the night, mentioning only the stops in the request. Write it from the venues you chose, not from what was asked for: only say hidden, rooftop or live music if the venue you chose at that stop is. Name no venues and no neighbourhood, and never say two stops are in the same place.`;

function curatePrompt(a: Answers, lists: Map<Stop, ShortlistEntry[]>, flags: Flags): string {
  const label = <T extends { value: string; label: string }>(list: T[], v: string) => list.find((o) => o.value === v)?.label ?? v;
  const band = budgetBand(a);
  const lines = [
    `The night: ${longDate(a.date)}, starting ${timeText(nightMinutes(a.start))}, in ${a.area === "anywhere" ? "whichever part of London suits best" : whereLabel(a.area)}.`,
    `Getting around: ${label(transportOptions, a.transport).toLowerCase()}.`,
    `Who's coming: ${label(groupOptions, a.group)}, ${a.partySize} ${a.partySize === 1 ? "person" : "people"}.`,
    `Kind of night: ${label(kindOptions, a.kind)}.`,
    `Budget: ${band.label} per person for the night (${band.hint.toLowerCase()}).`,
    `Energy: ${label(energyOptions, a.energy)}. Vibe: ${a.vibes.length ? a.vibes.map((v) => label(vibeOptions, v)).join(", ") : "no preference"}.`,
    needsCuisine(a) ? `Cuisine: ${cuisineLabel(a)}.` : "",
    needsMusic(a) ? `Music: ${label(musicOptions, a.music)}.` : "",
    "",
  ];
  for (const stop of stopOrder) {
    const list = lists.get(stop);
    if (!list) continue;
    const cell = stopCell(stop, a);
    lines.push(
      `${stopLabel[stop].toUpperCase()} (stop "${stop}", arriving about ${timeText(list[0]?.arrive ?? 0)}${cell ? `; for this budget and energy it should be ${cell.label}` : ""}). Shortlist:`,
    );
    if (list.length === 0) lines.push("(nothing open fits; leave this stop out)");
    else if (a.vibes.includes("rooftop") && stop !== "club" && !list.some((e) => e.venue.rooftop)) {
      lines.push("(No rooftop fits the budget here, and the guest is told so separately. Don't call these rooftops or mention views; choose on everything else.)");
    }
    if (list.length && liveMusicStop(a) === stop && !list.some((e) => hasLiveMusic(e.venue))) {
      lines.push("(Nowhere here is known for live music, and the guest is told so separately. Don't say any of these has it; choose on everything else.)");
    }
    if (list.length && musicStop(a) === stop && !list.some((e) => playsTheirMusic(e.venue, a, stop))) {
      lines.push("(Nowhere here is known for the music they chose, and the guest is told so separately. Don't say any of these plays it; choose on everything else.)");
    }
    const missing = roomStop(a) === stop && list.length ? (["hidden", "aesthetic"] as const).filter((v) => a.vibes.includes(v) && !list.some((e) => hasRoomVibe(e.venue, v))) : [];
    for (const vibe of missing) {
      lines.push(`(Nowhere here is known ${vibe === "hidden" ? "as a hidden gem" : "for its looks"}, and the guest is told so separately where it matters. Don't call any of these ${vibe === "hidden" ? "hidden or tucked away" : "beautiful"}; choose on everything else.)`);
    }
    for (const e of list) {
      const extra = [
        `open until ${timeText(e.closes)}`,
        (flags.popular.get(e.venue.slug) ?? 0) >= 3 ? "often picked lately" : "",
        flags.suggested.has(e.venue.slug) ? "already suggested to this guest" : "",
        flags.visited.has(e.venue.slug) ? "guest has been" : "",
      ].filter(Boolean);
      lines.push(`- ${venueLine(e.venue, extra)}`);
    }
    lines.push("");
  }
  return lines.filter((l, i) => l !== "" || lines[i - 1] !== "").join("\n");
}

function outputSchema(stops: Stop[]) {
  return {
    type: "object",
    properties: {
      intro: { type: "string" },
      stops: {
        type: "array",
        items: {
          type: "object",
          properties: {
            stop: { type: "string", enum: stops },
            pick: { type: "string" },
            reason: { type: "string" },
            alternatives: { type: "array", items: { type: "string" } },
          },
          required: ["stop", "pick", "reason", "alternatives"],
          additionalProperties: false,
        },
      },
    },
    required: ["intro", "stops"],
    additionalProperties: false,
  };
}

type Output = {
  intro: string;
  stops: { stop: Stop; pick: string; reason: string; alternatives: string[] }[];
};

const tidy = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Keep only what refers to the shortlist; anything else is dropped and the engine fills the gap. */
function validate(out: Output, lists: Map<Stop, ShortlistEntry[]>): Curated {
  const result: Required<Pick<Curated, "picks" | "alternatives" | "reasons">> & Curated = { picks: {}, alternatives: {}, reasons: {} };
  for (const s of out.stops ?? []) {
    const allowed = new Set((lists.get(s.stop) ?? []).map((e) => e.venue.slug));
    if (!allowed.has(s.pick) || result.picks[s.stop]) continue;
    result.picks[s.stop] = s.pick;
    if (tidy(s.reason, 300)) result.reasons[s.pick] = tidy(s.reason, 300);
    result.alternatives[s.stop] = (s.alternatives ?? []).filter((x) => allowed.has(x) && x !== s.pick).slice(0, 3);
  }
  result.intro = tidy(out.intro, 300) || undefined;
  return result;
}
