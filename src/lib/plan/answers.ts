import { nightMinutes } from "@/lib/format";

// What the questionnaire collects, and how it travels in the shareable URL.
// /plan/[id] carries the answers in the id. Links made before the December 2026
// questionnaire are still read: decodeAnswers() translates them.

export type Stop = "dinner" | "drinks" | "club";
// Stops the guest added in the chat (L-019). Each has its own slot, so a night can have
// two bars, or food after the club.
export const extraSlots = ["extra1", "extra2", "extra3", "extra4"] as const;
export type ExtraSlot = (typeof extraSlots)[number];
/** One place in the night: a stop from the form, or one the guest added. */
export type Slot = Stop | ExtraSlot;
export type ExtraStop = {
  stop: Stop; // what sort of stop it is: dinner = food, drinks = a bar or pub, club = dancing
  label: string; // the heading on the plan, e.g. "Pub"
  look?: string; // what to look for when swapping it, e.g. "pub"
  place?: string; // the guest's own place, by name, when it isn't one of our venues
};
export type Group = "date" | "friends" | "celebration" | "work" | "solo";
export type Transport = "walk" | "tube" | "cab";
export type Kind = "dinner" | "drinks" | "dinner-drinks" | "drinks-dancing" | "full";
export type Energy = "chilled" | "buzzy" | "pub" | "dancing";
export type Vibe = "aesthetic" | "hidden" | "rooftop" | "live-music" | "dj" | "pub" | "lgbtq";
export type Music = "chart-party" | "rnb-hiphop" | "house-electronic" | "any";
export type Cuisine =
  | "any"
  | "british"
  | "italian"
  | "french"
  | "spanish"
  | "japanese"
  | "chinese"
  | "indian"
  | "middle-eastern"
  | "asian"
  | "latin"
  | "steak"
  | "seafood";

export type Answers = {
  date: string; // YYYY-MM-DD
  start: string; // HH:MM
  area: string; // area slug, "region:<region>", or "anywhere"
  transport: Transport;
  group: Group;
  partySize: number;
  kind: Kind;
  stops: Stop[]; // follows from kind and start; kept so reports and older code can read it
  budget: 1 | 2 | 3 | 4; // per person for the whole night; what each level means depends on kind
  energy: Energy;
  vibes: Vibe[];
  cuisines: Cuisine[]; // up to three; empty means "Anything good". Only asked when dinner is part of the night
  music: Music; // only asked when the night has dancing (needsMusic)
  swaps?: Partial<Record<Slot, string>>; // stop -> venue slug the guest (or the chat) picked instead
  times?: Partial<Record<Slot, string>>; // stop -> HH:MM, the time a stop is booked for or set to (spec 13.6, D-50)
  walkIns?: Partial<Record<Slot, string>>; // stop -> venue slug the guest says they'll walk in to (D-57)
  // The guest's own shape for the night, made in the chat (L-019). None of it changes the
  // search (searchKey() leaves it out), so it stays the same saved night.
  extras?: Partial<Record<ExtraSlot, ExtraStop>>; // stops they added
  order?: Slot[]; // every stop in order, once they've added, dropped or moved one
  stays?: Partial<Record<Slot, number>>; // stop -> minutes there, when they said how long
};

export const stopOrder: Stop[] = ["dinner", "drinks", "club"];

export const stopLabel: Record<Stop, string> = {
  dinner: "Dinner",
  drinks: "Drinks",
  club: "Dancing",
};

/** The night's stops in order, with any the guest added, and without any they dropped. */
export function nightOrder(a: Pick<Answers, "stops" | "order">): Slot[] {
  return a.order ?? stopOrder.filter((s) => a.stops.includes(s));
}

/** What sort of stop a slot is. */
export function slotStop(a: Pick<Answers, "extras">, slot: Slot): Stop {
  return isExtra(slot) ? (a.extras?.[slot]?.stop ?? "drinks") : slot;
}

