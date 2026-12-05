import Anthropic from "@anthropic-ai/sdk";
import { after } from "next/server";
import { anthropic, curateModel, recordUsage, underDailyCap } from "@/lib/ai/config";
import { timeText, venueLine } from "@/lib/ai/venue-text";
import { londonToday, longDate } from "@/lib/format";
import {
  budgetBand,
  cuisineOptions,
  energyOptions,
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
import { shortlist, type Curated, type ShortlistEntry } from "@/lib/plan/build";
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

// Bump the version when what Claude is shown changes, so older stored picks
// (e.g. from before budget and rooftop were made strict) aren't reused.
const curationKey = (a: Answers) => `v2|${searchKey(a)}`;

const pendingFreshMs = 25_000; // a "pending" row older than this is a crashed run
const failedRetryMs = 10 * 60_000;

/** Stored result for this person's search, without calling Claude. */
export async function cachedCuration(userId: string, answers: Answers): Promise<Curated | null> {
  const row = await readRow(userId, curationKey(answers));
  return row?.status === "done" ? row.result : null;
}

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
  answers: Answers,
  waitMs: number,
  /** How long to wait on a run that's already under way. Defaults to waitMs. */
  pendingWaitMs = waitMs,
): Promise<Curated | null> {
  const db = serviceSupabase();
  const client = anthropic();
  if (!db || !client || !userId) return null;
  const key = curationKey(answers);
  const deadline = Date.now() + waitMs;

  const [row, allowed] = await Promise.all([readRow(userId, key), underDailyCap(userId, "curate")]);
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
  const current = (await readRow(userId, key))?.result ?? {};
  const merged: Curated = {
    picks: { ...current.picks, ...patch.picks },
    alternatives: { ...current.alternatives, ...patch.alternatives },
    reasons: { ...current.reasons, ...patch.reasons },
    intro: patch.intro ?? current.intro,
    extra: patch.extra === undefined ? current.extra : patch.extra,
  };
  await db
    .from("plan_curations")
    .upsert(
      { user_id: userId, search_key: key, answers, status: "done", result: merged, updated_at: new Date().toISOString() },
      { onConflict: "user_id,search_key" },
    );
}

async function readRow(userId: string, key: string): Promise<Row | null> {
  const db = serviceSupabase();
  if (!db) return null;
  const { data } = await db
    .from("plan_curations")
    .select("status, result, updated_at")
    .eq("user_id", userId)
    .eq("search_key", key)
    .maybeSingle<Row>();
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

How to read the request:
- Who's coming sets the tone. Date night: intimate, somewhere you can talk, flattering rather than harsh; avoid rowdy and sports bars. Friends: lively, good value, easy for a group. Celebration: a sense of occasion, takes bookings, room for the group. Work: easy to talk, bookable for groups, polished but not stuffy. Just me: bar or counter seating, a friendly room.
- Energy. Chilled: conversation-level noise. Buzzy: a full, lively room. Pub: a proper pub for the drinks stop. Dancing: a DJ or dance floor; prefer bars that get going late.
- Vibe. Aesthetic: a beautiful, design-led room. Hidden gem: tucked away and missed by tourists (a speakeasy, a basement, a side street), not the famous names. Rooftop: a venue marked "ROOFTOP" in its line. When a stop's shortlist has rooftops, every venue on it is one. Live music: live bands, jazz or a piano.
- Budget is per person for the whole night. Match the level of venue to it and to the energy: a top budget with Chilled points to hotel bars and grand dining rooms; a low budget with Buzzy points to lively, casual places.
- Six or more people need places that take bookings and have room.

Choosing:
- The stops follow in order. Keep consecutive stops in the same neighbourhood or near the same Tube where you can, and close together if they're walking.
- Vary it. Don't default to the highest-rated or most famous name. Among venues that fit about equally well, prefer one not marked "often picked lately", and pass over anything marked "already suggested to this guest" or "guest has been" unless it's clearly the best fit. Across the night, mix somewhere well known with somewhere less obvious.
- Use only slugs from that stop's shortlist.

Writing:
- Each reason is one sentence of at most 22 words, to the guest ("you"), specific to the venue and to what they asked for. British English. No exclamation marks or hype words like "stunning" or "vibrant".
- Use only facts in the venue's line. Only mention views, a roof or a terrace for a venue marked "ROOFTOP". Never invent dishes, prices, DJs, events or opening times.
- Never say a venue suits the budget unless its price in the line is within it. Prefer venues with a known price; choose a "price unknown" one only when it's clearly the better fit.
- intro: one sentence summing up the night, mentioning only the stops in the request.
- extra: at most one optional card. "upgrade": a step up the guest might enjoy, either a pricier venue from the same stop's shortlist, or for dancing with four or more people, a table at the chosen club split between the group (use the club's own slug). "save": a well-rated, cheaper venue from the same stop's shortlist that keeps the night intact. line: one or two sentences, no invented prices. If nothing is worth offering, use kind "none" with an empty slug and line.`;

