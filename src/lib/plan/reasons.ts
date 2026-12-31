import { weekdayNames } from "@/lib/format";
import type { Area } from "@/lib/types";

// The last check on what Claude writes before a guest reads it. The prompts ask for one
// line about the venue; now and then a note to itself slips in ("kept as it is",
// "already suggested to you"), or a claim our data doesn't back (the wrong
// neighbourhood, live music). Runs on every read, so stored lines are covered too.

const notesToSelf =
  /\b(already (been )?suggested|suggested (to you|earlier|before|previously)|kept (it|this|as|in place|the same|your)|keeping (it|this|your)|as (it|they) (is|are|was|were)\b(?! \w)|your (already )?booked|you('ve| have)? (already )?booked|shortlist\w*|often picked|picked lately|price (is )?unknown|unchanged|fall-?back|true fit|(rather|less|more) than a (hidden gem|true)|less of a|not (really |quite )?(a|the) hidden)\b/i;
const liveClaim = /\blive[- ](music|jazz|blues|bands?|acts?|piano)\b/i;
// The page adds the closing time itself.
const closingTime = /(\s*Open until (midnight|noon|\d{1,2}(\.\d{2})?(am|pm))\.)+\s*$/;

const straight = (s: string) => s.replace(/[’‘]/g, "'");

function withoutNotes(text: string): string {
  const kept = text.split(/(?<=[.!?])\s+/).flatMap((sentence) => {
    if (!notesToSelf.test(straight(sentence))) return [sentence];
    // "A lovely bar with booths, though it was already suggested to you": keep the first half.
    const head = sentence.split(/(?:,|;)\s+|\s+[—–]\s+|\s+(?=though\b|although\b|but\b)/)[0].replace(/[.,;\s]+$/, "");
    return head !== sentence && head.split(/\s+/).length >= 5 && !notesToSelf.test(straight(head)) ? [`${head}.`] : [];
  });
  return kept.join(" ").trim();
}

function namesArea(text: string, areas: Area[], allowed: string[], anywhere: boolean): boolean {
  return areas.some((a) => {
    if (allowed.includes(a.slug)) return false;
    const name = a.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(anywhere ? `\\b${name}\\b` : `\\bin (?:the heart of |nearby |central )?${name}\\b`).test(text);
  });
}

type Facts = { areas: Area[]; allowedAreas: string[]; liveMusic: boolean; rooftop: boolean; hidden: boolean };
type NightFacts = Facts & { rooftopDinner: boolean; weekday: number };

const hiddenClaim = /\bhidden[- ](gem|away|spot|bar|pub)s?\b|\btucked[- ]away\b|\bsecret\b/i;
const rooftopClaim = /\broof-?tops?\b|\broof terrace\b|\bskyline\b/i;
const rooftopDinnerClaim = /\broof-?top (\w+ )?(dinner|meal|restaurant)\b|\b(dinner|meal|restaurant) (with|on|at) (a |the )?roof-?top\b/i;
const sameVenueClaim = /\bsame (terrace|roof(top)?|building|venue|place|spot|room)\b/i;

/** Why a venue was picked, safe to show, or undefined when nothing true is left of it. */
export function guestReason(text: string | undefined, facts: Facts): string | undefined {
  if (!text) return undefined;
  const clean = withoutNotes(text.replace(closingTime, ""));
  if (!clean || namesArea(clean, facts.areas, facts.allowedAreas, false) || (liveClaim.test(clean) && !facts.liveMusic)) return undefined;
  return clean;
}

/** The line that sums up the night, or undefined when any of it isn't true of this plan. */
export function guestIntro(text: string | undefined, facts: NightFacts): string | undefined {
  if (!text || notesToSelf.test(straight(text)) || sameVenueClaim.test(text)) return undefined;
  if ((hiddenClaim.test(text) && !facts.hidden) || (rooftopClaim.test(text) && !facts.rooftop)) return undefined;
  if (rooftopDinnerClaim.test(text) && !facts.rooftopDinner) return undefined;
  if (weekdayNames.some((day, i) => i !== facts.weekday && new RegExp(`\\b${day}`).test(text))) return undefined;
  if (namesArea(text, facts.areas, facts.allowedAreas, true) || (liveClaim.test(text) && !facts.liveMusic)) return undefined;
  return text;
}