export function slotLabel(a: Pick<Answers, "extras">, slot: Slot): string {
  return isExtra(slot) ? (a.extras?.[slot]?.label ?? stopLabel[slotStop(a, slot)]) : stopLabel[slot];
}

export function isExtra(slot: Slot): slot is ExtraSlot {
  return (extraSlots as readonly string[]).includes(slot);
}

/** The form's stops that are still in the night. */
export function activeStops(a: Pick<Answers, "stops" | "order">): Stop[] {
  return nightOrder(a).filter((s): s is Stop => !isExtra(s));
}

/** The night as the form asked for it, without the guest's own stops, order and lengths. */
export function formNight(a: Answers): Answers {
  return { ...a, extras: undefined, order: undefined, stays: undefined };
}

export const maxPartySize = 20;

// ---------- Options shown in the questionnaire ----------

export const transportOptions: { value: Transport; label: string; hint: string }[] = [
  { value: "walk", label: "Walk", hint: "About 12 minutes at most between stops" },
  { value: "tube", label: "Tube", hint: "A stop or two between places" },
  { value: "cab", label: "Cab", hint: "Up to about 15 minutes between stops" },
];

export const groupOptions: { value: Group; label: string; hint: string }[] = [
  { value: "date", label: "Date night", hint: "First date or fiftieth" },
  { value: "friends", label: "Friends", hint: "A quiet catch-up or a big one" },
  { value: "celebration", label: "Celebration", hint: "Birthdays, anniversaries, good news" },
  { value: "work", label: "Work", hint: "Team drinks, clients, leaving dos" },
  { value: "solo", label: "Just me", hint: "Places that are easy on your own" },
];

export const kindOptions: { value: Kind; label: string; hint: string; stops: Stop[] }[] = [
  { value: "dinner", label: "Just dinner", hint: "One good table, no rush", stops: ["dinner"] },
  { value: "drinks", label: "Drinks only", hint: "A bar worth the trip", stops: ["drinks"] },
  { value: "dinner-drinks", label: "Dinner and drinks", hint: "Dinner, then a bar nearby", stops: ["dinner", "drinks"] },
  { value: "drinks-dancing", label: "Drinks and dancing", hint: "A bar, then a dance floor", stops: ["drinks", "club"] },
  { value: "full", label: "Full night out", hint: "All three, in that order", stops: ["dinner", "drinks", "club"] },
];

// The form asks Chilled or Buzzy: the kind of night already says whether there's dancing, and a
// pub is a vibe (L-025). Pub and Dancing stay for nights planned before that, and for the chat.
export const energyOptions: { value: Energy; label: string; hint: string }[] = [
  { value: "chilled", label: "Chilled", hint: "You can hear each other" },
  { value: "buzzy", label: "Buzzy", hint: "A full room, good noise" },
  { value: "pub", label: "Pub", hint: "Pints and proper pubs" },
  { value: "dancing", label: "Dancing", hint: "A DJ and a dance floor" },
];
const formEnergies: Energy[] = ["chilled", "buzzy"];

// Which energies a night can carry, from the form, an older link or the chat (spec 7.1, fix 4).
// Dancing needs a late stop, and a pub isn't a dinner.
const energyByKind: Record<Kind, Energy[]> = {
  dinner: ["chilled", "buzzy"],
  drinks: ["chilled", "buzzy", "pub", "dancing"],
  "dinner-drinks": ["chilled", "buzzy", "pub"],
  "drinks-dancing": ["chilled", "buzzy", "pub", "dancing"],
  full: ["chilled", "buzzy", "pub", "dancing"],
};

/** The energies to offer. A night that's only a club has one, so the form doesn't ask. */
export function energyOptionsFor(kind: Kind | undefined, start?: string) {
  if (!kind) return energyOptions.filter((e) => formEnergies.includes(e.value));
  if (stopsFor(kind, start).every((s) => s === "club")) return energyOptions.filter((e) => e.value === "dancing");
  return energyOptions.filter((e) => formEnergies.includes(e.value));
}