function curatePrompt(a: Answers, lists: Map<Stop, ShortlistEntry[]>, flags: Flags): string {
  const label = <T extends { value: string; label: string }>(list: T[], v: string) => list.find((o) => o.value === v)?.label ?? v;
  const band = budgetBand(a);
  const lines = [
    `The night: ${longDate(a.date)}, starting ${timeText(Number(a.start.slice(0, 2)) * 60 + Number(a.start.slice(3)))}, in ${a.area === "anywhere" ? "whichever part of London suits best" : whereLabel(a.area)}.`,
    `Getting around: ${label(transportOptions, a.transport).toLowerCase()}.`,
    `Who's coming: ${label(groupOptions, a.group)}, ${a.partySize} ${a.partySize === 1 ? "person" : "people"}.`,
    `Kind of night: ${label(kindOptions, a.kind)}.`,
    `Budget: ${band.label} per person for the night (${band.hint.toLowerCase()}).`,
    `Energy: ${label(energyOptions, a.energy)}. Vibe: ${a.vibes.length ? a.vibes.map((v) => label(vibeOptions, v)).join(", ") : "no preference"}.`,
    needsCuisine(a) ? `Cuisine: ${label(cuisineOptions, a.cuisine)}.` : "",
    needsMusic(a) ? `Music: ${label(musicOptions, a.music)}.` : "",
    "",
  ];
  for (const stop of stopOrder) {
    const list = lists.get(stop);
    if (!list) continue;
    lines.push(`${stopLabel[stop].toUpperCase()} (stop "${stop}", arriving about ${timeText(list[0]?.arrive ?? 0)}). Shortlist:`);
    if (list.length === 0) lines.push("(nothing open fits; leave this stop out)");
    else if (a.vibes.includes("rooftop") && stop !== "club" && !list.some((e) => e.venue.rooftop)) {
      lines.push("(No rooftop fits the budget here, and the guest is told so separately. Don't call these rooftops or mention views; choose on everything else.)");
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
      extra: {
        type: "object",
        properties: {
          kind: { type: "string", enum: ["upgrade", "save", "none"] },
          stop: { type: "string", enum: stops },
          slug: { type: "string" },
          line: { type: "string" },
        },
        required: ["kind", "stop", "slug", "line"],
        additionalProperties: false,
      },
    },
    required: ["intro", "stops", "extra"],
    additionalProperties: false,
  };
}

type Output = {
  intro: string;
  stops: { stop: Stop; pick: string; reason: string; alternatives: string[] }[];
  extra: { kind: "upgrade" | "save" | "none"; stop: Stop; slug: string; line: string };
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
  const e = out.extra;
  const allowedExtra = new Set((lists.get(e?.stop) ?? []).map((x) => x.venue.slug));
  result.extra =
    e && e.kind !== "none" && allowedExtra.has(e.slug) && tidy(e.line, 400)
      ? { kind: e.kind, stop: e.stop, slug: e.slug, line: tidy(e.line, 400) }
      : null;
  return result;
}