/** The energy to use when the kind of night no longer offers the one chosen. */
function allowedEnergy(kind: Kind, energy: Energy): Energy {
  if (energyByKind[kind].includes(energy)) return energy;
  return energy === "pub" ? "chilled" : "buzzy";
}

export const maxVibes = 2;
export const maxCuisines = 3;

export const vibeOptions: { value: Vibe; label: string }[] = [
  { value: "aesthetic", label: "Aesthetic" },
  { value: "hidden", label: "Hidden gem" },
  { value: "rooftop", label: "Rooftop" },
  { value: "live-music", label: "Live music" },
  { value: "dj", label: "DJ" },
  { value: "pub", label: "Pub" },
  { value: "lgbtq", label: "LGBTQ+" },
];

/** The vibes to offer: a pub or a DJ is about the drinks, so only when the night has some. */
export function vibeOptionsFor(kind: Kind | undefined, start?: string) {
  const drinks = !kind || stopsFor(kind, start).includes("drinks");
  return vibeOptions.filter((v) => drinks || (v.value !== "pub" && v.value !== "dj"));
}

/** They want a pub for the drinks: the vibe, or the energy on a night planned before it was one (L-025). */
export const asksPub = (a: Pick<Answers, "energy" | "vibes">) => a.energy === "pub" || a.vibes.includes("pub");
/** They want a DJ at the drinks stop. A pub, asked for by name, comes first. */
export const asksDj = (a: Pick<Answers, "energy" | "vibes">) => a.vibes.includes("dj") && !asksPub(a);

export const musicOptions: { value: Music; label: string }[] = [
  { value: "chart-party", label: "Chart and party" },
  { value: "rnb-hiphop", label: "R&B and hip-hop" },
  { value: "house-electronic", label: "House and electronic" },
  { value: "any", label: "A bit of everything" },
];

export const cuisineOptions: { value: Cuisine; label: string; pattern: string }[] = [
  { value: "any", label: "Anything good", pattern: "" },
  { value: "british", label: "British", pattern: "british|english|gastropub|pie|roast|modern european" },
  { value: "italian", label: "Italian", pattern: "italian|pizza|pasta|trattoria" },
  { value: "french", label: "French", pattern: "french|brasserie|bistro" },
  { value: "spanish", label: "Spanish", pattern: "spanish|tapas|basque" },
  { value: "japanese", label: "Japanese", pattern: "japanese|sushi|ramen|izakaya|udon|yakitori|okonomiyaki|teppanyaki|robata|tempura|donburi" },
  { value: "chinese", label: "Chinese", pattern: "chinese|cantonese|sichuan|szechuan|dim sum|dumpling" },
  { value: "indian", label: "Indian", pattern: "indian|curry|pakistani|sri lankan|bangladeshi|nepal|tandoor|biryani|dosa" },
  { value: "middle-eastern", label: "Middle Eastern", pattern: "middle eastern|lebanese|turkish|persian|israeli|falafel|mediterranean" },
  { value: "asian", label: "Thai, Korean and more", pattern: "thai|korean|vietnamese|asian|malaysian|indonesian|filipino" },
  { value: "latin", label: "Latin American", pattern: "mexican|peruvian|latin|brazilian|argentin|taco|arepa|venezuelan|colombian|cuban|empanada" },
  { value: "steak", label: "Steak and grill", pattern: "steak|grill|bbq|barbecue|churrasc" },
  { value: "seafood", label: "Seafood", pattern: "seafood|fish|oyster" },
];

/** The budget levels, as the reports show them. What a level means depends on the kind of night. */
export const budgetOptions: { value: Answers["budget"]; label: string; hint: string }[] = [
  { value: 1, label: "£", hint: "Easy on the wallet" },
  { value: 2, label: "££", hint: "Mid-range" },
  { value: 3, label: "£££", hint: "Upscale" },
  { value: 4, label: "££££", hint: "Top end" },
];

export type BudgetBand = { value: Answers["budget"]; label: string; hint: string };

// Per person for the whole night (spec screen 5). Descriptions say what kind of place, never which one.
export const budgetBands: Record<Kind, BudgetBand[]> = {
  dinner: [
    { value: 1, label: "Up to £40", hint: "Pizza, noodle bars, small plates and good casual spots" },
    { value: 2, label: "£40 to £80", hint: "Neighbourhood favourites and buzzy brasseries" },
    { value: 3, label: "£80 to £150", hint: "Destination restaurants and chef-led menus" },
    { value: 4, label: "£150 and up", hint: "Fine dining, tasting menus and the grand rooms" },
  ],
  drinks: [
    { value: 1, label: "Up to £40", hint: "Pubs, craft beer and easy-going bars" },
    { value: 2, label: "£40 to £80", hint: "Proper cocktail bars and wine bars" },
    { value: 3, label: "£80 to £150", hint: "Hotel bars, speakeasies and rooftops" },
    { value: 4, label: "£150 and up", hint: "Champagne bars and the smartest lounges in town" },
  ],
  "dinner-drinks": [
    { value: 1, label: "Up to £60", hint: "A casual dinner, then a pub or an easy bar" },
    { value: 2, label: "£60 to £120", hint: "A good restaurant and a proper cocktail bar" },
    { value: 3, label: "£120 to £200", hint: "A destination dinner, then a hotel bar or speakeasy" },
    { value: 4, label: "£200 and up", hint: "Fine dining and the smartest bars in town" },
  ],
  "drinks-dancing": [
    { value: 1, label: "Up to £40", hint: "Easy-going bars and late DJ bars with cheap entry" },
    { value: 2, label: "£40 to £80", hint: "Cocktail bars, then a popular club" },
    { value: 3, label: "£80 to £150", hint: "Smart bars and a well-known club" },
    { value: 4, label: "£150 and up", hint: "Hotel bars and VIP-style clubs" },
  ],
  full: [
    { value: 1, label: "Up to £75", hint: "Casual food, lively bars and clubs with cheap entry" },
    { value: 2, label: "£75 to £150", hint: "A good dinner, cocktail bars, then a popular club" },
    { value: 3, label: "£150 to £250", hint: "A destination dinner, smart bars and a well-known club" },
    { value: 4, label: "£250 and up", hint: "Top tables, hotel bars and VIP-style clubs" },
  ],
};

export function budgetBand(a: Pick<Answers, "kind" | "budget">): BudgetBand {
  return budgetBands[a.kind].find((b) => b.value === a.budget) ?? budgetBands[a.kind][1];
}

const isLate = (start: string) => nightMinutes(start) >= 23 * 60;
const isMidnight = (start: string) => nightMinutes(start) >= 24 * 60;

// Drinks and dancing from midnight has no bar first, so its hints don't promise one.
const midnightHints: Record<number, string> = {
  1: "Late DJ bars and clubs with cheap entry",
  2: "A popular club",
  3: "A well-known club",
  4: "A VIP-style club",
};
export function budgetBandsFor(kind: Kind, start?: string): BudgetBand[] {
  if (kind !== "drinks-dancing" || !start || !isMidnight(start)) return budgetBands[kind];
  return budgetBands[kind].map((b) => ({ ...b, hint: midnightHints[b.value] }));
}

/** Drinks and dancing from midnight goes straight to the club: for people who just want to dance (D-53). */
export function stopsFor(kind: Kind, start?: string): Stop[] {
  if (kind === "drinks-dancing" && start && isMidnight(start)) return ["club"];
  return kindOptions.find((k) => k.value === kind)?.stops ?? ["dinner", "drinks"];
}

/** The kinds of night to offer. From 11pm the kitchens have closed, so none with dinner. */
export function kindOptionsFor(start: string | undefined) {
  if (!start || !isLate(start)) return kindOptions;
  return kindOptions
    .filter((k) => !k.stops.includes("dinner"))
    .map((k) => (k.value === "drinks-dancing" && isMidnight(start) ? { ...k, hint: "Straight to the dance floor" } : k));
}

export const needsCuisine = (a: Partial<Answers>) => a.kind !== undefined && stopsFor(a.kind).includes("dinner");
/** The music question comes with dancing, whatever the energy (L-025). */
export const needsMusic = (a: Partial<Answers>) =>
  a.energy === "dancing" || (a.kind !== undefined && stopsFor(a.kind).includes("club"));

// ---------- What the answers mean for venues ----------

// Venue tags (hand-set, rule-inferred, or from Claude) that each answer looks for.
// Venue vocabulary: romantic, buzzy, relaxed, rowdy, classic, glamorous, hidden, views,
// aesthetic, dancing, live-music, groups, lgbtq. Music: house-techno, hiphop-rnb, live-jazz, pop-throwbacks.
const energyTags: Record<Energy, string[]> = {
  chilled: ["relaxed"],
  buzzy: ["buzzy"],
  pub: ["classic"],
  dancing: ["dancing", "buzzy"],
};
const vibeTags: Record<Vibe, string[]> = {
  aesthetic: ["aesthetic", "glamorous"],
  hidden: ["hidden"],
  rooftop: ["views"],
  "live-music": ["live-music"],
  dj: ["dancing"],
  pub: ["classic"],
  lgbtq: ["lgbtq"],
};
const groupTags: Record<Group, string[]> = {
  date: ["romantic"],
  friends: ["buzzy", "groups"],
  celebration: ["glamorous", "groups"],
  work: ["relaxed", "groups"],
  solo: ["relaxed", "classic"],
};
const musicTag: Record<Music, string | null> = {
  "chart-party": "pop-throwbacks",
  "rnb-hiphop": "hiphop-rnb",
  "house-electronic": "house-techno",
  any: null,
};

/** Tags the guest asked for directly (energy and vibe), which weigh most. */
export function wantedTags(a: Answers): string[] {
  return [...new Set([...energyTags[a.energy], ...a.vibes.flatMap((v) => vibeTags[v])])];
}

/** Tags implied by who's coming: date night means romantic, and so on. */
export function impliedTags(a: Answers): string[] {
  return groupTags[a.group];
}

/**
 * The venue music tag to look for, or null for any. A night that asked for live music
 * wants it at the drinks stop, even when they'll dance to something else later (L-014).
 */
export function wantedMusic(a: Answers, stop: Stop): string | null {
  if (stop === "dinner") return null;
  if (a.vibes.includes("live-music") && stop === "drinks") return "live-jazz";
  return musicTag[a.music];
}

export function cuisinePattern(a: Answers): string | null {
  if (!a.stops.includes("dinner")) return null;
  const patterns = a.cuisines.map((c) => cuisineOptions.find((o) => o.value === c)?.pattern).filter(Boolean);
  return patterns.length ? patterns.join("|") : null;
}

/** "Anything good", or "Italian, Japanese" for the cuisines chosen. */
export function cuisineLabel(a: Pick<Answers, "cuisines">): string {
  if (a.cuisines.length === 0) return "Anything good";
  return a.cuisines.map((c) => cuisineOptions.find((o) => o.value === c)?.label ?? c).join(", ");
}

// How far one stop can be from the last, by how they're getting around: about 12
// minutes on foot, 15 by Tube or cab (docs/recommendations/LEARNINGS.md L-002).
export const maxHopKm: Record<Transport, number> = { walk: 0.8, tube: 2, cab: 3 };

// ---------- URL encoding ----------

function toBase64Url(s: string): string {
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): string {
  const padded = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return atob(padded);
}

// btoa only takes ASCII. Everything is (slugs, dates, tags) except the name of a guest's
// own place, so anything else is written as a JSON escape, which decodes by itself.
export function encodeAnswers(a: Answers): string {
  return toBase64Url(JSON.stringify(a).replace(/[^\x00-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`));
}

export function decodeAnswers(id: string): Answers | null {
  try {
    return normalizeAnswers(JSON.parse(fromBase64Url(id)));
  } catch {
    return null;
  }
}

const oneOf = <T extends string>(values: readonly T[], v: unknown, fallback: T): T =>
  values.includes(v as T) ? (v as T) : fallback;

/**
 * Checks and fills in answers from a URL, the chat, or a saved plan. Returns null when
 * the essentials are missing. Answers from before the December 2026 questionnaire
 * (no `kind`) are translated to the new questions.
 */
export function normalizeAnswers(raw: unknown): Answers | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return null;
  if (typeof r.start !== "string" || !/^\d{2}:\d{2}$/.test(r.start)) return null;
  if (![1, 2, 3, 4].includes(Number(r.budget))) return null;

  const legacy = r.kind === undefined;
  let kind: Kind;
  let stops: Stop[];
  if (legacy) {
    if (!Array.isArray(r.stops) || r.stops.length === 0 || !r.stops.every((s) => stopOrder.includes(s as Stop))) return null;
    stops = stopOrder.filter((s) => (r.stops as Stop[]).includes(s));
    kind = stops.includes("dinner")
      ? stops.includes("club")
        ? "full"
        : stops.includes("drinks")
          ? "dinner-drinks"
          : "dinner"
      : stops.includes("club")
        ? "drinks-dancing"
        : "drinks";
  } else {
    kind = oneOf(kindOptions.map((k) => k.value), r.kind, "dinner-drinks");
    stops = stopsFor(kind, r.start);
  }

  const oldVibes = Array.isArray(r.vibes) ? (r.vibes as unknown[]).map(String) : [];
  const energy: Energy = allowedEnergy(
    kind,
    legacy
      ? stops.includes("club")
        ? "dancing"
        : oldVibes.some((v) => v === "buzzy" || v === "rowdy")
          ? "buzzy"
          : oldVibes.includes("classic")
            ? "pub"
            : "chilled"
      : stops.every((s) => s === "club")
        ? "dancing"
        : oneOf(energyOptions.map((e) => e.value), r.energy, "buzzy"),
  );

  const legacyVibe: Record<string, Vibe> = { hidden: "hidden", views: "rooftop", glamorous: "aesthetic" };
  const vibes = legacy
    ? [...new Set([...oldVibes.map((v) => legacyVibe[v]).filter(Boolean), ...(r.music === "live-jazz" ? ["live-music" as const] : [])])]
    : [...new Set(oldVibes.filter((v): v is Vibe => vibeOptions.some((o) => o.value === v)))];

  const legacyMusic: Record<string, Music> = {
    "house-techno": "house-electronic",
    "hiphop-rnb": "rnb-hiphop",
    "pop-throwbacks": "chart-party",
  };
  const music = legacy ? (legacyMusic[String(r.music)] ?? "any") : oneOf(musicOptions.map((m) => m.value), r.music, "any");

  // Links from before December 2026 carry one `cuisine`; newer ones a `cuisines` list.
  const cuisineValues: Cuisine[] = cuisineOptions.map((c) => c.value).filter((c) => c !== "any");
  const rawCuisines = Array.isArray(r.cuisines) ? (r.cuisines as unknown[]) : [r.cuisine];
  const cuisines = [...new Set(rawCuisines.filter((c): c is Cuisine => cuisineValues.includes(c as Cuisine)))].slice(0, maxCuisines);

  const group = oneOf(groupOptions.map((g) => g.value), r.group, "friends");
  const partySize = group === "solo" ? 1 : Math.min(Math.max(Math.round(Number(r.partySize)) || 2, 2), maxPartySize);

  const { extras, order } = nightShapeFrom(r, stops);
  const slots = order ?? stops;

  const perStop = (value: unknown, pattern: RegExp): Partial<Record<Slot, string>> | undefined =>
    value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value as Record<string, unknown>).filter(
            ([k, v]) => slots.includes(k as Slot) && typeof v === "string" && pattern.test(v),
          ),
        )
      : undefined;
  const swaps = perStop(r.swaps, /^[a-z0-9-]{1,120}$/);
  const times = perStop(r.times, /^([01]\d|2[0-3]):[0-5]\d$/);
  const walkIns = perStop(r.walkIns, /^[a-z0-9-]{1,120}$/);
  const stays = Object.fromEntries(
    Object.entries(r.stays && typeof r.stays === "object" ? (r.stays as Record<string, unknown>) : {})
      .filter(([k, v]) => slots.includes(k as Slot) && Number(v) >= minStay && Number(v) <= maxStay)
      .map(([k, v]) => [k, Math.round(Number(v))]),
  ) as Partial<Record<Slot, number>>;

  return {
    date: r.date,
    start: r.start,
    area: typeof r.area === "string" && r.area ? r.area : "anywhere",
    transport: oneOf(transportOptions.map((t) => t.value), r.transport, "tube"),
    group,
    partySize,
    kind,
    stops,
    budget: Number(r.budget) as Answers["budget"],
    energy,
    vibes: (vibes as Vibe[]).slice(0, maxVibes),
    cuisines,
    music: energy === "dancing" || stopsFor(kind).includes("club") || legacy ? music : "any",
    ...(swaps && Object.keys(swaps).length ? { swaps } : {}),
    ...(times && Object.keys(times).length ? { times } : {}),
    ...(walkIns && Object.keys(walkIns).length ? { walkIns } : {}),
    ...(extras ? { extras } : {}),
    ...(order ? { order } : {}),
    ...(Object.keys(stays).length ? { stays } : {}),
  };
}

/** The shortest and longest a guest can say they'll be somewhere, in minutes. */
export const minStay = 15;
export const maxStay = 360;

/** Tidies words that end up on the plan: one line, no control characters, not too long. */
export function plainText(v: unknown, max: number): string {
  return typeof v === "string" ? v.replace(/[\p{C}<>]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).trim() : "";
}

/** A checked extra stop, or null when it doesn't say what sort of stop it is. */
export function toExtra(raw: unknown): ExtraStop | null {
  const x = raw as Partial<Record<keyof ExtraStop, unknown>> | null | undefined;
  if (!x || typeof x !== "object" || !stopOrder.includes(x.stop as Stop)) return null;
  const stop = x.stop as Stop;
  const look = plainText(x.look, 60);
  const place = plainText(x.place, 60);
  return { stop, label: plainText(x.label, 24) || stopLabel[stop], ...(look ? { look } : {}), ...(place ? { place } : {}) };
}

/** The guest's extra stops and their order, checked: every stop once, nothing the night doesn't have. */
function nightShapeFrom(r: Record<string, unknown>, stops: Stop[]): { extras?: Answers["extras"]; order?: Slot[] } {
  if (!Array.isArray(r.order)) return {};
  const given = (r.extras && typeof r.extras === "object" ? r.extras : {}) as Record<string, unknown>;
  const order = [...new Set(r.order as Slot[])].filter((s) =>
    isExtra(s) ? toExtra(given[s]) !== null : stops.includes(s),
  );
  if (order.length === 0 || order.join() === stops.join()) return {};
  const extras = Object.fromEntries(order.filter(isExtra).map((s) => [s, toExtra(given[s])!]));
  return { order, ...(Object.keys(extras).length ? { extras } : {}) };
}
